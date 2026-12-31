import { createHmac } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { LessonType, UploadStatus, type Upload } from "@prisma/client";
import type { ConfigService } from "@nestjs/config";
import { MediaService } from "../media.service";
import { BunnyStreamClient, type BunnyVideo } from "../bunny-stream";
import type { MediaRepository } from "../media.repository";
import type { UploadRepository } from "../upload.repository";
import type { StreamCleanupService } from "../stream-cleanup.service";
import type { EnrollmentService } from "../../enrollment/enrollment.service";
import type { Env } from "../../../config/env";

const webhookSecret = "read-only-key";

function signWebhook(payload: object) {
  const raw = Buffer.from(JSON.stringify(payload), "utf8");
  const signature = createHmac("sha256", webhookSecret).update(raw).digest("hex");
  return { raw, headers: { signature, version: "v1", algorithm: "hmac-sha256" } };
}

function bunnyVideo(overrides: Partial<BunnyVideo> = {}): BunnyVideo {
  return {
    guid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d",
    title: "lesson.mp4",
    status: 4,
    length: 599.4,
    encodeProgress: 100,
    availableResolutions: "360p,720p",
    transcodingMessages: [],
    ...overrides,
  };
}

function makeUpload(overrides: Partial<Upload> = {}): Upload {
  return {
    id: "upload_1",
    ownerUserId: "user_1",
    courseId: null,
    lessonId: null,
    cloudflareUid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d",
    tusUploadUrl: null,
    filename: "lesson.mp4",
    bytes: 1024n,
    fileFingerprint: null,
    status: UploadStatus.PROCESSING,
    failureReason: null,
    expiresAt: new Date("2026-09-01T00:00:00.000Z"),
    completedAt: null,
    readyAt: null,
    createdAt: new Date("2026-08-27T00:00:00.000Z"),
    updatedAt: new Date("2026-08-27T00:00:00.000Z"),
    ...overrides,
  };
}

const user = { id: "user_1", role: "INSTRUCTOR" } as Parameters<MediaService["completeUpload"]>[0];

function makeService(overrides: {
  config?: Partial<Record<keyof Env, unknown>>;
  repo?: Partial<MediaRepository>;
  uploads?: Partial<UploadRepository>;
  enrollment?: Partial<EnrollmentService>;
  streamCleanup?: Partial<StreamCleanupService>;
  video?: BunnyVideo | null | Error;
  prisma?: unknown;
}) {
  const values: Partial<Record<keyof Env, unknown>> = {
    BUNNY_STREAM_LIBRARY_ID: "123",
    BUNNY_STREAM_API_KEY: "api-key",
    BUNNY_STREAM_TOKEN_KEY: "token-key",
    BUNNY_STREAM_WEBHOOK_SECRET: webhookSecret,
    STREAM_MAX_DURATION_SECONDS: 7200,
    STREAM_MAX_OUTSTANDING_UPLOADS: 3,
    STREAM_UPLOAD_RESERVATION_HOURS: 24,
    ...overrides.config,
  };
  const config = {
    get: vi.fn((key: keyof Env) => values[key]),
  } as unknown as ConfigService<Env, true>;

  const bunny = new BunnyStreamClient(config);
  const getVideo = vi.spyOn(bunny, "getVideo").mockImplementation(async () => {
    const v = overrides.video === undefined ? bunnyVideo() : overrides.video;
    if (v instanceof Error) throw v;
    return v;
  });
  vi.spyOn(bunny, "createVideo").mockResolvedValue(bunnyVideo({ status: 0, length: 0 }));
  vi.spyOn(bunny, "deleteVideo").mockResolvedValue(undefined);

  const repo = {
    findLessonForPlayback: vi.fn(),
    findCourseInstructor: vi.fn(),
    ...overrides.repo,
  } as unknown as MediaRepository;

  const uploads = {
    findByCloudflareUid: vi.fn(),
    findByIdAndOwner: vi.fn(),
    markReadyFromEncoding: vi.fn().mockResolvedValue(true),
    recordVideoFacts: vi.fn().mockResolvedValue(undefined),
    markFailedFromEncoding: vi.fn().mockResolvedValue(true),
    markProcessingFromUploading: vi.fn().mockResolvedValue(true),
    markFailed: vi.fn(async (id: string, reason: string) =>
      makeUpload({ id, status: UploadStatus.FAILED, failureReason: reason }),
    ),
    backfillLessonDurationIfMissing: vi.fn().mockResolvedValue(false),
    countOutstandingByOwner: vi.fn().mockResolvedValue(0),
    create: vi.fn(async () => makeUpload({ status: UploadStatus.CREATED, cloudflareUid: null })),
    updateAfterCfInit: vi.fn(async () => makeUpload({ status: UploadStatus.UPLOADING })),
    ...overrides.uploads,
  } as unknown as UploadRepository;

  const streamCleanup = {
    enqueueCloudflareDelete: vi.fn().mockResolvedValue(undefined),
    maybeEnqueueCloudflareDeleteIfUnreferenced: vi.fn().mockResolvedValue(undefined),
    runMaintenanceSweep: vi.fn(),
    ...overrides.streamCleanup,
  } as unknown as StreamCleanupService;

  const enrollment = {
    isEnrolled: vi.fn().mockResolvedValue(false),
    assertLessonAccessible: vi.fn().mockResolvedValue(undefined),
    assertOrgAdminCourseNotSuspended: vi.fn().mockResolvedValue(undefined),
    assertOrgAdminAssignedCourseAccess: vi.fn().mockResolvedValue(undefined),
    canPreviewPartnerCourse: vi.fn().mockResolvedValue(true),
    ...overrides.enrollment,
  } as unknown as EnrollmentService;

  return {
    service: new MediaService(config, repo, uploads, enrollment, streamCleanup, bunny, (overrides.prisma ?? {
      $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn({ course: { findUnique: vi.fn().mockResolvedValue(null) } })),
      upload: { findUnique: vi.fn().mockResolvedValue(null) },
    }) as never),
    repo,
    uploads,
    enrollment,
    streamCleanup,
    bunny,
    getVideo,
  };
}

