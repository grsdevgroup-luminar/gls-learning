import {
  Injectable,
  Logger,
  OnModuleInit,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reader, AddressNotFoundError } from "@maxmind/geoip2-node";
import type { Env } from "../../config/env";
import { isPrivateOrLocalIp } from "../../common/utils/client-ip";
import {
  CHECKOUT_GEO_MESSAGES,
  evaluateCheckoutGeo,
  type GeoIpCheckoutVerdict,
} from "./geoip-checkout";

type MmdbReader = Awaited<ReturnType<typeof Reader.open>>;

@Injectable()
export class GeoIpService implements OnModuleInit {
  private readonly logger = new Logger(GeoIpService.name);
  private countryReader: MmdbReader | null = null;
  private anonymousReader: MmdbReader | null = null;
  private active = false;

  constructor(private readonly config: ConfigService<Env, true>) {}

  get checkoutEnabled(): boolean {
    return this.config.get("GEOIP_CHECKOUT_ENABLED", { infer: true });
  }

  async onModuleInit(): Promise<void> {
    const countryPath = this.config.get("MAXMIND_COUNTRY_DB_PATH", { infer: true });

    if (!this.checkoutEnabled) {
      this.logger.log("Checkout geo verification disabled (GEOIP_CHECKOUT_ENABLED=false)");
    }

    if (this.checkoutEnabled && !countryPath) {
      throw new Error(
        "GEOIP_CHECKOUT_ENABLED is true but MAXMIND_COUNTRY_DB_PATH is not set",
      );
    }

    if (countryPath) {
      try {
        this.countryReader = await Reader.open(countryPath);
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        if (this.checkoutEnabled) {
          throw new Error(
            `Failed to open MaxMind country database at ${countryPath}: ${detail}`,
          );
        }
        this.logger.warn(
          `Country database at ${countryPath} not opened — IP pricing disabled: ${detail}`,
        );
      }
    }

    if (!this.checkoutEnabled) return;

    const anonymousPath = this.config.get("MAXMIND_ANONYMOUS_IP_DB_PATH", {
      infer: true,
    });
    if (anonymousPath) {
      try {
        this.anonymousReader = await Reader.open(anonymousPath);
      } catch (err) {
        this.logger.warn(
          `Failed to open MaxMind Anonymous IP database at ${anonymousPath} — VPN detection disabled`,
          err instanceof Error ? err.message : String(err),
        );
      }
    } else {
      this.logger.warn(
        "MAXMIND_ANONYMOUS_IP_DB_PATH not set — VPN/proxy detection disabled at checkout",
      );
    }

    this.active = true;
    this.logger.log("Checkout geo verification enabled");
  }

  /**
   * ISO country for a public IP, for storefront price display.
   * Null when the address is missing, local, or the country database is not loaded.
   * Does not apply checkout allow/deny policy.
   */
  lookupCountry(ip: string | null): string | null {
    const normalized = ip?.trim() ?? "";
    if (!normalized || isPrivateOrLocalIp(normalized) || !this.countryReader) return null;
    try {
      const record = this.countryReader.country(normalized);
      return record.country?.isoCode?.toUpperCase() ?? null;
    } catch (err) {
      if (!(err instanceof AddressNotFoundError)) {
        this.logger.warn(
          `Country lookup failed for ${normalized}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return null;
    }
  }

  verifyCheckout(
    ip: string | null,
    profileCountry: string | null,
  ): GeoIpCheckoutVerdict {
    const nodeEnv = this.config.get("NODE_ENV", { infer: true });

    if (this.checkoutEnabled && (!this.active || !this.countryReader)) {
      return this.finishVerify(
        { allowed: false, reason: "verification_unavailable" },
        { ip, profileCountry, geoCountry: null, anonymous: null },
      );
    }

    if (!this.checkoutEnabled) {
      return { allowed: true };
    }

    const normalizedIp = ip?.trim() ?? null;
    if (!normalizedIp || isPrivateOrLocalIp(normalizedIp)) {
      return this.finishVerify(
        evaluateCheckoutGeo({
          enabled: true,
          nodeEnv,
          ip: normalizedIp,
          profileCountry,
          geoCountry: null,
          anonymous: null,
        }),
        {
          ip: normalizedIp,
          profileCountry,
          geoCountry: null,
          anonymous: null,
        },
      );
    }

    let anonymous = null;
    if (this.anonymousReader) {
      try {
        const record = this.anonymousReader.anonymousIP(normalizedIp);
        anonymous = {
          isAnonymousVpn: record.isAnonymousVpn,
          isPublicProxy: record.isPublicProxy,
          isTorExitNode: record.isTorExitNode,
          isResidentialProxy: record.isResidentialProxy,
        };
      } catch (err) {
        if (!(err instanceof AddressNotFoundError)) {
          this.logger.warn(
            `Anonymous IP lookup failed for ${normalizedIp}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }

    const countryReader = this.countryReader;
    if (!countryReader) {
      return this.finishVerify(
        { allowed: false, reason: "verification_unavailable" },
        { ip: normalizedIp, profileCountry, geoCountry: null, anonymous },
      );
    }

    let geoCountry: string | null = null;
    try {
      const record = countryReader.country(normalizedIp);
      geoCountry = record.country?.isoCode ?? null;
    } catch (err) {
      if (!(err instanceof AddressNotFoundError)) {
        this.logger.warn(
          `Country lookup failed for ${normalizedIp}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    return this.finishVerify(
      evaluateCheckoutGeo({
        enabled: true,
        nodeEnv,
        ip: normalizedIp,
        profileCountry,
        geoCountry,
        anonymous,
      }),
      { ip: normalizedIp, profileCountry, geoCountry, anonymous },
    );
  }

  private finishVerify(
    verdict: GeoIpCheckoutVerdict,
    ctx: {
      ip: string | null;
      profileCountry: string | null;
      geoCountry: string | null;
      anonymous: {
        isAnonymousVpn: boolean;
        isPublicProxy: boolean;
        isTorExitNode: boolean;
        isResidentialProxy: boolean;
      } | null;
    },
  ): GeoIpCheckoutVerdict {
    const anon = ctx.anonymous
      ? ` vpn=${ctx.anonymous.isAnonymousVpn} proxy=${ctx.anonymous.isPublicProxy} tor=${ctx.anonymous.isTorExitNode} residential=${ctx.anonymous.isResidentialProxy}`
      : " anonymousDb=unset";
    this.logger.log(
      `Checkout geo ip=${ctx.ip ?? "null"} profileCountry=${ctx.profileCountry ?? "null"} geoCountry=${ctx.geoCountry ?? "null"} allowed=${verdict.allowed}${verdict.allowed ? "" : ` reason=${verdict.reason}`}${anon}`,
    );
    return verdict;
  }

  messageFor(verdict: GeoIpCheckoutVerdict): string | null {
    if (verdict.allowed) return null;
    return CHECKOUT_GEO_MESSAGES[verdict.reason];
  }
}
