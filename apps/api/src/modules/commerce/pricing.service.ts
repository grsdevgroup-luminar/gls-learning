import { Injectable } from "@nestjs/common";
import type { Region } from "@prisma/client";
import {
  BASE_CURRENCY,
  DEFAULT_REGION,
  FX_DISPLAY_STALE_AFTER_MS,
  regionalPriceCents,
  tenderFor,
  type DisplayCurrencyDto,
  type PricingContextDto,
  type RegionRow,
} from "@grslearning/shared";
import { GeoIpService } from "../geoip/geoip.service";
import { PricingRepository } from "./pricing.repository";

/** Unseeded fallback — the AUD base region at full price. */
const FALLBACK_REGION: RegionRow = {
  code: DEFAULT_REGION,
  country: "Australia",
  flag: "🇦🇺",
  currency: BASE_CURRENCY,
  symbol: "A$",
  locale: "en-AU",
  fxRate: 1,
  multiplier: 1,
  tierId: "t1",
};

const FX_CACHE_TTL_MS = 10 * 60 * 1000;

function toRow(region: Region): RegionRow {
  return {
    code: region.code,
    country: region.country,
    flag: region.flag,
    currency: region.currency,
    symbol: region.symbol,
    locale: region.locale,
    fxRate: region.fxRate,
    multiplier: region.multiplier,
    tierId: region.tierId ?? "t1",
    override: region.override,
  };
}

@Injectable()
export class PricingService {
  private fxCache: { at: number; rates: Map<string, { rate: number; updatedAt: Date }> } | null =
    null;

  constructor(
    private readonly repo: PricingRepository,
    private readonly geoIp: GeoIpService,
  ) {}

  getRegions() {
    return this.repo.findAllRegions();
  }

  /** The listed Region row for `code`, else the AUD base at full price. */
  async resolveRegion(code?: string | null): Promise<RegionRow> {
    const listed = await this.listedRegion(code);
    return listed ? toRow(listed) : this.baseRegion();
  }

  /**
   * Who is buying, from where, at what price. Country = the signed-in user's
   * profile (signup) country, else GeoIP of `ip` — never anything the client
   * sends. Tier discounts apply only to listed countries.
   */
  async resolveContext(opts: { userId?: string | null; ip: string | null }): Promise<PricingContextDto> {
    const profile = opts.userId ? await this.repo.findUserCountry(opts.userId) : null;
    const geo = profile ? null : this.geoIp.lookupCountry(opts.ip);
    const country = (profile ?? geo)?.toUpperCase() ?? null;
    const listed = await this.listedRegion(country);
    // A regional discount needs proof of location (IP matches profile, no
    // VPN). Failing that never blocks payment — the buyer pays full AUD.
    // Guests are only previewing; checkout always re-prices signed in.
    const priced =
      listed &&
      (listed.multiplier >= 1 || !opts.userId || this.geoIp.verifyCheckout(opts.ip, profile).allowed);
    return {
      country,
      source: profile ? "profile" : geo ? "geo" : "default",
      region: priced ? toRow(listed) : await this.baseRegion(),
      display: country ? await this.displayFor(country, listed) : null,
    };
  }

  priceForCourse(baseCents: number, region: RegionRow): number {
    return regionalPriceCents(baseCents, region);
  }

  /** A tier-priced Region row; the base region is never "listed" so its row can't discount. */
  private async listedRegion(code?: string | null): Promise<Region | null> {
    if (!code || code.toUpperCase() === DEFAULT_REGION) return null;
    return this.repo.findRegionByCode(code.toUpperCase());
  }

  /** Unlisted countries always price at multiplier 1, even if someone edited the AU row. */
  private async baseRegion(): Promise<RegionRow> {
    const base = await this.repo.findRegionByCode(DEFAULT_REGION);
    return base ? { ...toRow(base), fxRate: 1, multiplier: 1 } : FALLBACK_REGION;
  }

  private async displayFor(country: string, listed: Region | null): Promise<DisplayCurrencyDto | null> {
    const tender = listed ?? tenderFor(country);
    if (!tender || tender.currency.toUpperCase() === BASE_CURRENCY) return null;
    const currency = tender.currency.toUpperCase();

    // Feed rate first; a listed region's own (e.g. hand-set) rate covers gaps.
    const fresh = (r?: { rate: number; updatedAt: Date | null } | null) =>
      r?.updatedAt && Date.now() - r.updatedAt.getTime() <= FX_DISPLAY_STALE_AFTER_MS
        ? { rate: r.rate, updatedAt: r.updatedAt }
        : null;
    const fx =
      fresh((await this.fxRates()).get(currency)) ??
      fresh(listed && { rate: listed.fxRate, updatedAt: listed.fxUpdatedAt });
    if (!fx) return null;

    return { currency, symbol: tender.symbol, fxRate: fx.rate, asOf: fx.updatedAt.toISOString() };
  }

  private async fxRates() {
    if (!this.fxCache || Date.now() - this.fxCache.at > FX_CACHE_TTL_MS) {
      const rows = await this.repo.findFxRates();
      this.fxCache = { at: Date.now(), rates: new Map(rows.map((r) => [r.currency, r])) };
    }
    return this.fxCache.rates;
  }
}