describe("MediaService.handleStreamWebhook", () => {
  const event = { VideoLibraryId: 123, VideoGuid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d", Status: 3 };

  it("rejects when the webhook secret is not configured", async () => {
    const { service } = makeService({
      config: { BUNNY_STREAM_WEBHOOK_SECRET: undefined },
    });
    await expect(
      service.handleStreamWebhook(Buffer.from("{}"), { signature: "x" }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it("rejects invalid signatures without touching the database", async () => {
    const { service, uploads } = makeService({});
    await expect(
      service.handleStreamWebhook(Buffer.from("{}"), { signature: "bad" }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
  });

  it("re-reads Bunny and marks the upload READY, backfilling duration", async () => {
    const { raw, headers } = signWebhook(event);
    const upload = makeUpload({ lessonId: "lesson_1" });
    const { service, uploads, getVideo } = makeService({
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(upload),
        backfillLessonDurationIfMissing: vi.fn().mockResolvedValue(true),
      },
    });

    await service.handleStreamWebhook(raw, headers);

    expect(getVideo).toHaveBeenCalledWith("0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d");
    expect(uploads.markReadyFromEncoding).toHaveBeenCalledWith("upload_1");
    expect(uploads.backfillLessonDurationIfMissing).toHaveBeenCalledWith("lesson_1", 599);
  });

  it("acknowledges irrelevant statuses without any lookup", async () => {
    const { raw, headers } = signWebhook({ ...event, Status: 9 });
    const { service, uploads, getVideo } = makeService({});
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
    expect(getVideo).not.toHaveBeenCalled();
  });

  it("ignores events from another library", async () => {
    const { raw, headers } = signWebhook({ ...event, VideoLibraryId: 999 });
    const { service, uploads } = makeService({});
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
  });

  it("acknowledges unknown videos and settled uploads without calling Bunny", async () => {
    const { raw, headers } = signWebhook(event);
    const unknown = makeService({
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(null) },
    });
    await unknown.service.handleStreamWebhook(raw, headers);
    expect(unknown.getVideo).not.toHaveBeenCalled();

    const settled = makeService({
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({ status: UploadStatus.READY })),
      },
    });
    await settled.service.handleStreamWebhook(raw, headers);
    expect(settled.getVideo).not.toHaveBeenCalled();
    expect(settled.uploads.markReadyFromEncoding).not.toHaveBeenCalled();
  });

  it("marks FAILED with Bunny's transcoding message", async () => {
    const { raw, headers } = signWebhook({ ...event, Status: 5 });
    const { service, uploads } = makeService({
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload()) },
      video: bunnyVideo({ status: 5, transcodingMessages: [{ message: "Corrupt file" }] }),
    });
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.markFailedFromEncoding).toHaveBeenCalledWith("upload_1", "Corrupt file", undefined, null);
  });

  it("fails over-length videos and queues their deletion", async () => {
    const { raw, headers } = signWebhook(event);
    const { service, uploads, streamCleanup } = makeService({
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload()) },
      video: bunnyVideo({ length: 9000 }),
    });
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.markReadyFromEncoding).not.toHaveBeenCalled();
    expect(uploads.markFailedFromEncoding).toHaveBeenCalledWith(
      "upload_1",
      expect.stringContaining("120-minute"),
    );
    expect(streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced).toHaveBeenCalledWith("0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d");
  });

  it("returns 503 on a transient Bunny error so Bunny retries the webhook", async () => {
    const { raw, headers } = signWebhook(event);
    const { service } = makeService({
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload()) },
      video: new Error("timeout"),
    });
    await expect(service.handleStreamWebhook(raw, headers)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});

