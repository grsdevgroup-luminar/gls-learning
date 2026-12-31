import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Env } from "../../config/env";

/**
 * Private links to an organization application's status page. The applicant
 * has no account yet, so the link itself is the credential: the `key` is an
 * HMAC of the application id under the server secret, so it can't be guessed
 * or derived from another applicant's link, and needs no database column.
 */
@Injectable()
export class OrgApplicationLinks {
  private readonly secret: string;

  constructor(config: ConfigService<Env, true>) {
    this.secret = config.get("JWT_ACCESS_SECRET", { infer: true });
  }

  key(applicationId: string): string {
    return createHmac("sha256", this.secret)
      .update(`org-application-status:${applicationId}`)
      .digest("base64url");
  }

  /** Constant-time comparison; any malformed key simply fails. */
  verify(applicationId: string, key: unknown): boolean {
    if (typeof key !== "string" || !key) return false;
    const expected = Buffer.from(this.key(applicationId));
    const given = Buffer.from(key);
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  /** Web path (no origin) for the applicant's status page. */
  statusPath(applicationId: string): string {
    return `/organization-application/${encodeURIComponent(applicationId)}?key=${this.key(applicationId)}`;
  }
}
