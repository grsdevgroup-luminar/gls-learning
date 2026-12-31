import type { TusUploadTarget } from "@grslearning/shared";

/** Everything needed to resume an interrupted upload after a reload. The tus
 *  headers are presigned for this one video and expire with `expiresAt`. */
export interface VideoUploadDraft {
  uploadId: string;
  uid: string;
  tus: TusUploadTarget;
  /** tus upload URL once the first request created it; null before that. */
  uploadUrl: string | null;
  fileFingerprint: string;
  filename: string;
  expiresAt: string;
}

function isValidDraft(draft: Partial<VideoUploadDraft> | null): draft is VideoUploadDraft {
  return !!(
    draft &&
    draft.uploadId &&
    draft.uid &&
    draft.fileFingerprint &&
    draft.expiresAt &&
    draft.tus?.endpoint &&
    draft.tus.headers
  );
}

function draftKey(courseId: string | undefined, lessonId: string): string {
  return `grslearning:upload-draft:${courseId ?? "new"}:${lessonId}`;
}

export function readVideoUploadDraft(
  courseId: string | undefined,
  lessonId: string,
): VideoUploadDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(draftKey(courseId, lessonId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as Partial<VideoUploadDraft> | null;
    // Drafts from the previous video provider lack `tus` and can't resume.
    if (!isValidDraft(draft) || Date.parse(draft.expiresAt) <= Date.now()) {
      localStorage.removeItem(draftKey(courseId, lessonId));
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function writeVideoUploadDraft(
  courseId: string | undefined,
  lessonId: string,
  draft: VideoUploadDraft,
): void {
  if (typeof window === "undefined") return;
  localStorage.setItem(draftKey(courseId, lessonId), JSON.stringify(draft));
}

/** Forgets a draft when only its upload is known (discarded from a list). */
export function clearVideoUploadDraftById(uploadId: string): void {
  if (typeof window === "undefined") return;
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith("grslearning:upload-draft:")) continue;
    if (localStorage.getItem(key)?.includes(`"uploadId":"${uploadId}"`)) localStorage.removeItem(key);
  }
}

export function clearVideoUploadDraft(
  courseId: string | undefined,
  lessonId: string,
): void {
  if (typeof window === "undefined") return;
  localStorage.removeItem(draftKey(courseId, lessonId));
}