describe("MediaService.createTusUpload", () => {
  it("creates the Bunny video and returns presigned tus headers without the API key", async () => {
    const { service, uploads } = makeService({});
    const dto = await service.createTusUpload(user, { filename: "lesson.mp4", bytes: 1024 });
    expect(dto.uid).toBe("0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d");
    expect(dto.tus.endpoint).toBe("https://video.bunnycdn.com/tusupload");
    expect(dto.tus.headers.VideoId).toBe("0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d");
    expect(JSON.stringify(dto)).not.toContain("api-key");
    expect(uploads.updateAfterCfInit).toHaveBeenCalledWith(
      "upload_1",
      expect.objectContaining({ cloudflareUid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d", tusUploadUrl: null }),
    );
  });

  it("marks the reservation failed and returns 503 when Bunny is down", async () => {
    const { service, bunny, uploads } = makeService({});
    const { BunnyApiError } = await import("../bunny-stream");
    vi.mocked(bunny.createVideo).mockRejectedValue(new BunnyApiError(500, "boom"));
    await expect(
      service.createTusUpload(user, { filename: "lesson.mp4", bytes: 1024 }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(uploads.markFailed).toHaveBeenCalledWith("upload_1", "boom");
  });
});

describe("MediaService.completeUpload", () => {
  const uploading = makeUpload({ status: UploadStatus.UPLOADING });

  it("asks the client to retry while Bunny has not registered the bytes", async () => {
    const { service } = makeService({
      uploads: { findByIdAndOwner: vi.fn().mockResolvedValue(uploading) },
      video: bunnyVideo({ status: 0 }),
    });
    await expect(service.completeUpload(user, "upload_1")).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("moves to PROCESSING once Bunny has the file", async () => {
    const { service, uploads } = makeService({
      uploads: {
        findByIdAndOwner: vi
          .fn()
          .mockResolvedValueOnce(uploading)
          .mockResolvedValueOnce(makeUpload({ status: UploadStatus.PROCESSING })),
      },
      video: bunnyVideo({ status: 2 }),
    });
    const dto = await service.completeUpload(user, "upload_1");
    expect(uploads.markProcessingFromUploading).toHaveBeenCalledWith("upload_1");
    expect(dto.status).toBe(UploadStatus.PROCESSING);
  });

  it("reports encoding failures as 400 with the provider reason", async () => {
    const { service } = makeService({
      uploads: {
        findByIdAndOwner: vi
          .fn()
          .mockResolvedValueOnce(uploading)
          .mockResolvedValueOnce(
            makeUpload({ status: UploadStatus.FAILED, failureReason: "Corrupt file" }),
          ),
      },
      video: bunnyVideo({ status: 5, transcodingMessages: [{ message: "Corrupt file" }] }),
    });
    await expect(service.completeUpload(user, "upload_1")).rejects.toThrow("Corrupt file");
  });
});

describe("MediaService.getPlayback", () => {
  const lesson = {
    id: "lesson_1",
    type: LessonType.VIDEO,
    preview: true,
    articleContent: null,
    cfVideoUid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d",
    section: { courseId: "course_1" },
  };

  it("returns not-ready for PROCESSING uploads without any network call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { service, repo, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({
          status: UploadStatus.PROCESSING,
        })),
      },
    });

    const result = await service.getPlayback(undefined, "lesson_1");

    expect(result.ready).toBe(false);
    expect(result.iframeUrl).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("returns signed playback URLs for READY uploads", async () => {
    const { service, repo, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({
          status: UploadStatus.READY,
        })),
      },
    });

    const result = await service.getPlayback(undefined, "lesson_1");

    expect(result.ready).toBe(true);
    const url = new URL(result.iframeUrl!);
    expect(url.origin + url.pathname).toBe("https://player.mediadelivery.net/embed/123/0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d");
    expect(url.searchParams.get("token")).toMatch(/^[0-9a-f]{64}$/);
    expect(Number(url.searchParams.get("expires"))).toBeGreaterThan(Date.now() / 1000);
    expect(url.searchParams.get("autoplay")).toBe("false");
  });

  it("refuses to hand out unsigned URLs when the token key is missing", async () => {
    const { service } = makeService({
      config: { BUNNY_STREAM_TOKEN_KEY: undefined },
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({ status: UploadStatus.READY })),
      },
    });
    await expect(service.getPlayback(undefined, "lesson_1")).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it("blocks a suspended org admin from direct preview playback for an assigned course", async () => {
    const { service, enrollment, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({
          status: UploadStatus.READY,
        })),
      },
    });
    vi.mocked(enrollment.assertOrgAdminAssignedCourseAccess).mockRejectedValue(
      new ForbiddenException("Organization suspended"),
    );

    await expect(
      service.getPlayback("org_admin_1", "lesson_1", "ORG_ADMIN"),
    ).rejects.toThrow("Organization suspended");
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
  });

  it.each(["ORG_ADMIN", "DELIVERY_PARTNER"])("lets an authorized %s preview later lessons without learner sequencing", async (role) => {
    const laterLesson = { ...lesson, preview: false };
    const { service, enrollment } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(laterLesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({
          status: UploadStatus.READY,
        })),
      },
      enrollment: {
        isEnrolled: vi.fn().mockResolvedValue(true),
        assertLessonAccessible: vi.fn().mockRejectedValue(
          new ForbiddenException("Complete the previous lesson first"),
        ),
      },
    });

    const result = await service.getPlayback("preview_user", "lesson_2", role);

    expect(result.ready).toBe(true);
    if (role === "ORG_ADMIN") expect(enrollment.assertOrgAdminAssignedCourseAccess).toHaveBeenCalledWith("preview_user", "course_1");
    else expect(enrollment.canPreviewPartnerCourse).toHaveBeenCalledWith("preview_user", "course_1");
    expect(enrollment.assertLessonAccessible).not.toHaveBeenCalled();
  });

  it("does not let an unassigned partner play protected lessons", async () => {
    const { service, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue({ ...lesson, preview: false }) },
      enrollment: { canPreviewPartnerCourse: vi.fn().mockResolvedValue(false) },
    });
    await expect(service.getPlayback("partner_1", "lesson_1", "DELIVERY_PARTNER"))
      .rejects.toThrow("Enroll to access this lesson");
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
  });

  it("keeps normal sequencing for a partner enrolled in an unassigned course", async () => {
    const { service, enrollment } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue({ ...lesson, preview: false }) },
      enrollment: {
        canPreviewPartnerCourse: vi.fn().mockResolvedValue(false),
        isEnrolled: vi.fn().mockResolvedValue(true),
        assertLessonAccessible: vi.fn().mockRejectedValue(new ForbiddenException("Complete previous lesson")),
      },
    });
    await expect(service.getPlayback("partner_1", "lesson_1", "DELIVERY_PARTNER"))
      .rejects.toThrow("Complete previous lesson");
    expect(enrollment.assertLessonAccessible).toHaveBeenCalled();
  });

  it("grandfathers lessons with a UID but no Upload row", async () => {
    const { service, repo, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(null) },
    });

    const result = await service.getPlayback(undefined, "lesson_1");

    expect(result.ready).toBe(true);
    expect(result.iframeUrl).toContain("player.mediadelivery.net");
  });

  it("reports unmigrated Cloudflare ids as not ready instead of a broken embed", async () => {
    const { service, uploads } = makeService({
      repo: {
        findLessonForPlayback: vi
          .fn()
          .mockResolvedValue({ ...lesson, cfVideoUid: "a1b2c3d4e5f60718293a4b5c6d7e8f90" }),
      },
    });
    const result = await service.getPlayback(undefined, "lesson_1");
    expect(result.ready).toBe(false);
    expect(uploads.findByCloudflareUid).not.toHaveBeenCalled();
  });

  it("blocks playback for ABANDONED uploads", async () => {
    const { service, repo, uploads } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue(lesson) },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({
          status: UploadStatus.ABANDONED,
        })),
      },
    });

    const result = await service.getPlayback(undefined, "lesson_1");

    expect(result.ready).toBe(false);
    expect(result.iframeUrl).toBeNull();
  });
});

