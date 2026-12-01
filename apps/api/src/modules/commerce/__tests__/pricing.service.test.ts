import { describe, expect, it, vi } from "vitest";
import { PricingService } from "../pricing.service";

const now = new Date();
const old = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
const REGIONS: Record<string, object> = {
  // An admin "edited" AU — unlisted countries must still pay full price.
  AU: { code: "AU", country: "Australia", flag: "🇦🇺", currency: "AUD", symbol: "A$", locale: "en-AU", fxRate: 1, multiplier: 0.5, tierId: "t1", override: true, fxUpdatedAt: null },
  IN: { code: "IN", country: "India", flag: "🇮🇳", currency: "INR", symbol: "₹", locale: "en-IN", fxRate: 55, multiplier: 0.35, tierId: "t3", override: false, fxUpdatedAt: now },
};

function make(opts: { userCountry?: string | null; geo?: string | null; fx?: object[]; verified?: boolean } = {}) {
  const repo = {
    findRegionByCode: vi.fn(async (code: string) => REGIONS[code] ?? null),
    findUserCountry: vi.fn(async () => opts.userCountry ?? null),
    findFxRates: vi.fn(async () => opts.fx ?? []),
  };
  const geoIp = {
    lookupCountry: vi.fn(() => opts.geo ?? null),
    verifyCheckout: vi.fn(() => ({ allowed: opts.verified ?? true })),
  };
  return { service: new PricingService(repo as never, geoIp as never), geoIp };
}

describe("PricingService.resolveContext", () => {
  it("a failed location check drops the discount instead of blocking", async () => {
    const { service } = make({ userCountry: "IN", verified: false });
    const ctx = await service.resolveContext({ userId: "u1", ip: "1.2.3.4" });
    expect(ctx.region).toMatchObject({ code: "AU", multiplier: 1 });
    expect(ctx.display).toMatchObject({ currency: "INR" }); // estimate still in their currency
  });

  it("prices by profile country, ignoring GeoIP", async () => {
    const { service, geoIp } = make({ userCountry: "IN", geo: "US" });
    const ctx = await service.resolveContext({ userId: "u1", ip: "1.2.3.4" });
    expect(ctx).toMatchObject({ country: "IN", source: "profile", region: { code: "IN", multiplier: 0.35 } });
    expect(ctx.display).toMatchObject({ currency: "INR", fxRate: 55 });
    expect(geoIp.lookupCountry).not.toHaveBeenCalled();
  });

  it("gives an unlisted country full AUD price with a feed estimate", async () => {
    const { service } = make({ geo: "DK", fx: [{ currency: "DKK", rate: 4.4733, updatedAt: now }] });
    const ctx = await service.resolveContext({ ip: "1.2.3.4" });
    expect(ctx).toMatchObject({ country: "DK", source: "geo", region: { code: "AU", multiplier: 1, fxRate: 1 } });
    expect(ctx.display).toEqual({ currency: "DKK", symbol: "kr", fxRate: 4.4733, asOf: now.toISOString() });
  });

  it("hides the estimate for a stale rate, AUD, or no country", async () => {
    const stale = make({ geo: "DK", fx: [{ currency: "DKK", rate: 4.4, updatedAt: old }] });
    expect((await stale.service.resolveContext({ ip: "x" })).display).toBeNull();
    const aud = make({ geo: "AU" });
    expect((await aud.service.resolveContext({ ip: "x" })).display).toBeNull();
    const none = make();
    expect(await none.service.resolveContext({ ip: null })).toMatchObject({
      country: null,
      source: "default",
      display: null,
      region: { code: "AU", multiplier: 1 },
    });
  });
});
