import { describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import type { Env } from "../../../config/env";
import { GeoIpService } from "../geoip.service";

function configStub(values: Partial<Record<keyof Env, unknown>>) {
  return {
    get: (key: keyof Env) => values[key],
  } as ConfigService<Env, true>;
}

describe("GeoIpService", () => {
  it("rejects checkout when enabled but the country database is not loaded", () => {
    const service = new GeoIpService(
      configStub({
        GEOIP_CHECKOUT_ENABLED: true,
        NODE_ENV: "production",
      }),
    );

    expect(service.verifyCheckout("203.0.113.10", "US")).toEqual({
      allowed: false,
      reason: "verification_unavailable",
    });
  });

  it("allows checkout when geo verification is disabled", () => {
    const service = new GeoIpService(
      configStub({
        GEOIP_CHECKOUT_ENABLED: false,
        NODE_ENV: "production",
      }),
    );

    expect(service.verifyCheckout("203.0.113.10", "US")).toEqual({
      allowed: true,
    });
  });

  it("returns null from lookupCountry when no database is loaded or the address is local", () => {
    const service = new GeoIpService(
      configStub({
        GEOIP_CHECKOUT_ENABLED: false,
        NODE_ENV: "test",
      }),
    );

    expect(service.lookupCountry("1.1.1.1")).toBeNull();
    expect(service.lookupCountry("127.0.0.1")).toBeNull();
    expect(service.lookupCountry(null)).toBeNull();
  });

  it("returns the ISO country from the loaded database", () => {
    const service = new GeoIpService(
      configStub({
        GEOIP_CHECKOUT_ENABLED: false,
        NODE_ENV: "test",
      }),
    );
    (
      service as unknown as {
        countryReader: { country: () => { country?: { isoCode?: string } } };
      }
    ).countryReader = {
      country: () => ({ country: { isoCode: "AU" } }),
    };

    expect(service.lookupCountry("1.1.1.1")).toBe("AU");
  });
});