describe("MediaService.getUploadStatus", () => {
  it("reports Bunny's encode progress while processing", async () => {
    const { service } = makeService({
      uploads: { findById: vi.fn().mockResolvedValue(makeUpload()) },
      video: bunnyVideo({ status: 2, encodeProgress: 46.6, availableResolutions: "" }),
    });
    const status = await service.getUploadStatus(user, "upload_1");
    expect(status).toMatchObject({ status: UploadStatus.PROCESSING, encodeProgress: 47, previewUrl: null });
  });

  it("settles a finished video and returns a signed preview for the author", async () => {
    const findById = vi.fn()
      .mockResolvedValueOnce(makeUpload())
      .mockResolvedValueOnce(makeUpload({ status: UploadStatus.READY }));
    const { service, uploads } = makeService({ uploads: { findById } });
    const status = await service.getUploadStatus(user, "upload_1");
    expect(uploads.markReadyFromEncoding).toHaveBeenCalledWith("upload_1");
    expect(status.status).toBe(UploadStatus.READY);
    expect(status.previewUrl).toMatch(/^https:\/\/.*token=/);
  });

  it("lets the course's instructor check a video another user uploaded", async () => {
    const { service } = makeService({
      uploads: { findById: vi.fn().mockResolvedValue(makeUpload({ ownerUserId: "someone", lessonId: "lesson_1", status: UploadStatus.READY })) },
      repo: { findLessonCourse: vi.fn().mockResolvedValue({ section: { courseId: "c", course: { instructorId: "user_1" } } }) },
    });
    await expect(service.getUploadStatus(user, "upload_1")).resolves.toMatchObject({ status: UploadStatus.READY });
  });

  it("hides other people's uploads", async () => {
    const { service } = makeService({
      uploads: { findById: vi.fn().mockResolvedValue(makeUpload({ ownerUserId: "someone", lessonId: "lesson_1" })) },
      repo: { findLessonCourse: vi.fn().mockResolvedValue({ section: { courseId: "c", course: { instructorId: "other" } } }) },
    });
    await expect(service.getUploadStatus(user, "upload_1")).rejects.toThrow("Upload not found");
  });
});

