import { Prisma } from "@prisma/client";
import type { Db } from "../../common/types";
import { monthStart, usageMonth } from "./org-plan";

export const GB = 1024 ** 3;

/** Upload states that still occupy Bunny storage (or are about to). */
export const LIVE_UPLOAD_STATUSES = ["CREATED", "UPLOADING", "PROCESSING", "READY"] as const;

/** Bytes the org's videos occupy: Bunny's `storageSize` once known, else the
 *  size declared at upload. A video counts while it's still being uploaded /
 *  not yet attached, or while a live (non-archived) lesson uses it — so
 *  removing or replacing a video frees its space. cloudflareUid is unique, so a
 *  video shared by a course and its revision is counted once. */
export async function orgStorageBytes(db: Db, orgId: string): Promise<number> {
  const [row] = await db.$queryRaw<{ bytes: bigint | null }[]>(Prisma.sql`
    SELECT COALESCE(SUM(COALESCE(u."storageBytes", u."bytes")), 0)::bigint AS "bytes"
      FROM "Upload" u
     WHERE u."orgId" = ${orgId}
       AND u."status" IN ('CREATED', 'UPLOADING', 'PROCESSING', 'READY')
       AND (u."lessonId" IS NULL OR EXISTS (
             SELECT 1 FROM "Lesson" l JOIN "Section" s ON s."id" = l."sectionId"
              WHERE l."cfVideoUid" = u."cloudflareUid"
                AND l."archivedAt" IS NULL AND s."archivedAt" IS NULL))`);
  return Number(row?.bytes ?? 0);
}

/** Uploads still on their way to Bunny — their length isn't known yet. */
export function orgInFlightUploads(db: Db, orgId: string): Promise<number> {
  return db.upload.count({
    where: { orgId, durationSec: null, status: { in: ["CREATED", "UPLOADING", "PROCESSING"] } },
  });
}

/** The org that owns a course: its own, or (for a revision copy, which has no
 *  ownerOrgId) its live original's. */
export async function courseOwnerOrgId(db: Db, courseId: string): Promise<string | null> {
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { ownerOrgId: true, revisionOf: { select: { ownerOrgId: true } } },
  });
  return course?.ownerOrgId ?? course?.revisionOf?.ownerOrgId ?? null;
}

/** Minutes of video the org uploaded (and Bunny encoded) this calendar month,
 *  including ones since deleted — encoding was already paid for. */
export async function orgUploadMinutesThisMonth(db: Db, orgId: string, now = new Date()): Promise<number> {
  const agg = await db.upload.aggregate({
    _sum: { durationSec: true },
    where: { orgId, createdAt: { gte: monthStart(now) } },
  });
  return Math.ceil((agg._sum.durationSec ?? 0) / 60);
}

/** Estimated streaming this month (the hourly sync writes it). */
export function orgStreamingBytes(
  org: { streamingBytesMonth: bigint; streamingMonth: string | null },
  now = new Date(),
): number {
  return org.streamingMonth === usageMonth(now) ? Number(org.streamingBytesMonth) : 0;
}

export function overGbLimit(usedBytes: number, limitGb: number | null): boolean {
  return limitGb !== null && usedBytes >= limitGb * GB;
}
