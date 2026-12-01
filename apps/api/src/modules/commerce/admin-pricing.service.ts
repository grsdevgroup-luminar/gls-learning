import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomUUID } from "node:crypto";
import {
  BASE_CURRENCY,
  DEFAULT_REGION,
  flagFor,
  nameFor,
  type AdminFxRateDto,
  type AdminPricingDto,
  type AdminRegionDto,
  type AdminTierDto,
  type CreateRegionInput,
  type PatchRegionInput,
  type PatchTierInput,
  type UpsertTierInput,
} from "@grslearning/shared";
import type { Env } from "../../config/env";
import { fetchRates, rateFromFeed } from "../jobs/fx-feed";
import { PricingRepository } from "./pricing.repository";

/** The FX job runs daily; no write in this long means it isn't landing. */
const FX_STALE_AFTER_MS = 2 * 24 * 60 * 60 * 1000;

/** The default region is the AUD base and the fallback for every unlisted
 *  country — its currency, rate and multiplier are fixed. */
function assertBaseRegion(
  code: string,
  next: { currency: string; fxRate: number; multiplier: number },
): void {
  if (code !== DEFAULT_REGION) return;
  if (next.currency.toUpperCase() !== BASE_CURRENCY)
    throw new BadRequestException(`${code} is the base region; its currency must stay ${BASE_CURRENCY}`);
  if (next.fxRate !== 1)
    throw new BadRequestException(`${code} is the base region; its FX rate must stay 1`);
  if (next.multiplier !== 1)
    throw new BadRequestException(`${code} is the base region; its multiplier must stay 1`);
}