describe("MediaService.syncPendingUploads", () => {
  it("settles processing uploads the webhook never reported", async () => {
    const ready = makeUpload({ id: "u_ready" });
    const stillEncoding = makeUpload({ id: "u_busy", cloudflareUid: "1b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d" });
    const findById = vi.fn(async (id: string) =>
      id === "u_ready" ? makeUpload({ id, status: UploadStatus.READY }) : stillEncoding);
    const { service, uploads, getVideo } = makeService({
      uploads: { findPendingEncoding: vi.fn().mockResolvedValue([ready, stillEncoding]), findById },
    });
    getVideo
      .mockResolvedValueOnce(bunnyVideo())
      .mockResolvedValueOnce(bunnyVideo({ status: 2, encodeProgress: 30, availableResolutions: "" }));
    expect(await service.syncPendingUploads()).toEqual({ checked: 2, ready: 1, failed: 0 });
    expect(uploads.markReadyFromEncoding).toHaveBeenCalledTimes(1);
  });

  it("does nothing when Bunny isn't configured", async () => {
    const findPendingEncoding = vi.fn();
    const { service } = makeService({
      config: { BUNNY_STREAM_LIBRARY_ID: undefined },
      uploads: { findPendingEncoding },
    });
    expect(await service.syncPendingUploads()).toEqual({ checked: 0, ready: 0, failed: 0 });
    expect(findPendingEncoding).not.toHaveBeenCalled();
  });
});

