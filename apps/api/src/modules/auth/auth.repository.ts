import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";
import type { PendingApplicationKind } from "../../common/utils/pending-application";

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findPendingOrganizationApplication(email: string) {
    return this.prisma.organizationApplication.findFirst({ where: { email, status: "PENDING" }, select: { id: true, orgName: true } });
  }

  /** The role application (if any) this email has under review. One open
   *  application per email across organization, instructor and delivery
   *  partner, until an admin rejects it. */
  async findPendingApplicationKind(email: string): Promise<PendingApplicationKind | null> {
    const where = { email: { equals: email, mode: "insensitive" as const }, status: "PENDING" as const };
    const [org, instructor, partner] = await Promise.all([
      this.prisma.organizationApplication.findFirst({ where, select: { id: true } }),
      this.prisma.instructorApplication.findFirst({ where, select: { id: true } }),
      this.prisma.deliveryPartnerApplication.findFirst({ where, select: { id: true } }),
    ]);
    if (org) return "organization";
    if (instructor) return "instructor";
    if (partner) return "delivery partner";
    return null;
  }

  /** True when this account's latest instructor application was rejected —
   *  the only case where an existing learner account may apply (to teach). */
  async canReapplyAsInstructor(userId: string): Promise<boolean> {
    const latest = await this.prisma.instructorApplication.findFirst({
      where: { userId },
      orderBy: { appliedAt: "desc" },
      select: { status: true },
    });
    return latest?.status === "REJECTED";
  }

  createOrganizationApplication(data: { orgName: string; name: string; email: string; country: string; seatCount: number; businessNumber: string; customFields: { label: string; value: string }[] }) {
    const { orgName, name, email, country, seatCount, businessNumber, customFields } = data;
    return this.prisma.organizationApplication.create({ data: { orgName, name, email, country, seatCount, businessNumber, customFields } });
  }

  deleteRefreshTokensByUser(userId: string, tx?: Db) {
    return this.db(tx).refreshToken.deleteMany({ where: { userId } });
  }

  updateUserProfile(
    userId: string,
    data: Prisma.UserUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).user.update({
      where: { id: userId },
      // `?? undefined` would swallow an explicit null, leaving no way to clear
      // a field the schema declares nullable — only an absent key means "leave".
      data,
    });
  }

  createRefreshToken(
    data: Prisma.RefreshTokenUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).refreshToken.create({ data });
  }

  findRefreshTokenByHash(tokenHash: string, tx?: Db) {
    return this.db(tx).refreshToken.findUnique({ where: { tokenHash } });
  }

  /** Live sessions for a user, oldest first — the set concurrent-session
   *  capping evicts from. */
  findActiveRefreshTokensForUser(userId: string, now: Date, tx?: Db) {
    return this.db(tx).refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: "asc" },
    });
  }

  revokeRefreshTokenByHash(tokenHash: string, revokedAt: Date, tx?: Db) {
    return this.db(tx).refreshToken.update({
      where: { tokenHash },
      data: { revokedAt },
    });
  }

  revokeActiveRefreshTokensForUser(userId: string, revokedAt: Date, tx?: Db) {
    return this.db(tx).refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt },
    });
  }

  deleteRefreshTokensByHash(tokenHash: string, tx?: Db) {
    return this.db(tx).refreshToken.deleteMany({ where: { tokenHash } });
  }

  findLatestOtp(email: string, tx?: Db) {
    return this.db(tx).otpCode.findFirst({
      where: { email },
      orderBy: { createdAt: "desc" },
    });
  }

  /** Runs `fn` in a transaction holding a per-email advisory lock, so the
   *  cooldown / quota checks inside can't be raced past by parallel requests.
   *  Never waits: if another request holds the lock, `fn` gets `locked=false`
   *  (that request is mid-issue, so this one is inside the cooldown anyway). */
  withOtpEmailLock<T>(email: string, fn: (tx: Db, locked: boolean) => Promise<T>) {
    return this.prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${`otp:${email}`})) AS locked`;
      return fn(tx, locked);
    });
  }

  countOtpsSince(email: string, since: Date, tx?: Db) {
    return this.db(tx).otpCode.count({ where: { email, createdAt: { gt: since } } });
  }

  /** Rows older than the quota window are only history; drop them. Newer
   *  ones stay so the per-email quota can count them (verification only ever
   *  looks at the newest row, so earlier codes are dead either way). */
  deleteOtpsBefore(email: string, before: Date, tx?: Db) {
    return this.db(tx).otpCode.deleteMany({ where: { email, createdAt: { lte: before } } });
  }

  createOtp(data: { email: string; codeHash: string; expiresAt: Date }, tx?: Db) {
    return this.db(tx).otpCode.create({ data });
  }

  /** Atomically spends one guess; count 0 means the guess budget is gone. */
  spendOtpAttempt(id: string, maxAttempts: number, tx?: Db) {
    return this.db(tx).otpCode.updateMany({
      where: { id, attempts: { lt: maxAttempts } },
      data: { attempts: { increment: 1 } },
    });
  }

  /** Atomic single-use claim: a concurrent replay can never also succeed. */
  consumeOtp(id: string, now: Date, tx?: Db) {
    return this.db(tx).otpCode.updateMany({
      where: { id, consumedAt: null, expiresAt: { gt: now } },
      data: { consumedAt: now },
    });
  }

  markEmailVerified(userId: string, tx?: Db) {
    return this.db(tx).user.update({ where: { id: userId }, data: { emailVerified: true } });
  }
}
