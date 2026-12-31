import { Prisma, type UploadStatus } from "@prisma/client";
import type { OrgUnfinishedUploadDto } from "@grslearning/shared";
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

/** Statuses whose bytes haven't all reached Bunny. Their `durationSec` is only
 *  what the browser declared: a reservation, not usage. */
const UNSENT_STATUSES: UploadStatus[] = ["CREATED", "UPLOADING"];

/** No heartbeat for this long: shown as interrupted. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
/** No heartbeat for this long: its reserved minutes are released. The upload
 *  can still be resumed; its real length is checked after processing. */
export const UPLOAD_RESERVATION_MS = 60 * 60_000;

/** The org's uploads that haven't settled, with the length each one holds.
 *  Unknown lengths hold the maximum, since Bunny charges on arrival. */
export async function orgUnfinishedUploads(
  db: Db, orgId: string, userId: string, maxVideoSec: number, now = new Date(),
): Promise<OrgUnfinishedUploadDto[]> {
  const rows = await db.upload.findMany({
    where: { orgId, OR: [{ status: { in: UNSENT_STATUSES } }, { status: "PROCESSING", durationSec: null }] },
    select: { id: true, filename: true, status: true, durationSec: true, updatedAt: true, ownerUserId: true, lessonId: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => {
    const quietMs = now.getTime() - row.updatedAt.getTime();
    const processing = row.status === "PROCESSING";
    return {
      uploadId: row.id,
      filename: row.filename,
      state: processing ? "processing" : quietMs > INTERRUPTED_AFTER_MS ? "interrupted" : "uploading",
      reservedSec: !processing && quietMs > UPLOAD_RESERVATION_MS ? 0 : row.durationSec ?? maxVideoSec,
      canDiscard: !processing && row.ownerUserId === userId && !row.lessonId,
    };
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

/** Seconds of video the org sent to Bunny this calendar month, including ones
 *  since deleted or refused — encoding was already paid for. */
export async function orgUploadSecondsSince(db: Db, orgId: string, since: Date, excludeUploadId?: string): Promise<number> {
  const agg = await db.upload.aggregate({
    _sum: { durationSec: true },
    where: {
      orgId,
      createdAt: { gte: since },
      status: { notIn: UNSENT_STATUSES },
      ...(excludeUploadId ? { id: { not: excludeUploadId } } : {}),
    },
  });
  return agg._sum.durationSec ?? 0;
}

export async function orgUploadMinutesThisMonth(db: Db, orgId: string, now = new Date()): Promise<number> {
  return Math.ceil((await orgUploadSecondsSince(db, orgId, monthStart(now))) / 60);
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