describe("MediaService.getPlayback video states", () => {
  const lesson = {
    id: "lesson_1", type: LessonType.VIDEO, preview: true, articleContent: null,
    cfVideoUid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d", section: { courseId: "course_1" },
  };
  const setup = (status: UploadStatus, instructorId = "teacher") =>
    makeService({
      repo: {
        findLessonForPlayback: vi.fn().mockResolvedValue(lesson),
        findCourseInstructor: vi.fn().mockResolvedValue({ instructorId }),
      },
      uploads: {
        findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({ status, failureReason: "Corrupt file" })),
      },
    });

  it("says a video is still processing", async () => {
    const { service } = setup(UploadStatus.PROCESSING);
    expect(await service.getPlayback(undefined, "lesson_1")).toMatchObject({ ready: false, videoState: "processing" });
  });

  it("shows the failure reason only to the course's instructor", async () => {
    const learner = await setup(UploadStatus.FAILED).service.getPlayback("learner", "lesson_1", "STUDENT");
    expect(learner).toMatchObject({ videoState: "failed", failureReason: null });
    const author = await setup(UploadStatus.FAILED, "teacher").service.getPlayback("teacher", "lesson_1", "INSTRUCTOR");
    expect(author).toMatchObject({ videoState: "failed", failureReason: "Corrupt file" });
  });

  it("marks a video lesson without a video as missing", async () => {
    const { service } = makeService({
      repo: { findLessonForPlayback: vi.fn().mockResolvedValue({ ...lesson, cfVideoUid: null }) },
    });
    expect(await service.getPlayback(undefined, "lesson_1")).toMatchObject({ videoState: "missing" });
  });
});

describe("organization monthly upload minutes", () => {
  const event = { VideoLibraryId: 123, VideoGuid: "0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d", Status: 3 };
  // The default Bunny video is 599 s (10 min). The plan allows 60 min a month.
  function orgPrisma(usedSec: number) {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
      upload: { aggregate: vi.fn().mockResolvedValue({ _sum: { durationSec: usedSec } }) },
    };
    return {
      tx,
      prisma: {
        $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)),
        upload: { findUnique: vi.fn().mockResolvedValue({ orgId: "org_1", createdAt: new Date() }) },
        organization: { findUnique: vi.fn().mockResolvedValue({ uploadMinutesMonthly: 60 }) },
      },
    };
  }

  it("refuses a video that would take the month over the plan's minutes, and still counts it", async () => {
    const { raw, headers } = signWebhook(event);
    const { prisma } = orgPrisma(55 * 60);
    const { service, uploads, streamCleanup } = makeService({
      prisma,
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({ lessonId: "lesson_1" })) },
    });
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.markFailedFromEncoding).toHaveBeenCalledWith("upload_1", expect.stringMatching(/over its plan's 60 video upload minutes/), expect.anything(), 599);
    expect(uploads.markReadyFromEncoding).not.toHaveBeenCalled();
    expect(streamCleanup.maybeEnqueueCloudflareDeleteIfUnreferenced).toHaveBeenCalled();
  });

  it("accepts a video that fits exactly what's left", async () => {
    const { raw, headers } = signWebhook(event);
    const { prisma } = orgPrisma(50 * 60); // 50 min used + 10 min video = 60 of 60
    const { service, uploads } = makeService({
      prisma,
      uploads: { findByCloudflareUid: vi.fn().mockResolvedValue(makeUpload({ lessonId: "lesson_1" })) },
    });
    await service.handleStreamWebhook(raw, headers);
    expect(uploads.markFailedFromEncoding).not.toHaveBeenCalled();
    expect(uploads.markReadyFromEncoding).toHaveBeenCalledWith("upload_1");
  });
});

