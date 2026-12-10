import { BadRequestException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import type { PrismaService } from "../../prisma/prisma.service";

/**
 * Audit entry written inside the same transaction as the change, and allowed
 * to fail it. Not AuditService.record: that swallows errors, and swallowing a
 * failed statement inside a Postgres transaction leaves it aborted — COMMIT
 * then silently rolls back while the API still reports success.
 */
export function writeAudit(
  tx: Prisma.TransactionClient,
  input: { actorUserId: string; action: string; entity: string; entityId: string; metadata: Record<string, unknown> },
) {
  return tx.auditLog.create({
    data: { ...input, metadata: input.metadata as Prisma.InputJsonValue },
  });
}

/** Shared by the legacy and issued certificate admin tools. */

/** Strict YYYY-MM-DD → UTC midnight, or null if it isn't a real date. */
export function dateValue(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function isoDay(date: Date | null | undefined): string | null {
  return date ? date.toISOString().slice(0, 10) : null;
}

/** Every admin edit, removal or revocation needs a reason for the audit log. */
export function requireReason(body: unknown): string {
  const reason = typeof (body as { reason?: unknown })?.reason === "string"
    ? (body as { reason: string }).reason.trim()
    : "";
  if (reason.length < 5 || reason.length > 500) {
    throw new BadRequestException("Give a reason (5–500 characters). It is kept in the audit log.");
  }
  return reason;
}

/** The exact Certificate Number, typed by the admin to confirm a destructive action. */
export function requireConfirmSerial(body: unknown, serial: string) {
  const typed = typeof (body as { confirmSerial?: unknown })?.confirmSerial === "string"
    ? (body as { confirmSerial: string }).confirmSerial.trim()
    : "";
  if (typed.toLowerCase() !== serial.toLowerCase()) {
    throw new BadRequestException("Type the Certificate Number exactly to confirm.");
  }
}

/**
 * Whether any certificate — issued here or legacy — other than the one being
 * edited already uses one of `identifiers` as its Certificate Number or
 * Unique ID (case-insensitive). Both kinds share one verification lookup, so
 * numbers must be unique across them.
 */
export async function identifierClash(
  prisma: PrismaService,
  identifiers: (string | null | undefined)[],
  exclude: { certificateId?: string; legacyId?: string },
) {
  // Blank IDs (a legacy certificate without a Unique ID) can't clash.
  const values = identifiers.filter((value): value is string => Boolean(value?.trim()));
  if (values.length === 0) return false;
  const or = values.flatMap((value) => [
    { uniqueId: { equals: value, mode: "insensitive" as const } },
    { serial: { equals: value, mode: "insensitive" as const } },
  ]);
  const [current, legacy] = await Promise.all([
    prisma.certificate.findFirst({
      where: { OR: or, ...(exclude.certificateId ? { NOT: { id: exclude.certificateId } } : {}) },
      select: { id: true },
    }),
    prisma.legacyCertificate.findFirst({
      where: { OR: or, ...(exclude.legacyId ? { NOT: { id: exclude.legacyId } } : {}) },
      select: { id: true },
    }),
  ]);
  return Boolean(current ?? legacy);
}

export function isUniqueViolation(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "P2002");
}

/** Parse `page` / `pageSize` query strings; pageSize 1–100, default 25. */
export function pageParams(query: { page?: string; pageSize?: string }) {
  return {
    pageSize: Math.min(100, Math.max(1, Number.parseInt(query.pageSize ?? "", 10) || 25)),
    requestedPage: Math.max(1, Number.parseInt(query.page ?? "", 10) || 1),
  };
}
