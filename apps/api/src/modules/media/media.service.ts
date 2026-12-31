import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { UploadStatus, type Upload } from "@prisma/client";
import type {
  CreateTusUploadInput,
  LessonType,
  LessonVideoState,
  LessonVideoStatusDto,
  PlaybackDto,
  OrgUploadAllowanceDto,
  TusUploadDto,
  UploadCompleteDto,
  UploadStatusDto,
} from "@grslearning/shared";
import { MAX_VIDEO_BYTES, ORG_SUSPENDED_GROWTH_MESSAGE, isOrgAccessLocked, orgUploadRefusal } from "@grslearning/shared";
import { lockOrg, monthStart } from "../billing/org-plan";
import { PrismaService } from "../../prisma/prisma.service";
import {
  GB,
  UPLOAD_RESERVATION_MS,
  courseOwnerOrgId,
  orgStorageBytes,
  orgStreamingBytes,
  orgUnfinishedUploads,
  orgUploadSecondsSince,
  overGbLimit,
} from "../billing/org-usage";
import type { RequestUser } from "../../common/decorators/decorators";
import type { Db } from "../../common/types";
import { EnrollmentService } from "../enrollment/enrollment.service";
import {
  BunnyApiError,
  BunnyStreamClient,
  isBunnyVideoId,
  isRelevantWebhookStatus,
  isSupportedVideoFilename,
  parseBunnyWebhook,
  resolveBunnyVideoState,
  verifyBunnyWebhookSignature,
  type BunnyVideoState,
} from "./bunny-stream";
import { MediaRepository } from "./media.repository";
import { UploadRepository } from "./upload.repository";
import { StreamCleanupService } from "./stream-cleanup.service";
import {
  assertAttachableUpload,
  assertDiscardableUpload,
  type AssertAttachableUploadInput,
} from "./upload-validation";
import type { Env } from "../../config/env";

/** How long a signed embed URL stays valid. Long enough to watch and re-scrub
 *  a full lesson; short enough that a leaked URL expires quickly. */
const TOKEN_TTL_SECONDS = 2 * 60 * 60;

/** Embed options: no autoplay (browsers block it with sound anyway — the
 *  learner's click lands on Bunny's own play button), and Bunny's position
 *  memory off because the app tracks the resume point itself. */
const EMBED_PARAMS = {
  autoplay: "false",
  preload: "true",
  rememberPosition: "false",
} as const;

/** Author preview links: just long enough to watch the clip. */
const PREVIEW_TTL_SECONDS = 30 * 60;
/** Background status sync: uploads checked per run, and how long an
 *  UPLOADING row must be quiet before the sync asks Bunny about it. */
const SYNC_BATCH = 50;
/** The browser and Bunny can disagree on a length by a few frames; without
 *  this a video that exactly fits could be refused after processing. */
const LENGTH_ROUNDING_SEC = 5;
const SYNC_UPLOADING_QUIET_MS = 2 * 60 * 1000;

/** Upload statuses whose encoding outcome is already settled. */
const SETTLED_STATUSES: UploadStatus[] = [
  UploadStatus.READY,
  UploadStatus.FAILED,
  UploadStatus.ABANDONED,
];

export interface StreamWebhookHeaders {
  signature?: string;
  version?: string;
  algorithm?: string;
}

/**
 * Whether a lesson with `cfVideoUid` may return signed playback URLs.
 * Lessons without an Upload row are grandfathered as ready (pre-migration).
 */
export function isVideoPlaybackReady(
  upload: { status: UploadStatus } | null,
): boolean {
  if (!upload) return true;
  return upload.status === UploadStatus.READY;
}

function notPlayable(lessonId: string, type: LessonType, videoState: LessonVideoState): PlaybackDto {
  return { lessonId, type, ready: false, videoState, iframeUrl: null, articleContent: null };
}

/** Why an attached video isn't playable: still on its way, or failed/gone. */
export function playbackStateOf(upload: { status: UploadStatus } | null): LessonVideoState {
  if (!upload || upload.status === UploadStatus.READY) return "ready";
  if (
    upload.status === UploadStatus.CREATED ||
    upload.status === UploadStatus.UPLOADING ||
    upload.status === UploadStatus.PROCESSING
  ) {
    return "processing";
  }
  return "failed"; // FAILED, or ABANDONED
}