describe("organization upload reservations", () => {
  const owner = { id: "owner_1", role: "ORG_ADMIN" } as never;
  const minute = 60;
  const row = (over: Record<string, unknown> = {}) => ({
    id: "u_other", filename: "Section 2.mp4", status: "UPLOADING", durationSec: 5 * minute,
    updatedAt: new Date(), ownerUserId: "owner_1", lessonId: null, ...over,
  });
  /** Free plan: 60 min a month. */
  function setup(usedSec: number, rows: ReturnType<typeof row>[]) {
    const tx = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1", bytes: 0n }]),
      orgMember: { findFirst: vi.fn().mockResolvedValue({ org: { id: "org_1", status: "TRIAL", accessLocksAt: null, storageGbLimit: null, uploadMinutesMonthly: 60 } }) },
      course: { findUnique: vi.fn().mockResolvedValue({ ownerOrgId: "org_1", revisionOf: null }) },
      upload: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { durationSec: usedSec } }),
        findMany: vi.fn().mockResolvedValue(rows),
      },
    };
    const create = vi.fn().mockResolvedValue({ id: "upload_1" });
    const made = makeService({
      prisma: { ...tx, $transaction: vi.fn((fn: (t: unknown) => unknown) => fn(tx)) },
      repo: { findCourseInstructor: vi.fn().mockResolvedValue({ instructorId: "owner_1" }) },
      uploads: { create },
    });
    const start = (durationSec?: number) =>
      made.service.createTusUpload(owner, { filename: "new.mp4", bytes: 1000, courseId: "course_1", durationSec });
    return { ...made, create, start };
  }

  it("holds the declared length, so several short videos upload together", async () => {
    const { start, create } = setup(0, [row()]);
    await start(5 * minute);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ durationSec: 300 }), expect.anything());
  });

  it("refuses a video longer than what's left before anything is uploaded", async () => {
    const { start, create } = setup(25 * minute, []);
    await expect(start(48 * minute)).rejects.toThrow("This video is 48 min, but you have 35 min left this month.");
    expect(create).not.toHaveBeenCalled();
  });

  it("names the upload that is holding the minutes", async () => {
    await expect(setup(0, [row({ durationSec: null })]).start(5 * minute)).rejects.toThrow(/"Section 2.mp4" is still uploading and is holding 120 min.*discard it/);
  });

  it("releases an interrupted upload's minutes after an hour", async () => {
    const quiet = row({ durationSec: 60 * minute, updatedAt: new Date(Date.now() - 61 * 60_000) });
    const { start, create } = setup(0, [quiet]);
    await start(60 * minute);
    expect(create).toHaveBeenCalled();
  });

  it("allows an unknown length only while minutes are left", async () => {
    const open = setup(59 * minute, []);
    await open.start(undefined);
    expect(open.create.mock.calls[0][0]).not.toHaveProperty("durationSec");
    await expect(setup(60 * minute, []).start(undefined)).rejects.toThrow(/are used/);
  });

  it.each([
    ["never arrived", UploadStatus.UPLOADING, { status: 0, length: 0 }, null],
    ["was processed", UploadStatus.PROCESSING, { length: 599 }, 599],
  ])("discarding a video that %s keeps the right length", async (_n, status, video, expected) => {
    const markAbandoned = vi.fn().mockResolvedValue({});
    const { service, getVideo } = makeService({
      uploads: {
        findByIdAndOwner: vi.fn().mockResolvedValue(makeUpload({ status, orgId: "org_1", durationSec: 300 })),
        markAbandoned,
      },
    });
    getVideo.mockResolvedValue(bunnyVideo(video));
    await service.discardUpload(owner, "upload_1");
    expect(markAbandoned).toHaveBeenCalledWith("upload_1", expected);
  });
});
