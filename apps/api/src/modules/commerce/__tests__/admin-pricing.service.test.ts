import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { BadRequestException, ServiceUnavailableException } from "@nestjs/common";
import { AdminPricingService } from "../admin-pricing.service";
import type { PricingRepository } from "../pricing.repository";

function makeService(repoOverrides: Record<string, unknown> = {}) {
  const repo = {
    findRegionByCode: vi.fn().mockResolvedValue(null),
    findTierById: vi.fn().mockResolvedValue(null),
    createRegion: vi.fn().mockResolvedValue({}),
    findAllTiersAndRegions: vi.fn().mockResolvedValue([[], []]),
    findFxRate: vi.fn().mockResolvedValue(null),
    updateRegion: vi.fn().mockResolvedValue({}),
    ...repoOverrides,
  } as unknown as PricingRepository;
  const config = { get: () => "https://fx.example/latest/AUD" };
  return { service: new AdminPricingService(repo, config as never), repo };
}

const baseInput = {
  code: "FR",
  currency: "EUR",
  symbol: "€",
  fxRate: 0.92,
};

describe("AdminPricingService.createRegion", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects an unknown tierId even when a custom multiplier is supplied", async () => {
    const { service, repo } = makeService();
    await expect(
      service.createRegion({
        ...baseInput,
        tierId: "missing-tier",
        multiplier: 0.5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.findTierById).toHaveBeenCalledWith("missing-tier");
    expect(repo.createRegion).not.toHaveBeenCalled();
  });

  it("stamps fxUpdatedAt so a new non-AUD rate is not stale", async () => {
    const created: Record<string, unknown>[] = [];
    const { service, repo } = makeService({
      findTierById: vi.fn().mockResolvedValue({ id: "t1", multiplier: 1 }),
      createRegion: vi.fn(async (data) => {
        created.push(data as Record<string, unknown>);
        return data;
      }),
      findAllTiersAndRegions: vi.fn().mockResolvedValue([
        [{ id: "t1", name: "Tier 1", multiplier: 1, countries: [] }],
        [
          {
            code: "FR",
            country: "France",
            flag: "🇫🇷",
            currency: "EUR",
            symbol: "€",
            locale: "en-US",
            fxRate: 0.92,
            fxUpdatedAt: new Date(),
            multiplier: 1,
            tierId: "t1",
            override: false,
          },
        ],
      ]),
    });

    const dto = await service.createRegion({ ...baseInput, tierId: "t1" });
    expect(created[0]?.fxUpdatedAt).toBeInstanceOf(Date);
    const fr = dto.regions.find((r) => r.code === "FR");
    expect(fr?.fxStale).toBe(false);
    expect(fr?.fxUpdatedAt).toBeTruthy();
  });
});

describe("AdminPricingService.lookupFxRate", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("returns 1 for AUD without hitting the feed", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { service } = makeService();
    await expect(service.lookupFxRate("aud")).resolves.toEqual({ currency: "AUD", rate: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("prefers the FX job's stored rate over a live feed call", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { service } = makeService({
      findFxRate: vi.fn().mockResolvedValue({ currency: "DKK", rate: 4.4733, updatedAt: new Date() }),
    });
    await expect(service.lookupFxRate("dkk")).resolves.toEqual({ currency: "DKK", rate: 4.4733 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns the feed rate for a covered currency, rounded to 6 s.f.", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ result: "success", base_code: "AUD", rates: { EUR: 0.6094718 } }),
      }),
    );
    const { service } = makeService();
    await expect(service.lookupFxRate("eur")).resolves.toEqual({ currency: "EUR", rate: 0.609472 });
  });

  it("rejects a currency the feed omits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ result: "success", base_code: "AUD", rates: { EUR: 0.92 } }),
      }),
    );
    const { service } = makeService();
    await expect(service.lookupFxRate("BDT")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("surfaces an unreachable feed as unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ETIMEDOUT")));
    const { service } = makeService();
    await expect(service.lookupFxRate("EUR")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe("AdminPricingService.updateRegion — base region", () => {
  const au = {
    code: "AU",
    currency: "AUD",
    fxRate: 1,
    multiplier: 1,
    tierId: "t1",
    override: false,
  };
  const make = () =>
    makeService({
      findRegionByCode: vi.fn().mockResolvedValue(au),
      findTierById: vi.fn(async (id: string) =>
        id === "t3" ? { id, multiplier: 0.35 } : { id, multiplier: 1 },
      ) as never,
    });

  it.each([
    ["currency", { currency: "USD" }],
    ["fxRate", { fxRate: 1.5 }],
    ["multiplier", { multiplier: 0.8 }],
    ["discounted tier", { tierId: "t3" }],
  ])("rejects changing AU's %s", async (_label, patch) => {
    const { service, repo } = make();
    await expect(service.updateRegion("AU", patch)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.updateRegion).not.toHaveBeenCalled();
  });

  it("still allows harmless AU edits", async () => {
    const { service, repo } = make();
    await service.updateRegion("AU", { symbol: "AU$" });
    expect(repo.updateRegion).toHaveBeenCalled();
  });
});