@Injectable()
export class AdminPricingService {
  constructor(
    private readonly repo: PricingRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Prefills a new country's rate: the FX job's stored rate, else the live feed. */
  async lookupFxRate(currency: string): Promise<AdminFxRateDto> {
    const code = currency.toUpperCase();
    if (code === BASE_CURRENCY) return { currency: code, rate: 1 };

    const stored = await this.repo.findFxRate(code);
    if (stored) return { currency: code, rate: stored.rate };

    let rates: Record<string, unknown>;
    try {
      rates = await fetchRates(this.config.get("FX_RATES_URL", { infer: true }));
    } catch (err) {
      throw new ServiceUnavailableException(
        `FX feed is unavailable: ${(err as Error).message}`,
      );
    }

    const rate = rateFromFeed(rates, code);
    if (rate === undefined) {
      throw new BadRequestException(`No FX rate for ${code}`);
    }
    return { currency: code, rate };
  }

  async getAll(): Promise<AdminPricingDto> {
    const [tiers, regions] = await this.repo.findAllTiersAndRegions();
    return {
      tiers: tiers.map((t): AdminTierDto => ({
        id: t.id,
        name: t.name,
        multiplier: t.multiplier,
        // Regions are the source of truth for membership; derive the list.
        countries: regions
          .filter((r) => r.tierId === t.id)
          .map((r) => r.country),
      })),
      regions: regions.map(
        (r): AdminRegionDto => ({
          code: r.code,
          country: r.country,
          flag: r.flag,
          currency: r.currency,
          symbol: r.symbol,
          locale: r.locale,
          fxRate: r.fxRate,
          fxUpdatedAt: r.fxUpdatedAt?.toISOString() ?? null,
          // AUD is the base — the job skips it by design, so it's never stale.
          fxStale:
            r.currency !== BASE_CURRENCY &&
            (r.fxUpdatedAt === null ||
              Date.now() - r.fxUpdatedAt.getTime() > FX_STALE_AFTER_MS),
          multiplier: r.multiplier,
          tierId: r.tierId,
          override: r.override,
        }),
      ),
    };
  }

  async createTier(input: UpsertTierInput): Promise<AdminPricingDto> {
    await this.repo.createTier({
      id: `tier_${randomUUID().slice(0, 8)}`,
      name: input.name,
      multiplier: input.multiplier,
      countries: [],
    });
    return this.getAll();
  }

  async updateTier(id: string, input: PatchTierInput): Promise<AdminPricingDto> {
    const tier = await this.repo.findTierById(id);
    if (!tier) throw new NotFoundException("Tier not found");
    await this.repo.updateTier(id, {
      name: input.name,
      multiplier: input.multiplier,
    });
    // A tier's multiplier is inherited by its non-overridden regions — keep
    // them in sync so checkout prices reflect the edit immediately.
    if (input.multiplier !== undefined && input.multiplier !== tier.multiplier) {
      await this.repo.updateRegionsMultiplierForTier(id, input.multiplier);
    }
    return this.getAll();
  }

  async deleteTier(id: string): Promise<AdminPricingDto> {
    const inUse = await this.repo.countRegionsByTier(id);
    if (inUse > 0)
      throw new BadRequestException(
        `Reassign the ${inUse} country(ies) in this tier before deleting it`,
      );
    await this.repo.deleteTier(id).catch(() => {
      throw new NotFoundException("Tier not found");
    });
    return this.getAll();
  }

  async createRegion(input: CreateRegionInput): Promise<AdminPricingDto> {
    const code = input.code.toUpperCase();
    const existing = await this.repo.findRegionByCode(code);
    if (existing) throw new ConflictException("That country is already in the pricing table");

    const country = nameFor(code);
    if (!country) throw new BadRequestException("Unknown country code");

    const override =
      input.multiplier !== undefined ? true : (input.override ?? false);

    // No FK from Region.tierId → PricingTier, so a missing id would otherwise
    // persist. Validate independently of whether a custom multiplier is set.
    const tier = input.tierId
      ? await this.repo.findTierById(input.tierId)
      : null;
    if (input.tierId && !tier)
      throw new BadRequestException("Assigned tier does not exist");

    let multiplier = 1;
    if (override && input.multiplier !== undefined) {
      multiplier = input.multiplier;
    } else if (tier) {
      multiplier = tier.multiplier;
    }

    assertBaseRegion(code, { currency: input.currency, fxRate: input.fxRate, multiplier });

    await this.repo.createRegion({
      code,
      country,
      flag: flagFor(code),
      currency: input.currency,
      symbol: input.symbol,
      locale: input.locale ?? "en-US",
      fxRate: input.fxRate,
      // Same stamp as PATCH — a hand-set rate is fresh until the FX job (or
      // another edit) replaces it. Leaving this null marks non-AUD as stale.
      fxUpdatedAt: new Date(),
      multiplier,
      tierId: input.tierId,
      override,
    });
    return this.getAll();
  }

  async updateRegion(
    code: string,
    input: PatchRegionInput,
  ): Promise<AdminPricingDto> {
    const region = await this.repo.findRegionByCode(code);
    if (!region) throw new NotFoundException("Region not found");

    const nextTierId = input.tierId ?? region.tierId;
    const tier = nextTierId
      ? await this.repo.findTierById(nextTierId)
      : null;
    if (nextTierId && !tier)
      throw new BadRequestException("Assigned tier does not exist");

    // Setting a multiplier implies a custom override; explicit override:false clears it.
    const override =
      input.multiplier !== undefined
        ? true
        : (input.override ?? region.override);

    let multiplier = region.multiplier;
    if (override && input.multiplier !== undefined) {
      multiplier = input.multiplier;
    } else if (!override) {
      multiplier = tier?.multiplier ?? region.multiplier;
    }
    assertBaseRegion(region.code, {
      currency: input.currency ?? region.currency,
      fxRate: input.fxRate ?? region.fxRate,
      multiplier,
    });

    await this.repo.updateRegion(code, {
      tierId: nextTierId,
      override,
      multiplier,
      fxRate: input.fxRate,
      // A hand-set rate is as "fresh" as a fetched one — stamp it so it
      // doesn't read as never-refreshed. Note the daily FX job still wins for
      // any currency the feed covers; manual entry is the escape hatch for
      // the ones it doesn't.
      fxUpdatedAt: input.fxRate !== undefined ? new Date() : undefined,
      currency: input.currency,
      symbol: input.symbol,
    });
    return this.getAll();
  }

  async deleteRegion(code: string): Promise<AdminPricingDto> {
    const region = await this.repo.findRegionByCode(code.toUpperCase());
    if (!region) throw new NotFoundException("Region not found");
    if (region.code === DEFAULT_REGION) {
      throw new BadRequestException("The default region cannot be deleted");
    }
    await this.repo.deleteRegion(region.code);
    return this.getAll();
  }
}