/**
 * Video uploads and playback on Bunny Stream.
 *
 * Storage note: the provider video id lives in the historical columns
 * `Lesson.cfVideoUid` and `Upload.cloudflareUid` (they now hold Bunny GUIDs).
 */
@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly repo: MediaRepository,
    private readonly uploads: UploadRepository,
    private readonly enrollment: EnrollmentService,
    private readonly streamCleanup: StreamCleanupService,
    private readonly bunny: BunnyStreamClient,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * Reserves an upload: DB row first, then one Bunny "create video" call, then
   * a locally presigned tus target. The browser sends bytes straight to Bunny.
   */
  async createTusUpload(
    user: RequestUser,
    input: CreateTusUploadInput,
  ): Promise<TusUploadDto> {
    if (!isSupportedVideoFilename(input.filename)) {
      throw new BadRequestException(
        "Unsupported video format — use MP4, MOV, WebM, MKV, or M4V",
      );
    }
    if (input.bytes > MAX_VIDEO_BYTES) {
      throw new BadRequestException("Video exceeds the 30 GB maximum size");
    }
    if (!this.bunny.isConfigured()) {
      throw new ServiceUnavailableException("Video uploads are not configured");
    }

    if (input.courseId) {
      await this.assertCourseAccess(input.courseId, user);
    }

    const maxOutstanding = this.config.get("STREAM_MAX_OUTSTANDING_UPLOADS", {
      infer: true,
    });
    // An organization's interrupted uploads stop counting after an hour, so
    // they can't lock the owner out of uploading.
    const outstanding = await this.uploads.countOutstandingByOwner(
      user.id,
      user.role === "ORG_ADMIN" ? new Date(Date.now() - UPLOAD_RESERVATION_MS) : undefined,
    );
    if (outstanding >= maxOutstanding) {
      throw new HttpException(
        "Too many in-progress uploads — finish or discard one before starting another",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const reservationHours = this.config.get("STREAM_UPLOAD_RESERVATION_HOURS", {
      infer: true,
    });
    const expiresAt = new Date(Date.now() + reservationHours * 3_600_000);

    // Org videos count against the org's plan (storage, monthly uploads).
    // Checked and reserved under the org row lock so parallel requests can't
    // all pass against the same allowance.
    const upload = await this.prisma.$transaction(async (tx) => {
      const orgId =
        user.role === "ORG_ADMIN"
          ? await this.assertOrgUploadAllowed(user, input, tx)
          : input.courseId
            ? await courseOwnerOrgId(tx, input.courseId)
            : null;
      return this.uploads.create({
        ownerUserId: user.id,
        orgId,
        courseId: input.courseId ?? null,
        filename: input.filename,
        bytes: BigInt(input.bytes),
        status: UploadStatus.CREATED,
        expiresAt,
        // Holds the org's minutes until Bunny reports the real length.
        ...(user.role === "ORG_ADMIN" && input.durationSec ? { durationSec: input.durationSec } : {}),
      }, tx);
    });

    let videoId: string | null = null;
    try {
      const video = await this.bunny.createVideo(input.filename);
      videoId = video.guid;
      const tus = this.bunny.signTusUpload(
        videoId,
        Math.floor(expiresAt.getTime() / 1000),
      );

      const updated = await this.uploads.updateAfterCfInit(upload.id, {
        cloudflareUid: videoId,
        tusUploadUrl: null,
        expiresAt,
      });

      return {
        uploadId: updated.id,
        uid: videoId,
        expiresAt: updated.expiresAt.toISOString(),
        tus,
      };
    } catch (err) {
      if (videoId) {
        await this.bunny.deleteVideo(videoId).catch(() => undefined);
      }
      const reason =
        err instanceof BunnyApiError ? err.providerMessage : (err as Error).message;
      await this.uploads.markFailed(upload.id, reason).catch(() => undefined);
      if (err instanceof BunnyApiError || isAbortError(err)) {
        this.logger.warn(`Bunny create video failed for upload ${upload.id}: ${reason}`);
        throw new ServiceUnavailableException(
          "The video service is unavailable — please try again",
        );
      }
      throw err;
    }
  }

  /**
   * Owner reports tus completion. Bunny's own status is the proof the bytes
   * arrived (status ≥ Uploaded), so a client can't skip ahead by lying.
   */
  async completeUpload(
    user: RequestUser,
    uploadId: string,
  ): Promise<UploadCompleteDto> {
    const upload = await this.requireOwnedUpload(uploadId, user.id);

    if (upload.status === UploadStatus.PROCESSING || upload.status === UploadStatus.READY) {
      return this.toUploadCompleteDto(upload);
    }
    if (upload.status !== UploadStatus.UPLOADING) {
      throw new BadRequestException(
        `Upload cannot be completed (status: ${upload.status})`,
      );
    }
    if (!upload.cloudflareUid) {
      throw new BadRequestException("Upload has no video id");
    }

    const video = await this.bunny.getVideo(upload.cloudflareUid).catch((err) => {
      this.logger.warn(
        `Bunny get video failed for upload ${upload.id}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        "The video service is unavailable — retry shortly",
      );
    });
    if (!video) {
      const failed = await this.uploads.markFailed(
        upload.id,
        "The video no longer exists on the video service",
      );
      throw new BadRequestException(failed.failureReason);
    }

    const state = resolveBunnyVideoState(video);
    if (state.kind === "awaiting-upload") {
      // tus reported success but Bunny hasn't registered the file yet — the
      // client retries this call with a short backoff.
      throw new ConflictException("The upload is still being received — retry shortly");
    }

    await this.applyVideoState(upload, state);
    const updated = await this.requireOwnedUpload(uploadId, user.id);
    if (updated.status === UploadStatus.FAILED) {
      throw new BadRequestException(updated.failureReason ?? "Video encoding failed");
    }
    return this.toUploadCompleteDto(updated);
  }

  /**
   * Upload status for the course builder: the uploader, the course's
   * instructor (once the video is attached to a lesson) and admins. While
   * processing it asks Bunny directly, so the builder never depends on the
   * webhook alone, and reports Bunny's encode progress.
   */
  async getUploadStatus(
    user: RequestUser,
    uploadId: string,
  ): Promise<UploadStatusDto> {
    let upload = await this.requireViewableUpload(uploadId, user);
    let encodeProgress: number | null = null;
    if (upload.status === UploadStatus.PROCESSING || upload.status === UploadStatus.UPLOADING) {
      ({ upload, encodeProgress } = await this.refreshEncodingStatus(upload));
    }
    return {
      ...this.toUploadStatusDto(upload),
      encodeProgress: upload.status === UploadStatus.PROCESSING ? encodeProgress : null,
      previewUrl: (await this.streamingExhausted(upload.orgId, user.role)) ? null : this.previewUrl(upload),
    };
  }

  /** Processing state of lesson videos, keyed by video id (course builder). */
  async lessonVideoStatuses(cloudflareUids: string[]): Promise<Map<string, LessonVideoStatusDto>> {
    const rows = await this.uploads.findStatusesByCloudflareUids([...new Set(cloudflareUids)]);
    const byUid = new Map(rows.map((row) => [row.cloudflareUid, row]));
    return new Map(
      cloudflareUids.map((uid) => {
        const row = byUid.get(uid);
        // No Upload row: attached before upload tracking — playable as is.
        return [uid, row
          ? { uploadId: row.id, status: row.status, failureReason: row.failureReason }
          : { uploadId: null, status: null, failureReason: null }];
      }),
    );
  }

  /**
   * Scheduled safety net for the webhook: asks Bunny about every upload still
   * waiting for its encoding outcome and records it. Without it a video stays
   * "processing" forever when the webhook isn't delivered and the author has
   * closed the builder. Safe to run on several instances: every write is a
   * conditional transition.
   */
  async syncPendingUploads(): Promise<{ checked: number; ready: number; failed: number }> {
    const result = { checked: 0, ready: 0, failed: 0 };
    if (!this.bunny.isConfigured()) return result;
    const pending = await this.uploads.findPendingEncoding(
      new Date(Date.now() - SYNC_UPLOADING_QUIET_MS),
      SYNC_BATCH,
    );
    for (const upload of pending) {
      const { upload: after } = await this.refreshEncodingStatus(upload);
      result.checked += 1;
      if (after.status === UploadStatus.READY) result.ready += 1;
      if (after.status === UploadStatus.FAILED) result.failed += 1;
    }
    if (result.ready || result.failed) {
      this.logger.log(`Video status sync: ${JSON.stringify(result)}`);
    }
    return result;
  }

  /** This month's upload minutes and unfinished uploads, for the owner. */
  async orgUploadAllowance(user: RequestUser): Promise<OrgUploadAllowanceDto> {
    const member = await this.prisma.orgMember.findFirst({
      where: { userId: user.id, role: "ADMIN", removedAt: null, org: { courseUploadEnabled: true } },
      select: { org: { select: { id: true, uploadMinutesMonthly: true } } },
    });
    if (!member) throw new ForbiddenException("Your organization's plan doesn't include course videos");
    return this.uploadAllowance(this.prisma, member.org, user.id);
  }

  /** The browser reports it's still sending, which keeps its reservation. */
  async heartbeat(user: RequestUser, uploadId: string): Promise<void> {
    await this.uploads.touchUploading(uploadId, user.id);
  }

  /** Permanently abandons an in-progress upload and queues the video delete. */
  async discardUpload(user: RequestUser, uploadId: string): Promise<void> {
    const upload = await this.requireOwnedUpload(uploadId, user.id);
    if (upload.status === UploadStatus.ABANDONED) return;

    assertDiscardableUpload(upload);

    // Bunny may already have encoded it (and billed for it): keep its real
    // length so it still counts toward the org's monthly upload minutes. If
    // the bytes never arrived, drop the declared length to free the minutes.
    let durationSec = upload.durationSec;
    const settled = SETTLED_STATUSES.includes(upload.status);
    if (upload.orgId && (!settled || durationSec === null)) {
      const video = upload.cloudflareUid
        ? await this.bunny.getVideo(upload.cloudflareUid).catch(() => null)
        : null;
      const arrived =
        settled ||
        upload.status === UploadStatus.PROCESSING ||
        (!!video && resolveBunnyVideoState(video).kind !== "awaiting-upload");
      if (!arrived) durationSec = null;
      else if (video && video.length > 0) durationSec = Math.round(video.length);
    }
    await this.uploads.markAbandoned(upload.id, durationSec);
    if (upload.cloudflareUid) {
      await this.streamCleanup.enqueueCloudflareDelete(upload.cloudflareUid);
    }
  }

  /** Queues a video delete when a UID is no longer referenced by any lesson. */
  async onCloudflareUidReleased(cloudflareUid: string): Promise<void> {
    await this.streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced(
      cloudflareUid,
    );
  }

  /**
   * Ensures a video UID may be persisted on a lesson. Centralizes ownership,
   * status, and exclusivity rules for authoring create/update paths.
   */
  async assertAttachableUpload(input: AssertAttachableUploadInput): Promise<void> {
    const upload = await this.uploads.findByCloudflareUid(input.uid);
    assertAttachableUpload(upload, input);
  }

  /** Links an upload record to the lesson row after a successful attach. */
  async attachUploadToLesson(
    cloudflareUid: string,
    lessonId: string,
    courseId: string,
    tx?: Db,
  ): Promise<void> {
    await this.uploads.attachToLesson(cloudflareUid, lessonId, courseId, await courseOwnerOrgId(tx ?? this.prisma, courseId), tx);
    const upload = await this.uploads.findByCloudflareUid(cloudflareUid);
    if (upload?.status === UploadStatus.READY) {
      await this.syncLessonDurationForUpload(upload);
    }
  }

  /** Clears lesson association when a video is removed from a lesson. */
  async detachUploadFromLesson(cloudflareUid: string, tx?: Db, expectedLessonId?: string): Promise<void> {
    await this.uploads.detachFromLesson(cloudflareUid, tx, expectedLessonId);
  }

  /**
   * Verifies a Bunny Stream webhook and settles the matching upload.
   *
   * The payload is only a nudge: the outcome is re-read from Bunny's API, so a
   * replayed or out-of-order event can never set a wrong state. Irrelevant or
   * already-settled events are acknowledged without any outbound call.
   * Throwing a 5xx on a transient Bunny API error makes Bunny retry later.
   */
  async handleStreamWebhook(
    rawBody: Buffer,
    headers: StreamWebhookHeaders,
  ): Promise<void> {
    const secret = this.config.get("BUNNY_STREAM_WEBHOOK_SECRET", { infer: true });
    if (!secret) {
      throw new ServiceUnavailableException("Stream webhooks are not configured");
    }
    if (!rawBody || !verifyBunnyWebhookSignature(rawBody, headers, secret)) {
      throw new BadRequestException("Invalid stream webhook signature");
    }

    let event;
    try {
      event = parseBunnyWebhook(JSON.parse(rawBody.toString("utf8")) as unknown);
    } catch {
      throw new BadRequestException("Invalid stream webhook payload");
    }

    const libraryId = this.config.get("BUNNY_STREAM_LIBRARY_ID", { infer: true });
    if (libraryId && event.libraryId !== libraryId) {
      this.logger.warn(`Stream webhook ignored — foreign library ${event.libraryId}`);
      return;
    }
    if (!isRelevantWebhookStatus(event.status)) return;

    const upload = await this.uploads.findByCloudflareUid(event.videoId);
    if (!upload) {
      this.logger.debug(`Stream webhook ignored — no Upload row for ${event.videoId}`);
      return;
    }
    if (SETTLED_STATUSES.includes(upload.status)) return;

    const video = await this.bunny.getVideo(event.videoId).catch((err) => {
      this.logger.warn(
        `Stream webhook: Bunny lookup failed for ${event.videoId}: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException("Video service unavailable");
    });
    if (!video) return;

    await this.applyVideoState(upload, resolveBunnyVideoState(video));
  }

  /** Returns signed playback for an enrolled (or preview) lesson. `userId` is
   *  undefined for logged-out visitors previewing free lessons. */
  async getPlayback(
    userId: string | undefined,
    lessonId: string,
    userRole?: string,
  ): Promise<PlaybackDto> {
    const lesson = await this.repo.findLessonForPlayback(lessonId);
    if (!lesson) throw new NotFoundException("Lesson not found");

    if (userId && userRole === "ORG_ADMIN") {
      await this.enrollment.assertOrgAdminAssignedCourseAccess(
        userId,
        lesson.section.courseId,
      );
    }
    const partnerPreview = userId != null && userRole === "DELIVERY_PARTNER" &&
      await this.enrollment.canPreviewPartnerCourse(userId, lesson.section.courseId);

    if (!lesson.preview) {
      const enrolled =
        !!userId &&
        (await this.enrollment.isEnrolled(userId, lesson.section.courseId));
      const orgAdminAccess = userId != null && userRole === "ORG_ADMIN";
      if (!enrolled && !orgAdminAccess && !partnerPreview) throw new ForbiddenException("Enroll to access this lesson");
    }

    // Preview lessons remain public for visitors, but an enrolled learner is
    // still bound to the course sequence. This prevents a direct playback
    // request from bypassing the curriculum sidebar lock.
    // Org admins are authorized through the organization assignment and may
    // inspect any lesson in the course; learner curriculum sequencing does
    // not apply to this read-only path.
    if (
      userId &&
      userRole !== "ORG_ADMIN" &&
      !partnerPreview &&
      (await this.enrollment.isEnrolled(userId, lesson.section.courseId))
    ) {
      await this.enrollment.assertLessonAccessible(userId, lessonId);
    }

    if (lesson.type === "ARTICLE") {
      return {
        lessonId,
        type: lesson.type,
        ready: true,
        iframeUrl: null,
        articleContent: lesson.articleContent,
      };
    }

    if (lesson.type !== "VIDEO" || !lesson.cfVideoUid || !isBunnyVideoId(lesson.cfVideoUid)) {
      return notPlayable(lessonId, lesson.type, lesson.type === "VIDEO" ? "missing" : "ready");
    }

    const upload = await this.uploads.findByCloudflareUid(lesson.cfVideoUid);
    if (!isVideoPlaybackReady(upload)) {
      const state = playbackStateOf(upload);
      // Only the people who can fix it see why it failed.
      const canManage =
        state === "failed" &&
        !!userId &&
        (userRole === "ADMIN" ||
          (await this.repo.findCourseInstructor(lesson.section.courseId))?.instructorId === userId);
      return {
        ...notPlayable(lessonId, lesson.type, state),
        failureReason: canManage ? upload?.failureReason ?? null : null,
      };
    }

    if (await this.streamingExhausted(upload?.orgId ?? null, userRole))
      throw new ForbiddenException(
        "This organization's video streaming allowance for the month is used up. Videos play again next month or as soon as the organization upgrades its plan.",
      );

    // Pure CPU: a SHA-256 over a few bytes, no network round-trip per play.
    const expires = Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS;
    return {
      lessonId,
      type: lesson.type,
      ready: true,
      videoState: "ready",
      iframeUrl: this.bunny.signEmbedUrl(lesson.cfVideoUid, expires, EMBED_PARAMS),
      articleContent: null,
    };
  }

  /** An org owner (not a team user) may upload only for their org's own
   *  courses, while the plan allows course authoring, within the plan's video
   *  storage and monthly upload minutes (unfinished uploads hold theirs).
   *  Returns the org id the video counts against. */
  private async assertOrgUploadAllowed(
    user: RequestUser,
    { courseId, bytes, durationSec }: CreateTusUploadInput,
    db: Db,
  ): Promise<string> {
    if (!courseId) throw new BadRequestException("Choose the course this video is for");
    const member = await db.orgMember.findFirst({
      where: { userId: user.id, role: "ADMIN", removedAt: null, org: { courseUploadEnabled: true } },
      select: { org: { select: { id: true, status: true, accessLocksAt: true, storageGbLimit: true, uploadMinutesMonthly: true } } },
    });
    if (!member) throw new ForbiddenException("Your organization's plan doesn't include course videos");
    const { org } = member;
    if (isOrgAccessLocked(org)) throw new ForbiddenException("This organization's access is currently suspended");
    // Suspended (grace period): no new video uploads until reactivated.
    if (org.status === "SUSPENDED") throw new ForbiddenException(ORG_SUSPENDED_GROWTH_MESSAGE);
    if ((await courseOwnerOrgId(db, courseId)) !== org.id) throw new ForbiddenException("Not your organization's course");
    await lockOrg(db, org.id);

    if (org.storageGbLimit !== null) {
      const used = await orgStorageBytes(db, org.id);
      if (used + bytes > org.storageGbLimit * GB)
        throw new BadRequestException(
          `Not enough video storage: ${(used / GB).toFixed(1)} of ${org.storageGbLimit} GB used. Remove unused videos or upgrade your plan.`,
        );
    }
    const refusal = orgUploadRefusal(await this.uploadAllowance(db, org, user.id), durationSec ?? null);
    if (refusal) throw new BadRequestException(refusal);
    return org.id;
  }

  private async uploadAllowance(
    db: Db,
    org: { id: string; uploadMinutesMonthly: number | null },
    userId: string,
  ): Promise<OrgUploadAllowanceDto> {
    const maxVideoSec = this.config.get("STREAM_MAX_DURATION_SECONDS", { infer: true });
    const usedSec = await orgUploadSecondsSince(db, org.id, monthStart());
    const unfinished = await orgUnfinishedUploads(db, org.id, userId, maxVideoSec);
    return { limitMinutes: org.uploadMinutesMonthly, usedSec, maxVideoSec, unfinished };
  }

  /** The TUS signature doesn't bind the file size, so the size declared at
   *  upload (which the storage pre-check used) can be a lie. Reject a video
   *  whose real stored size is far above what was declared (encoded ladders
   *  can legitimately exceed the source, hence the generous margin) when it
   *  leaves its org over its storage limit. */
  private async exceedsDeclaredStorage(
    upload: { id: string },
    storageBytes: number | null,
  ): Promise<boolean> {
    if (storageBytes === null) return false;
    const row = await this.prisma.upload.findUnique({ where: { id: upload.id }, select: { bytes: true, orgId: true } });
    if (!row?.orgId || storageBytes <= Number(row.bytes) * 3 + 100 * 1024 ** 2) return false;
    const org = await this.prisma.organization.findUnique({ where: { id: row.orgId }, select: { storageGbLimit: true } });
    if (!org || org.storageGbLimit === null) return false;
    return (await orgStorageBytes(this.prisma, row.orgId)) > org.storageGbLimit * GB;
  }

  /** For an organization's video that just finished processing: if its
   *  real length takes the month over the plan's upload minutes, mark it
   *  failed and remove it from Bunny. Its real length is still recorded:
   *  Bunny has already charged for encoding it, so it counts. Runs under the org
   *  row lock and records the length of an accepted video in the same
   *  transaction, so two videos finishing together can't both squeeze in. */
  private async rejectIfOverUploadMinutes(
    upload: Pick<Upload, "id" | "cloudflareUid">,
    state: { durationSec: number | null },
  ): Promise<boolean> {
    if (state.durationSec === null) return false;
    const durationSec = state.durationSec;
    const row = await this.prisma.upload.findUnique({
      where: { id: upload.id },
      select: { orgId: true, createdAt: true },
    });
    if (!row?.orgId) return false;
    const orgId = row.orgId;
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { uploadMinutesMonthly: true } });
    const limit = org?.uploadMinutesMonthly;
    if (limit === null || limit === undefined) return false;

    const rejected = await this.prisma.$transaction(async (tx) => {
      await lockOrg(tx, orgId);
      // Same count as orgUploadMinutesThisMonth, for the month the upload
      // started in, without this video.
      const usedSec = await orgUploadSecondsSince(tx, orgId, monthStart(row.createdAt), upload.id);
      if (usedSec + durationSec <= limit * 60 + LENGTH_ROUNDING_SEC) {
        await this.uploads.recordVideoFacts(upload.id, null, durationSec, tx);
        return false;
      }
      return this.uploads.markFailedFromEncoding(
        upload.id,
        `This video (${Math.ceil(durationSec / 60)} min) would take your organization over its plan's ${limit} video upload minutes this month. It was processed, so its minutes still count. Upload a shorter video, wait for next month, or upgrade your plan.`,
        tx,
        durationSec,
      );
    });
    if (rejected) {
      this.logger.warn(`Upload ${upload.id} refused: over the org's monthly upload minutes`);
      if (upload.cloudflareUid)
        await this.streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced(upload.cloudflareUid);
    }
    return rejected;
  }

  /** True when the video belongs to an org that has used its monthly
   *  streaming allowance. Platform admins can always play. */
  private async streamingExhausted(orgId: string | null, role?: string): Promise<boolean> {
    if (!orgId || role === "ADMIN") return false;
    const org = await this.prisma.organization.findUnique({
      where: { id: orgId },
      select: { streamingGbMonthly: true, streamingBytesMonth: true, streamingMonth: true },
    });
    return !!org && overGbLimit(orgStreamingBytes(org), org.streamingGbMonthly);
  }

  private async assertCourseAccess(courseId: string, user: RequestUser) {
    const course = await this.repo.findCourseInstructor(courseId);
    if (!course) throw new NotFoundException("Course not found");
    if (user.role !== "ADMIN" && course.instructorId !== user.id) {
      throw new ForbiddenException("Not your course");
    }
  }

  /** The uploader, an admin, or the instructor of the course the video is
   *  attached to. Anyone else gets a 404, as if it didn't exist. */
  private async requireViewableUpload(uploadId: string, user: RequestUser) {
    const upload = await this.uploads.findById(uploadId);
    if (!upload) throw new NotFoundException("Upload not found");
    if (upload.ownerUserId === user.id || user.role === "ADMIN") return upload;
    if (upload.lessonId) {
      const lesson = await this.repo.findLessonCourse(upload.lessonId);
      if (lesson?.section.course.instructorId === user.id) return upload;
    }
    throw new NotFoundException("Upload not found");
  }

  /** Signed embed for the author's preview; null unless READY and signable. */
  private previewUrl(upload: Pick<Upload, "status" | "cloudflareUid">): string | null {
    if (upload.status !== UploadStatus.READY || !upload.cloudflareUid || !isBunnyVideoId(upload.cloudflareUid)) {
      return null;
    }
    try {
      const expires = Math.floor(Date.now() / 1000) + PREVIEW_TTL_SECONDS;
      return this.bunny.signEmbedUrl(upload.cloudflareUid, expires, EMBED_PARAMS);
    } catch {
      return null; // playback signing not configured
    }
  }

  private async requireOwnedUpload(uploadId: string, ownerUserId: string) {
    const upload = await this.uploads.findByIdAndOwner(uploadId, ownerUserId);
    if (!upload) throw new NotFoundException("Upload not found");
    return upload;
  }

  private toUploadStatusDto(upload: {
    id: string;
    cloudflareUid: string | null;
    status: UploadStatus;
    failureReason: string | null;
    readyAt: Date | null;
  }): Omit<UploadStatusDto, "encodeProgress" | "previewUrl"> {
    return {
      uploadId: upload.id,
      uid: upload.cloudflareUid,
      status: upload.status,
      failureReason: upload.failureReason,
      readyAt: upload.readyAt?.toISOString() ?? null,
    };
  }

  private toUploadCompleteDto(upload: {
    id: string;
    cloudflareUid: string | null;
    status: UploadStatus;
  }): UploadCompleteDto {
    if (!upload.cloudflareUid) {
      throw new ServiceUnavailableException("Upload is missing a video id");
    }
    return {
      uploadId: upload.id,
      uid: upload.cloudflareUid,
      status: upload.status,
    };
  }

  /**
   * Webhook fallback (author's poll and the scheduled sync): asks Bunny for
   * the video's state, records any change, and reports encode progress.
   */
  private async refreshEncodingStatus(
    upload: Upload,
  ): Promise<{ upload: Upload; encodeProgress: number | null }> {
    if (!upload.cloudflareUid) return { upload, encodeProgress: null };

    let video;
    try {
      video = await this.bunny.getVideo(upload.cloudflareUid);
    } catch {
      // Transient: the next poll, sync or the webhook settles it.
      return { upload, encodeProgress: null };
    }
    if (!video) return { upload, encodeProgress: null };

    const encodeProgress = Number.isFinite(video.encodeProgress)
      ? Math.max(0, Math.min(100, Math.round(video.encodeProgress)))
      : null;
    const state = resolveBunnyVideoState(video);
    if (state.kind === "awaiting-upload") return { upload, encodeProgress: null };
    if (state.kind === "processing" && upload.status !== UploadStatus.UPLOADING) {
      return { upload, encodeProgress };
    }

    await this.applyVideoState(upload, state);
    return {
      upload: (await this.uploads.findById(upload.id)) ?? upload,
      encodeProgress,
    };
  }

  /**
   * The single place an upload's encoding outcome is written. Every transition
   * is a conditional update, so the webhook, the author's poll, and the
   * completion call can race safely: whichever lands first wins and the others
   * no-op.
   */
  private async applyVideoState(
    upload: Pick<Upload, "id" | "status" | "lessonId" | "cloudflareUid">,
    state: BunnyVideoState,
  ): Promise<void> {
    switch (state.kind) {
      case "awaiting-upload":
        return;

      case "processing":
        if (upload.status === UploadStatus.UPLOADING) {
          await this.uploads.markProcessingFromUploading(upload.id);
        }
        return;

      case "failed": {
        const marked = await this.uploads.markFailedFromEncoding(upload.id, state.reason, undefined, null);
        if (marked) {
          this.logger.warn(`Upload ${upload.id} FAILED on Bunny: ${state.reason}`);
        }
        return;
      }

      case "ready": {
        const maxDuration = this.config.get("STREAM_MAX_DURATION_SECONDS", {
          infer: true,
        });
        // An org video longer than the month's remaining upload minutes is
        // refused now that its real length is known (it couldn't be at the
        // start), so a plan never gets more upload minutes than it offers.
        if (await this.rejectIfOverUploadMinutes(upload, state)) return;
        // Bunny's own size/length — server truth for the org's plan limits.
        await this.uploads.recordVideoFacts(upload.id, state.storageBytes, state.durationSec);
        if (state.durationSec !== null && state.durationSec > maxDuration) {
          const marked = await this.uploads.markFailedFromEncoding(
            upload.id,
            `Video is longer than the ${Math.round(maxDuration / 60)}-minute limit`,
          );
          if (marked && upload.cloudflareUid) {
            await this.streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced(
              upload.cloudflareUid,
            );
          }
          return;
        }
        if (await this.exceedsDeclaredStorage(upload, state.storageBytes)) {
          const failed = await this.uploads.markFailedFromEncoding(
            upload.id,
            "This video is much larger than the size declared at upload and doesn't fit the organization's video storage",
          );
          if (failed && upload.cloudflareUid)
            await this.streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced(upload.cloudflareUid);
          return;
        }
        const marked = await this.uploads.markReadyFromEncoding(upload.id);
        if (marked) {
          this.logger.log(`Upload ${upload.id} READY on Bunny`);
          await this.syncLessonDurationForUpload(upload, state.durationSec);
        }
        return;
      }
    }
  }

  /**
   * Fills `Lesson.durationSec` from Bunny when the lesson still has 0.
   * Does not overwrite author-set or client-provided durations.
   */
  private async syncLessonDurationForUpload(
    upload: Pick<Upload, "lessonId" | "cloudflareUid">,
    knownDurationSec: number | null = null,
  ): Promise<void> {
    if (!upload.lessonId || !upload.cloudflareUid) return;

    let durationSec = knownDurationSec;
    if (durationSec === null) {
      const video = await this.bunny.getVideo(upload.cloudflareUid).catch(() => null);
      const state = video ? resolveBunnyVideoState(video) : null;
      durationSec = state?.kind === "ready" ? state.durationSec : null;
    }
    if (durationSec === null || durationSec <= 0) return;

    const updated = await this.uploads.backfillLessonDurationIfMissing(
      upload.lessonId,
      durationSec,
    );
    if (updated) {
      this.logger.log(
        `Lesson ${upload.lessonId} durationSec set to ${durationSec}s from Bunny (${upload.cloudflareUid})`,
      );
    }
  }
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}
