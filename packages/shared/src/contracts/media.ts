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
  /** Length the browser read from the file; omitted when it couldn't. Used to
   *  reserve an organization's upload minutes, never trusted as final. */
  durationSec: z.number().int().positive().max(7 * 86_400).optional(),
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

/** An organization upload that hasn't settled yet. */
export interface OrgUnfinishedUploadDto {
  uploadId: string;
  filename: string;
  /** "interrupted": the browser stopped reporting progress. */
  state: "uploading" | "interrupted" | "processing";
  /** Length held from this month's upload minutes until it settles. */
  reservedSec: number;
  /** Only the uploader can discard it, and only before processing starts. */
  canDiscard: boolean;
}

/** What an organization can still upload this month. */
export interface OrgUploadAllowanceDto {
  /** Plan's upload minutes per month; null = unlimited. */
  limitMinutes: number | null;
  /** Length already uploaded this month, reservations excluded. */
  usedSec: number;
  maxVideoSec: number;
  unfinished: OrgUnfinishedUploadDto[];
}

/** Whole minutes still free this month (reservations count as taken). */
export function orgUploadMinutesLeft(a: OrgUploadAllowanceDto): number | null {
  if (a.limitMinutes === null) return null;
  const reserved = a.unfinished.reduce((sum, u) => sum + u.reservedSec, 0);
  return Math.max(0, a.limitMinutes - Math.ceil((a.usedSec + reserved) / 60));
}

/** Why a new organization video can't start uploading, or null if it can.
 *  `durationSec` null = unknown length: allowed while any minutes are left,
 *  then checked against its real length after processing. Shared so the page
 *  can explain before uploading what the API enforces. */
export function orgUploadRefusal(a: OrgUploadAllowanceDto, durationSec: number | null): string | null {
  const minutes = durationSec === null ? null : Math.ceil(durationSec / 60);
  if (durationSec !== null && durationSec > a.maxVideoSec)
    return `This video is ${minutes} min long. A video can be up to ${Math.round(a.maxVideoSec / 60)} min.`;
  if (a.limitMinutes === null) return null;

  const limitSec = a.limitMinutes * 60;
  const fits = (takenSec: number) =>
    durationSec === null ? takenSec < limitSec : takenSec + durationSec <= limitSec;
  const reserved = a.unfinished.reduce((sum, u) => sum + u.reservedSec, 0);
  if (fits(a.usedSec + reserved)) return null;

  const blocker = a.unfinished.find((u) => u.reservedSec > 0);
  if (blocker && fits(a.usedSec)) {
    const doing = blocker.state === "processing" ? "is still processing" : blocker.state === "interrupted" ? "was interrupted" : "is still uploading";
    const fix = blocker.canDiscard ? "Wait for it to finish, or discard it" : "Wait for it to finish";
    return `"${blocker.filename}" ${doing} and is holding ${Math.ceil(blocker.reservedSec / 60)} min of this month's upload minutes. ${fix}, then try again.`;
  }
  const left = orgUploadMinutesLeft(a) ?? 0;
  if (minutes === null || left === 0)
    return `This month's ${a.limitMinutes} video upload minutes are used. They reset next month, or upgrade your plan.`;
  return `This video is ${minutes} min, but you have ${left} min left this month. Choose a shorter video or upgrade your plan.`;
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
