import { z } from "zod";
import type { LessonType, UploadStatus } from "../enums.js";

export const SUPPORTED_VIDEO_EXTENSIONS = [
  ".mp4",
  ".mov",
  ".webm",
  ".mkv",
  ".m4v",
] as const;

/** 30 GiB upload ceiling (product limit). */
export const MAX_VIDEO_BYTES = 30 * 1024 * 1024 * 1024;

export const DEFAULT_MAX_DURATION_SECONDS = 7200;

export const createTusUploadSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  bytes: z.number().int().positive().max(MAX_VIDEO_BYTES),
  /** Accepted for older clients; the server enforces its own duration cap. */
  maxDurationSeconds: z.number().int().positive().optional(),
  courseId: z.string().min(1).optional(),
});
export type CreateTusUploadInput = z.infer<typeof createTusUploadSchema>;

/** Where and how the browser sends tus bytes. Headers are presigned for one
 *  video and expire with the reservation — they never carry the API key. */
export interface TusUploadTarget {
  endpoint: string;
  headers: Record<string, string>;
}

/** Returned when a tus upload reservation is created. */
export interface TusUploadDto {
  uploadId: string;
  /** Provider video id (Bunny Stream video GUID). */
  uid: string;
  expiresAt: string;
  tus: TusUploadTarget;
}

/** Owner-visible upload status for encoding progress UI. */
export interface UploadStatusDto {
  uploadId: string;
  uid: string | null;
  status: UploadStatus;
  failureReason: string | null;
  readyAt: string | null;
  /** Bunny's processing progress (0–100) while PROCESSING; null otherwise or
   *  when the video service couldn't be asked. */
  encodeProgress: number | null;
  /** Short-lived signed embed URL so the author can preview a READY video. */
  previewUrl: string | null;
}

/** A lesson video's processing state, for the course builder. */
export interface LessonVideoStatusDto {
  /** Null for videos attached before upload tracking (treated as ready). */
  uploadId: string | null;
  status: UploadStatus | null;
  failureReason: string | null;
}

/** What a learner's player can do with a lesson's video. */
export type LessonVideoState = "ready" | "processing" | "failed" | "missing";

/** Returned after the client reports tus byte completion (Phase 2). */
export interface UploadCompleteDto {
  uploadId: string;
  uid: string;
  status: UploadStatus;
}

export interface PlaybackDto {
  lessonId: string;
  type: LessonType;
  ready: boolean;
  /** Why a VIDEO lesson isn't playable yet ("ready" for playable videos and
   *  non-video lessons). Optional for older API responses. */
  videoState?: LessonVideoState;
  /** Failure reason, shown only to the course's instructor and admins. */
  failureReason?: string | null;
  /** Short-lived, token-signed Bunny Stream embed URL. Null unless ready. */
  iframeUrl: string | null;
  /** Article body for ARTICLE lessons. */
  articleContent: string | null;
}
