import { Injectable } from "@nestjs/common";
import { Prisma, UploadStatus } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";

/** Statuses that may still advance to READY or FAILED (encoding lifecycle). */
export const ENCODING_TRANSITION_STATUSES: UploadStatus[] = [
  UploadStatus.CREATED,
  UploadStatus.UPLOADING,
  UploadStatus.PROCESSING,
];

@Injectable()
export class UploadRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findByCloudflareUid(cloudflareUid: string) {
    return this.prisma.upload.findUnique({ where: { cloudflareUid } });
  }

  findById(uploadId: string) {
    return this.prisma.upload.findUnique({ where: { id: uploadId } });
  }

  /** Processing state of the uploads behind these video ids (course builder). */
  findStatusesByCloudflareUids(cloudflareUids: string[]) {
    if (cloudflareUids.length === 0) return Promise.resolve([]);
    return this.prisma.upload.findMany({
      where: { cloudflareUid: { in: cloudflareUids } },
      select: { id: true, cloudflareUid: true, status: true, failureReason: true },
    });
  }

  /**
   * Uploads whose encoding outcome hasn't arrived: PROCESSING ones, and
   * UPLOADING ones quiet since `uploadingBefore` (the browser may have closed
   * before reporting completion). Oldest first, so none is starved.
   */
  findPendingEncoding(uploadingBefore: Date, limit: number) {
    return this.prisma.upload.findMany({
      where: {
        cloudflareUid: { not: null },
        OR: [
          { status: UploadStatus.PROCESSING },
          { status: UploadStatus.UPLOADING, updatedAt: { lt: uploadingBefore } },
        ],
      },
      orderBy: { updatedAt: "asc" },
      take: limit,
    });
  }

  countLessonsByCfVideoUid(cfVideoUid: string) {
    return this.prisma.lesson.count({ where: { cfVideoUid } });
  }

  findExpiredCreated(before: Date) {
    return this.prisma.upload.findMany({
      where: { status: UploadStatus.CREATED, expiresAt: { lt: before } },
      select: { id: true, cloudflareUid: true },
    });
  }

  findStaleUploading(before: Date) {
    return this.prisma.upload.findMany({
      where: { status: UploadStatus.UPLOADING, updatedAt: { lt: before } },
      select: { id: true, cloudflareUid: true },
    });
  }

  findAbandonedWithCloudflareUid() {
    return this.prisma.upload.findMany({
      where: {
        status: UploadStatus.ABANDONED,
        cloudflareUid: { not: null },
      },
      select: { id: true, cloudflareUid: true },
    });
  }

  findUnattachedFailedBefore(before: Date) {
    return this.prisma.upload.findMany({
      where: {
        status: UploadStatus.FAILED,
        lessonId: null,
        updatedAt: { lt: before },
        cloudflareUid: { not: null },
      },
      select: { id: true, cloudflareUid: true },
    });
  }

  /** READY uploads detached by a replacement or never saved to a lesson. */
  findUnattachedReadyBefore(before: Date) {
    return this.prisma.upload.findMany({
      where: {
        status: UploadStatus.READY,
        lessonId: null,
        updatedAt: { lt: before },
        cloudflareUid: { not: null },
      },
      select: { id: true, cloudflareUid: true },
    });
  }

  markAbandonedIfUnattachedReady(uploadId: string, before: Date) {
    return this.prisma.upload.updateMany({
      where: {
        id: uploadId,
        status: UploadStatus.READY,
        lessonId: null,
        updatedAt: { lt: before },
      },
      data: { status: UploadStatus.ABANDONED },
    });
  }

  /** A successful provider delete should not be requeued by later sweeps. */
  clearDeletedCloudflareUid(cloudflareUid: string) {
    return this.prisma.upload.updateMany({
      where: { cloudflareUid, lessonId: null },
      data: { cloudflareUid: null, status: UploadStatus.ABANDONED },
    });
  }

  markAbandonedIfCreated(uploadId: string, tx?: Db) {
    return this.db(tx).upload.updateMany({
      where: { id: uploadId, status: UploadStatus.CREATED },
      data: { status: UploadStatus.ABANDONED, durationSec: null },
    });
  }

  markAbandonedIfUploading(uploadId: string, tx?: Db) {
    return this.db(tx).upload.updateMany({
      where: { id: uploadId, status: UploadStatus.UPLOADING },
      data: { status: UploadStatus.ABANDONED, durationSec: null },
    });
  }

  findByIdAndOwner(uploadId: string, ownerUserId: string) {
    return this.prisma.upload.findFirst({
      where: { id: uploadId, ownerUserId },
    });
  }

  updateAfterCfInit(
    uploadId: string,
    data: {
      cloudflareUid: string;
      tusUploadUrl: string | null;
      expiresAt: Date;
    },
    tx?: Db,
  ) {
    return this.db(tx).upload.update({
      where: { id: uploadId },
      data: {
        cloudflareUid: data.cloudflareUid,
        tusUploadUrl: data.tusUploadUrl,
        expiresAt: data.expiresAt,
        status: UploadStatus.UPLOADING,
      },
    });
  }

  /** Failed before its bytes reached Bunny: the declared length is dropped,
   *  so it doesn't count toward the org's upload minutes. */
  markFailed(uploadId: string, reason: string, tx?: Db) {
    return this.db(tx).upload.update({
      where: { id: uploadId },
      data: { status: UploadStatus.FAILED, failureReason: reason, durationSec: null },
    });
  }

  markProcessing(uploadId: string, tx?: Db) {
    return this.db(tx).upload.update({
      where: { id: uploadId },
      data: {
        status: UploadStatus.PROCESSING,
        completedAt: new Date(),
      },
    });
  }

  /** UPLOADING → PROCESSING only; never downgrades a READY/FAILED upload that
   *  a concurrent webhook already settled. */
  async markProcessingFromUploading(uploadId: string, tx?: Db): Promise<boolean> {
    const result = await this.db(tx).upload.updateMany({
      where: { id: uploadId, status: UploadStatus.UPLOADING },
      data: { status: UploadStatus.PROCESSING, completedAt: new Date() },
    });
    return result.count > 0;
  }

  markReady(uploadId: string, tx?: Db) {
    return this.db(tx).upload.update({
      where: { id: uploadId },
      data: {
        status: UploadStatus.READY,
        completedAt: new Date(),
        readyAt: new Date(),
      },
    });
  }

  /** Atomically marks READY only from a non-terminal encoding state. */
  async markReadyFromEncoding(uploadId: string, tx?: Db): Promise<boolean> {
    const result = await this.db(tx).upload.updateMany({
      where: {
        id: uploadId,
        status: { in: ENCODING_TRANSITION_STATUSES },
      },
      data: {
        status: UploadStatus.READY,
        completedAt: new Date(),
        readyAt: new Date(),
      },
    });
    return result.count > 0;
  }

  /** Atomically marks FAILED only from a non-terminal encoding state.
   *  `durationSec` replaces the stored length (null clears it); omit to keep. */
  async markFailedFromEncoding(
    uploadId: string,
    reason: string,
    tx?: Db,
    durationSec?: number | null,
  ): Promise<boolean> {
    const result = await this.db(tx).upload.updateMany({
      where: {
        id: uploadId,
        status: { in: ENCODING_TRANSITION_STATUSES },
      },
      data: {
        status: UploadStatus.FAILED,
        failureReason: reason,
        ...(durationSec !== undefined ? { durationSec } : {}),
      },
    });
    return result.count > 0;
  }

  markAbandoned(uploadId: string, durationSec: number | null) {
    return this.prisma.upload.update({
      where: { id: uploadId },
      data: { status: UploadStatus.ABANDONED, durationSec },
    });
  }

  /** The browser is still sending this upload: refreshes `updatedAt`. */
  async touchUploading(uploadId: string, ownerUserId: string): Promise<void> {
    await this.prisma.upload.updateMany({
      where: { id: uploadId, ownerUserId, status: UploadStatus.UPLOADING },
      data: { updatedAt: new Date() },
    });
  }

  /** `activeSince` leaves out uploads quiet since then. */
  countOutstandingByOwner(ownerUserId: string, activeSince?: Date) {
    return this.prisma.upload.count({
      where: {
        ownerUserId,
        status: { in: [UploadStatus.CREATED, UploadStatus.UPLOADING] },
        ...(activeSince ? { updatedAt: { gte: activeSince } } : {}),
      },
    });
  }

  create(data: Prisma.UploadUncheckedCreateInput, tx?: Db) {
    return this.db(tx).upload.create({ data });
  }

  attachToLesson(
    cloudflareUid: string,
    lessonId: string,
    courseId: string,
    orgId: string | null,
    tx?: Db,
  ) {
    return this.db(tx).upload.update({
      where: { cloudflareUid },
      data: { lessonId, courseId, ...(orgId ? { orgId } : {}) },
    });
  }

  /** Bunny-reported size and length (null leaves the stored value). */
  recordVideoFacts(uploadId: string, storageBytes: number | null, durationSec: number | null, tx?: Db) {
    if (storageBytes === null && durationSec === null) return Promise.resolve();
    return this.db(tx).upload.update({
      where: { id: uploadId },
      data: {
        ...(storageBytes !== null ? { storageBytes: BigInt(storageBytes) } : {}),
        ...(durationSec !== null ? { durationSec } : {}),
      },
    }).then(() => undefined);
  }

  detachFromLesson(cloudflareUid: string, tx?: Db, expectedLessonId?: string) {
    if (expectedLessonId) {
      return this.db(tx).upload.updateMany({
        where: { cloudflareUid, lessonId: expectedLessonId },
        data: { lessonId: null },
      });
    }
    return this.db(tx).upload.update({
      where: { cloudflareUid },
      data: { lessonId: null },
    });
  }
  findLessonCfVideoUid(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { cfVideoUid: true },
    });
  }

  /** Sets lesson duration from the video provider only when still unset (durationSec = 0). */
  async backfillLessonDurationIfMissing(
    lessonId: string,
    durationSec: number,
    tx?: Db,
  ): Promise<boolean> {
    if (durationSec <= 0) return false;
    const result = await this.db(tx).lesson.updateMany({
      where: { id: lessonId, durationSec: 0 },
      data: { durationSec },
    });
    return result.count > 0;
  }
}
