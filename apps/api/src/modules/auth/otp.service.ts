import { HttpException, HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { Env } from "../../config/env";
import { AuthRepository } from "./auth.repository";

export const OTP_TTL_MINUTES = 10;
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
/** Guesses allowed per code (right or wrong). */
export const OTP_MAX_ATTEMPTS = 5;
/** Codes per email per rolling hour / day. Together with OTP_MAX_ATTEMPTS
 *  this caps guessing at 50 per account per day no matter how many IPs an
 *  attacker rotates through — ~0.005%/day against a 1-in-a-million code — and
 *  stops anyone flooding an inbox with codes. */
export const OTP_MAX_PER_HOUR = 5;
export const OTP_MAX_PER_DAY = 10;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Email one-time codes for passwordless sign-in and sign-up. Codes are keyed
 * by (normalised) email, stored only as an HMAC, single-use, short-lived and
 * guess-limited. Issuing a new code retires the previous one.
 */
@Injectable()
export class OtpService {
  private readonly secret: string;

  constructor(
    private readonly repo: AuthRepository,
    config: ConfigService<Env, true>,
  ) {
    this.secret = config.get("JWT_ACCESS_SECRET", { infer: true });
  }

  private hash(email: string, code: string): string {
    return createHmac("sha256", this.secret).update(`${email}:${code}`).digest("hex");
  }

  /** Creates a fresh code for `email`, retiring the previous one. Throws 429
   *  inside the resend cooldown or once the per-email quota is used up. */
  async issue(email: string): Promise<{ id: string; code: string }> {
    return this.repo.withOtpEmailLock(email, async (tx, locked) => {
      if (!locked) {
        throw new HttpException(
          `Please wait ${OTP_RESEND_COOLDOWN_SECONDS}s before requesting another code`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const now = Date.now();
      const latest = await this.repo.findLatestOtp(email, tx);
      const waitMs = latest
        ? latest.createdAt.getTime() + OTP_RESEND_COOLDOWN_SECONDS * 1000 - now
        : 0;
      if (waitMs > 0) {
        throw new HttpException(
          `Please wait ${Math.ceil(waitMs / 1000)}s before requesting another code`,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      const lastHour = await this.repo.countOtpsSince(email, new Date(now - HOUR_MS), tx);
      const lastDay = await this.repo.countOtpsSince(email, new Date(now - DAY_MS), tx);
      if (lastHour >= OTP_MAX_PER_HOUR || lastDay >= OTP_MAX_PER_DAY) {
        throw new HttpException(
          "Too many codes requested for this email. Please try again later.",
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      await this.repo.deleteOtpsBefore(email, new Date(now - DAY_MS), tx);
      const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
      const row = await this.repo.createOtp(
        { email, codeHash: this.hash(email, code), expiresAt: new Date(now + OTP_TTL_MINUTES * 60_000) },
        tx,
      );
      return { id: row.id, code };
    });
  }

  /** True once, for the newest live code of `email`; every call (right or
   *  wrong) spends one of its attempts. */
  async verify(email: string, code: string): Promise<boolean> {
    const latest = await this.repo.findLatestOtp(email);
    const now = new Date();
    if (!latest || latest.consumedAt || latest.expiresAt <= now) return false;
    const { count } = await this.repo.spendOtpAttempt(latest.id, OTP_MAX_ATTEMPTS);
    if (count === 0) return false;
    const expected = Buffer.from(latest.codeHash, "hex");
    const actual = Buffer.from(this.hash(email, code), "hex");
    if (!timingSafeEqual(expected, actual)) return false;
    return (await this.repo.consumeOtp(latest.id, now)).count === 1;
  }
}
