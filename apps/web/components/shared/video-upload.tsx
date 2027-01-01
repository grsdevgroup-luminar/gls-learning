"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/shared/meter";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  UploadCloud,
  Film,
  CheckCircle2,
  RefreshCw,
  AlertCircle,
  Loader2,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authoringApi } from "@/lib/api/endpoints";
import { ApiError, getApiErrorMessage } from "@/lib/api/errors";
import { toast } from "sonner";
import { MAX_VIDEO_BYTES, orgUploadRefusal } from "@grslearning/shared";
import { OrgUploadInfo, useOrgUpload, useOrgUploadAllowance } from "@/components/shared/org-upload";
import { takeVideoFile } from "@/lib/pending-video-file";
import type { UploadStatus } from "@grslearning/shared";
import {
  clearVideoUploadDraft,
  readVideoUploadDraft,
  writeVideoUploadDraft,
  type VideoUploadDraft,
} from "@/lib/video-upload-draft";
import {
  isSupportedVideoFile,
  videoFileFingerprint,
} from "@/lib/video-file-fingerprint";

const CHUNK_SIZE = 50 * 1024 * 1024;
const RETRY_DELAYS = [0, 1_000, 3_000, 5_000, 10_000, 20_000] as const;
const ENCODING_POLL_MS = 4_000;
/** Bytes go straight to the video service, so an organization's upload tells
 *  our API it's still running; otherwise its reserved minutes are released. */
const HEARTBEAT_MS = 4 * 60_000;
/** Bunny can take a moment to register a just-finished tus upload; the server
 *  answers 409 until it has, so completion retries on this schedule. */
const COMPLETE_RETRY_DELAYS_MS = [1_000, 2_000, 3_000, 5_000, 8_000] as const;
/** tus statuses worth retrying; any other 4xx (expired signature, rejected
 *  file) fails fast instead of spinning through every retry delay. */
const RETRYABLE_4XX = new Set([409, 423, 429]);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type TransportPhase =
  | "idle"
  | "preparing"
  | "uploading"
  | "paused"
  | "retrying"
  | "uploaded"
  | "replacing"
  | "error";

type EncodingPhase = "unknown" | "processing" | "playable" | "failed";

export interface UploadedVideoPayload {
  uploadId: string;
  uid: string;
  filename: string;
  durationSec?: number;
}

export interface CommittedVideo {
  uid: string;
  uploadId: string | null;
  label?: string;
}

/** Anything not yet settled (incl. UPLOADING right after the bytes land) is
 *  "processing", so the builder keeps checking until Bunny decides. */
function encodingFromStatus(status: UploadStatus): EncodingPhase {
  if (status === "READY") return "playable";
  if (status === "FAILED" || status === "ABANDONED") return "failed";
  return "processing";
}

function formatRate(bytesPerSec: number): string {
  if (bytesPerSec >= 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bytesPerSec / 1024))} KB/s`;
}

function formatEta(seconds: number): string {
  if (seconds < 60) return "under a minute left";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${minutes % 60} min left`;
}

function isDiscardNotFound(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

/** Reads the real length of a video file straight from its container metadata
 *  via a hidden <video> element — instant, and doesn't wait for the video
 *  service's async transcode to expose `duration`. */
function readVideoDurationSec(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    try {
      const video = document.createElement("video");
      video.preload = "metadata";
      const url = URL.createObjectURL(file);
      const finish = (duration?: number) => {
        clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute("src");
        URL.revokeObjectURL(url);
        resolve(duration);
      };
      const timer = setTimeout(() => finish(), 3000);
      video.onloadedmetadata = () => {
        finish(Number.isFinite(video.duration) && video.duration > 0 ? Math.ceil(video.duration) : undefined);
      };
      video.onerror = () => finish();
      video.src = url;
    } catch {
      resolve(undefined);
    }
  });
}

export function VideoUpload({
  compact = false,
  initiallyUploaded = false,
  courseId,
  lessonId,
  initialUploadId = null,
  committedVideo = null,
  replacingVideo = false,
  onUploaded,
  onReplaceRequested,
  onReplaceCancelled,
}: {
  compact?: boolean;
  initiallyUploaded?: boolean;
  courseId?: string;
  lessonId: string;
  initialUploadId?: string | null;
  /** Video already bound in builder state — kept until a replacement upload succeeds. */
  committedVideo?: CommittedVideo | null;
  /** Parent is in replace mode — keeps committed UID until a new upload succeeds. */
  replacingVideo?: boolean;
  onUploaded?: (payload: UploadedVideoPayload) => void;
  onReplaceRequested?: () => void;
  onReplaceCancelled?: () => void;
}) {
  const [transport, setTransport] = useState<TransportPhase>(
    initiallyUploaded ? "uploaded" : "idle",
  );
  // A saved video with no upload record predates upload tracking and plays
  // as is; anything else is checked with the server before it says "ready".
  const [encoding, setEncoding] = useState<EncodingPhase>(
    initiallyUploaded && !initialUploadId ? "playable" : "unknown",
  );
  const [encodeProgress, setEncodeProgress] = useState<number | null>(null);
  const [hasPreview, setHasPreview] = useState(false);
  const [preview, setPreview] = useState<{ open: boolean; url: string | null; loading: boolean }>({
    open: false,
    url: null,
    loading: false,
  });
  const [transfer, setTransfer] = useState<{ rate: number; eta: number } | null>(null);
  const transferSampleRef = useRef<{ at: number; bytes: number; rate: number } | null>(null);
  const [progress, setProgress] = useState(initiallyUploaded ? 100 : 0);
  const [name, setName] = useState(
    initiallyUploaded ? (committedVideo?.label ?? "Uploaded video") : "",
  );
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<VideoUploadDraft | null>(null);
  /** Recovered after a reload or lost connection, not paused by the author. */
  const [interrupted, setInterrupted] = useState(false);

  const org = useOrgUpload();
  const { allowance, fetchAllowance, refreshAllowance } = useOrgUploadAllowance(org?.orgSlug);
  const [notice, setNotice] = useState("");
  const [preparing, setPreparing] = useState("");
  const [lengthUnknown, setLengthUnknown] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const tusRef = useRef<tus.Upload | null>(null);
  const uploadIdRef = useRef<string | null>(initialUploadId);
  const uidRef = useRef<string | null>(committedVideo?.uid ?? null);
  const encodingPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const mountedRef = useRef(true);
  const onUploadedRef = useRef(onUploaded);
  onUploadedRef.current = onUploaded;
  const uploadRef = useRef(upload);
  const refreshAllowanceRef = useRef(refreshAllowance);
  useEffect(() => {
    uploadRef.current = upload;
    refreshAllowanceRef.current = refreshAllowance;
  });

  const stopEncodingPoll = useCallback(() => {
    if (encodingPollRef.current) {
      clearInterval(encodingPollRef.current);
      encodingPollRef.current = null;
    }
  }, []);

  const persistDraft = useCallback(
    (draft: VideoUploadDraft) => {
      writeVideoUploadDraft(courseId, lessonId, draft);
      setPendingDraft(draft);
    },
    [courseId, lessonId],
  );

  const pollEncodingStatus = useCallback(
    (uploadId: string) => {
      stopEncodingPoll();
      encodingPollRef.current = setInterval(() => {
        void (async () => {
          if (!mountedRef.current) return;
          try {
            const status = await authoringApi.getUploadStatus(uploadId);
            if (!mountedRef.current) return;
            const next = encodingFromStatus(status.status);
            setEncoding(next);
            setEncodeProgress(status.encodeProgress);
            setHasPreview(!!status.previewUrl);
            if (next === "playable" || next === "failed") {
              stopEncodingPoll();
              if (next === "failed" && status.failureReason) {
                setError(status.failureReason);
              }
            }
          } catch {
            /* Keep polling — transient network blips are common mid-encoding. */
          }
        })();
      }, ENCODING_POLL_MS);
    },
    [stopEncodingPoll],
  );

  const applyUploadedState = useCallback(
    (payload: UploadedVideoPayload, status: UploadStatus) => {
      uidRef.current = payload.uid;
      uploadIdRef.current = payload.uploadId;
      clearVideoUploadDraft(courseId, lessonId);
      setPendingDraft(null);
      setName(payload.filename);
      setTransport("uploaded");
      setProgress(100);
      const enc = encodingFromStatus(status);
      setEncoding(enc);
      onUploadedRef.current?.(payload);
      if (enc === "processing") pollEncodingStatus(payload.uploadId);
    },
    [courseId, lessonId, pollEncodingStatus],
  );

  const recoverDraftOnMount = useCallback(
    async (draft: VideoUploadDraft) => {
      uploadIdRef.current = draft.uploadId;
      uidRef.current = draft.uid;
      setPendingDraft(draft);

      try {
        const status = await authoringApi.getUploadStatus(draft.uploadId);
        if (!mountedRef.current) return;

        if (status.status === "PROCESSING" || status.status === "READY") {
          applyUploadedState(
            { uploadId: draft.uploadId, uid: draft.uid, filename: draft.filename },
            status.status,
          );
          return;
        }
        if (status.status === "FAILED" || status.status === "ABANDONED") {
          // Discarded or expired on the server: it can't be resumed.
          clearVideoUploadDraft(courseId, lessonId);
          uploadIdRef.current = initialUploadId;
          setPendingDraft(null);
          return;
        }
      } catch {
        /* Fall through to paused — draft may still be resumable. */
      }

      if (!mountedRef.current) return;
      setName(draft.filename);
      setInterrupted(true);
      setTransport("paused");
      setProgress(0);
    },
    [applyUploadedState, courseId, lessonId, initialUploadId],
  );

  useEffect(() => {
    mountedRef.current = true;
    const draft = readVideoUploadDraft(courseId, lessonId);
    const handedOff = takeVideoFile(courseId, lessonId);
    if (handedOff) void uploadRef.current(handedOff);
    else if (draft) void recoverDraftOnMount(draft);

    return () => {
      mountedRef.current = false;
      stopEncodingPoll();

      const upload = tusRef.current;
      if (upload) {
        try {
          upload.abort(false);
        } catch {
          /* Pausing on unmount is best-effort. */
        }
        const currentDraft = readVideoUploadDraft(courseId, lessonId);
        if (currentDraft && upload.url) {
          writeVideoUploadDraft(courseId, lessonId, {
            ...currentDraft,
            uploadUrl: upload.url,
          });
        }
        tusRef.current = null;
      }
    };
  }, [courseId, lessonId, recoverDraftOnMount, stopEncodingPoll]);

  useEffect(() => {
    if (!initialUploadId || transport !== "uploaded") return;
    uploadIdRef.current = initialUploadId;
    void authoringApi
      .getUploadStatus(initialUploadId)
      .then((status) => {
        if (!mountedRef.current) return;
        const next = encodingFromStatus(status.status);
        setEncoding(next);
        setEncodeProgress(status.encodeProgress);
        setHasPreview(!!status.previewUrl);
        if (next === "processing") pollEncodingStatus(initialUploadId);
        if (next === "failed" && status.failureReason) {
          setError(status.failureReason);
        }
      })
      .catch(() => undefined);
  }, [initialUploadId, transport, pollEncodingStatus]);

  // Keeps the reserved minutes while sending, and updates the minutes left
  // whenever an upload starts, stops or settles.
  const sending = transport === "uploading" || transport === "retrying";
  const sendingUploadId = org && sending ? pendingDraft?.uploadId : undefined;
  useEffect(() => {
    if (!sendingUploadId) return;
    const beat = () => void authoringApi.uploadHeartbeat(sendingUploadId).catch(() => undefined);
    beat();
    const timer = setInterval(beat, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [sendingUploadId]);
  useEffect(() => {
    if (org) refreshAllowanceRef.current();
  }, [org, transport, encoding, sendingUploadId]);

  useEffect(() => {
    if (replacingVideo) setTransport("replacing");
  }, [replacingVideo]);

  function transportLabel(): string {
    if (transport === "uploading") return "uploading";
    if (transport === "paused") return "paused";
    if (transport === "retrying") return "retrying";
    if (transport === "uploaded") {
      if (encoding === "processing") return "processing";
      if (encoding === "playable") return "playable";
      if (encoding === "failed") return "encoding failed";
      return "uploaded";
    }
    return "";
  }

  async function finalizeUpload(
    uploadId: string,
    filename: string,
    durationSec?: number,
  ) {
    let result: Awaited<ReturnType<typeof authoringApi.completeUpload>> | undefined;
    for (let attempt = 0; ; attempt++) {
      try {
        result = await authoringApi.completeUpload(uploadId);
        break;
      } catch (e) {
        const retryable = e instanceof ApiError && (e.status === 409 || e.status === 503);
        if (!retryable || attempt >= COMPLETE_RETRY_DELAYS_MS.length) throw e;
        await sleep(COMPLETE_RETRY_DELAYS_MS[attempt]);
        if (!mountedRef.current) return;
      }
    }
    if (!mountedRef.current) return;

    applyUploadedState(
      { uploadId, uid: result.uid, filename, durationSec },
      result.status,
    );
  }

  async function startTusUpload(file: File, resumeDraft: VideoUploadDraft | null, knownDurationSec?: number) {
    transferSampleRef.current = null;
    setTransfer(null);
    const durationSecPromise = knownDurationSec ? Promise.resolve(knownDurationSec) : readVideoDurationSec(file);
    const fingerprint = videoFileFingerprint(file);

    let draft: VideoUploadDraft;
    if (resumeDraft) {
      draft = resumeDraft;
    } else {
      const created = await authoringApi.createTusUpload({
        filename: file.name,
        bytes: file.size,
        ...(courseId ? { courseId } : {}),
        ...(knownDurationSec ? { durationSec: knownDurationSec } : {}),
      });
      draft = {
        uploadId: created.uploadId,
        uid: created.uid,
        tus: created.tus,
        uploadUrl: null,
        fileFingerprint: fingerprint,
        filename: file.name,
        expiresAt: created.expiresAt,
      };
    }

    persistDraft(draft);
    uploadIdRef.current = draft.uploadId;
    uidRef.current = draft.uid;

    const { uploadId } = draft;
    const filename = file.name;
    return new Promise<void>((resolve, reject) => {
      const upload = new tus.Upload(file, {
        endpoint: draft.tus.endpoint,
        // Presigned per-video headers — sent on every tus request.
        headers: draft.tus.headers,
        ...(draft.uploadUrl ? { uploadUrl: draft.uploadUrl } : {}),
        chunkSize: CHUNK_SIZE,
        retryDelays: [...RETRY_DELAYS],
        storeFingerprintForResuming: true,
        removeFingerprintOnSuccess: true,
        fingerprint: async () => `grslearning:${courseId ?? "new"}:${lessonId}:${fingerprint}`,
        metadata: {
          filetype: file.type || "video/mp4",
          title: file.name,
        },
        onUploadUrlAvailable: () => {
          // Saved as soon as the server assigns it, so a reload mid-upload
          // resumes from the last acknowledged byte instead of restarting.
          if (upload.url) persistDraft({ ...draft, uploadUrl: upload.url });
        },
        onError: (err) => {
          tusRef.current = null;
          if (upload.url) persistDraft({ ...draft, uploadUrl: upload.url });
          reject(err);
        },
        onProgress: (bytesUploaded, bytesTotal) => {
          if (!mountedRef.current) return;
          setTransport((t) => (t === "retrying" ? "uploading" : t));
          if (bytesTotal > 0) {
            setProgress((bytesUploaded / bytesTotal) * 100);
          }
          // Smoothed speed and time left, sampled at most twice a second.
          const now = Date.now();
          const last = transferSampleRef.current;
          if (!last || bytesUploaded < last.bytes) {
            transferSampleRef.current = { at: now, bytes: bytesUploaded, rate: 0 };
          } else if (now - last.at >= 500) {
            const instant = ((bytesUploaded - last.bytes) * 1000) / (now - last.at);
            const rate = last.rate ? last.rate * 0.7 + instant * 0.3 : instant;
            transferSampleRef.current = { at: now, bytes: bytesUploaded, rate };
            if (rate > 0) setTransfer({ rate, eta: (bytesTotal - bytesUploaded) / rate });
          }
        },
        onShouldRetry: (err) => {
          const status = err.originalResponse?.getStatus() ?? 0;
          if (status >= 400 && status < 500 && !RETRYABLE_4XX.has(status)) {
            return false;
          }
          if (mountedRef.current) setTransport("retrying");
          return true;
        },
        onSuccess: () => {
          tusRef.current = null;
          resolve();
        },
      });

      tusRef.current = upload;
      upload.start();
    }).then(async () => {
      const durationSec = await durationSecPromise;
      await finalizeUpload(uploadId, filename, durationSec);
    });
  }

  /** Organization uploads count against the plan. Checks the video fits before
   *  anything is sent, and saves a new course first. Returns the length when
   *  the upload can start here, or null when it can't. */
  async function prepareOrgUpload(
    file: File,
    oldDraft: VideoUploadDraft | null,
  ): Promise<{ durationSec?: number } | null> {
    if (!org) return {};
    const stop = (message: string) => {
      if (!mountedRef.current) return null;
      setNotice(message);
      setTransport(oldDraft ? "paused" : replacingVideo ? "replacing" : "idle");
      if (oldDraft) setName(oldDraft.filename);
      return null;
    };
    setNotice("");
    setPreparing("Checking your upload minutes…");
    setTransport("preparing");

    const durationSec = await readVideoDurationSec(file);
    let current;
    try {
      current = await fetchAllowance();
    } catch (e) {
      return stop(getApiErrorMessage(e));
    }
    // A different file replaces this lesson's unfinished upload.
    const unfinished = current.unfinished.filter((u) => u.uploadId !== oldDraft?.uploadId);
    const refusal = orgUploadRefusal({ ...current, unfinished }, durationSec ?? null);
    if (refusal) return stop(refusal);
    if (oldDraft) {
      try {
        await authoringApi.discardUpload(oldDraft.uploadId);
      } catch (e) {
        if (!isDiscardNotFound(e)) return stop(getApiErrorMessage(e));
      }
      clearVideoUploadDraft(courseId, lessonId);
      setPendingDraft(null);
    }

    if (org.saveDraftFirst) {
      setPreparing("Saving your draft first…");
      // On success the edit page takes over and starts the upload.
      if (await org.saveDraftFirst(lessonId, file)) return null;
      return stop("Your draft couldn't be saved, so the video wasn't uploaded. Fill in the course details, then choose the video again.");
    }
    if (!mountedRef.current) return null;
    setLengthUnknown(durationSec === undefined);
    return { durationSec };
  }

  async function upload(file: File) {
    if (!file.type.startsWith("video/") && !isSupportedVideoFile(file)) {
      toast.error("Please choose a video file");
      return;
    }
    if (!isSupportedVideoFile(file)) {
      toast.error("Use MP4, MOV, WebM, MKV, or M4V");
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      toast.error("Video is larger than 30 GB");
      return;
    }

    const fingerprint = videoFileFingerprint(file);
    const draft = readVideoUploadDraft(courseId, lessonId);
    const canResume =
      draft &&
      draft.fileFingerprint === fingerprint &&
      Date.parse(draft.expiresAt) > Date.now();

    setName(file.name);
    setError("");
    setNotice("");
    setInterrupted(false);
    setLengthUnknown(false);
    let durationSec: number | undefined;
    if (org && !canResume) {
      const ready = await prepareOrgUpload(file, draft);
      if (!ready) return;
      durationSec = ready.durationSec;
    }
    setEncoding("unknown");
    setTransport("uploading");
    setProgress(0);

    try {
      await startTusUpload(file, canResume ? draft : null, durationSec);
    } catch (e) {
      if (!mountedRef.current) return;
      setError(getApiErrorMessage(e));
      setTransport("error");
    }
  }

  function pauseUpload() {
    const upload = tusRef.current;
    if (!upload) return;
    upload.abort(false);
    setTransport("paused");
  }

  function resumeUpload() {
    const upload = tusRef.current;
    if (!upload) {
      inputRef.current?.click();
      return;
    }
    setTransport("uploading");
    upload.start();
  }

  function restoreCommittedView(): boolean {
    if (!committedVideo) return false;
    uploadIdRef.current = committedVideo.uploadId;
    uidRef.current = committedVideo.uid;
    setName(committedVideo.label ?? "Uploaded video");
    setPendingDraft(null);
    setTransport("uploaded");
    setProgress(100);
    setEncoding("unknown");
    setError("");
    return true;
  }

  async function discardUpload() {
    stopEncodingPoll();
    setNotice("");

    const upload = tusRef.current;
    if (upload) {
      upload.abort(false);
      tusRef.current = null;
    }

    const uploadId = uploadIdRef.current;
    const wasReplacing = replacingVideo;

    if (uploadId) {
      try {
        await authoringApi.discardUpload(uploadId);
      } catch (e) {
        if (isDiscardNotFound(e)) {
          /* Server record already removed — clear local state below. */
        } else if (e instanceof ApiError && e.status === 409) {
          const message = getApiErrorMessage(e);
          setError(message);
          setTransport("error");
          toast.error(
            "This upload is linked to a lesson — remove or replace the video on the lesson instead",
          );
          if (wasReplacing) {
            onReplaceCancelled?.();
            restoreCommittedView();
          }
          return;
        } else {
          const message = getApiErrorMessage(e);
          setError(message);
          setTransport("error");
          toast.error("Could not discard upload — try again when you're back online");
          return;
        }
      }
    }

    clearVideoUploadDraft(courseId, lessonId);
    setPendingDraft(null);

    if (wasReplacing) {
      onReplaceCancelled?.();
      if (!restoreCommittedView()) {
        uploadIdRef.current = null;
        uidRef.current = null;
        setTransport("idle");
        setEncoding("unknown");
        setProgress(0);
        setName("");
        setError("");
      }
      return;
    }

    uploadIdRef.current = null;
    uidRef.current = null;
    setTransport("idle");
    setEncoding("unknown");
    setProgress(0);
    setName("");
    setError("");
  }

  /** Fresh signed link each time, so a preview never opens an expired URL. */
  async function openPreview() {
    const uploadId = uploadIdRef.current;
    if (!uploadId) return;
    setPreview({ open: true, url: null, loading: true });
    try {
      const status = await authoringApi.getUploadStatus(uploadId);
      if (!mountedRef.current) return;
      setPreview({ open: true, url: status.previewUrl, loading: false });
    } catch (e) {
      if (!mountedRef.current) return;
      setPreview({ open: false, url: null, loading: false });
      toast.error(getApiErrorMessage(e));
    }
  }

  function beginReplace() {
    stopEncodingPoll();
    onReplaceRequested?.();
    setTransport("replacing");
    setError("");
    setProgress(0);
  }

  function cancelReplace() {
    onReplaceCancelled?.();
    setTransport("uploaded");
    setProgress(100);
    setName((committedVideo?.label ?? name) || "Uploaded video");
    setError("");
  }

  const fileInput = (
    <input
      ref={inputRef}
      type="file"
      accept="video/*"
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void upload(file);
      }}
    />
  );

  const dropZone = (replacing: boolean) => (
  <button
    type="button"
    onClick={() => inputRef.current?.click()}
    onDragOver={(e) => {
      e.preventDefault();
      setDrag(true);
    }}
    onDragLeave={() => setDrag(false)}
    onDrop={(e) => {
      e.preventDefault();
      setDrag(false);
      const file = e.dataTransfer.files?.[0];
      if (file) void upload(file);
    }}
    className={cn(
      "flex w-full flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-center transition-colors",
      compact ? "p-4" : "p-8",
      drag ? "border-primary bg-primary/5" : "hover:border-primary/50 hover:bg-muted/40",
    )}
  >
    <div className="grid h-11 w-11 place-items-center rounded-full bg-primary/10 text-primary">
      <UploadCloud className="h-5 w-5" />
    </div>
    <span className="text-sm font-medium">
      {replacing ? "Choose a replacement video" : "Drag & drop a video, or click to upload"}
    </span>
    {replacing && committedVideo && (
      <span className="text-xs text-muted-foreground">
        The current video stays saved until the new upload finishes
      </span>
    )}
    {!replacing && pendingDraft && (
      <span className="text-xs text-primary">
        Unfinished upload for {pendingDraft.filename} — select the same file to resume
      </span>
    )}
    {!compact && !replacing && (
      <span className="text-xs text-muted-foreground">
        MP4, MOV, WebM up to 30 GB · resumable · streamed in adaptive quality
      </span>
    )}
  </button>
  );

  const orgInfo = org && (
    <OrgUploadInfo
      allowance={allowance}
      notice={notice}
      ownUploadId={pendingDraft?.uploadId ?? null}
      billingHref={org.billingHref}
      onDiscarded={() => {
        setNotice("");
        refreshAllowance();
      }}
    />
  );

  if (transport === "preparing") {
    return (
      <div className={cn("flex items-center gap-3 rounded-lg border bg-card p-3", compact && "p-2.5")} aria-live="polite">
        <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">{preparing}</p>
        </div>
      </div>
    );
  }

  if (transport === "uploaded") {
    const processing = encoding === "processing" || encoding === "unknown";
    const badge =
      encoding === "playable"
        ? { label: "Ready", className: "bg-success/10 text-success" }
        : encoding === "failed"
          ? { label: "Failed", className: "bg-destructive/10 text-destructive" }
          : encoding === "processing"
            ? { label: "Processing", className: "bg-warning/15 text-warning" }
            : { label: "Checking", className: "bg-muted text-muted-foreground" };
    const percent = encoding === "processing" && encodeProgress ? encodeProgress : null;

    return (
      <div
        className={cn(
          "flex flex-wrap items-center gap-3 rounded-lg border bg-card p-3",
          encoding === "failed" && "border-destructive/40 bg-destructive/5",
          compact && "p-2.5",
        )}
        aria-live="polite"
      >
        <div
          className={cn(
            "grid h-12 w-16 shrink-0 place-items-center rounded-md",
            encoding === "playable" && "brand-gradient text-white",
            encoding === "failed" && "bg-destructive/10 text-destructive",
            processing && "bg-primary/10 text-primary",
          )}
        >
          {encoding === "playable" ? (
            <Film className="h-5 w-5" />
          ) : encoding === "failed" ? (
            <AlertCircle className="h-5 w-5" />
          ) : (
            <Loader2 className="h-5 w-5 animate-spin" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide", badge.className)}>
              {badge.label}
            </span>
          </div>
          {processing ? (
            <div className="mt-1.5 space-y-1">
              {percent !== null ? (
                <Meter value={percent} height={5} />
              ) : (
                <div className="video-processing-bar" role="progressbar" aria-label="Processing video" />
              )}
              <p className="text-[11px] text-muted-foreground">
                {encoding === "unknown"
                  ? "Checking the video's status…"
                  : `Processing video${percent !== null ? ` · ${percent}%` : "…"} You can save and leave this page; processing continues.`}
              </p>
            </div>
          ) : encoding === "playable" ? (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-success">
              <CheckCircle2 className="h-3 w-3" /> Ready to play
            </p>
          ) : (
            <p className="mt-1 text-[11px] text-destructive">
              This video couldn&apos;t be processed{error ? `: ${error}` : "."} Upload it again or choose another file.
            </p>
          )}
        </div>
        <div className="flex w-full shrink-0 flex-wrap gap-1 sm:w-auto">
          {encoding === "playable" && hasPreview && (
            <Button variant="ghost" size="sm" onClick={() => void openPreview()}>
              <Play className="h-4 w-4" /> Preview
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={beginReplace}>
            <RefreshCw className="h-4 w-4" /> {encoding === "failed" ? "Upload again" : "Replace"}
          </Button>
        </div>
        <Dialog
          open={preview.open}
          onOpenChange={(open) => setPreview((p) => (open ? p : { open: false, url: null, loading: false }))}
        >
          <DialogContent className="sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle className="truncate">{name}</DialogTitle>
              <DialogDescription>Preview of the processed video, as learners will see it.</DialogDescription>
            </DialogHeader>
            <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
              {preview.url ? (
                <iframe
                  src={preview.url}
                  title={`Preview of ${name}`}
                  className="absolute inset-0 h-full w-full"
                  allow="accelerometer; gyroscope; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                />
              ) : (
                <div className="absolute inset-0 grid place-items-center text-white/70">
                  {preview.loading ? <Loader2 className="h-6 w-6 animate-spin" /> : "Preview isn't available right now."}
                </div>
              )}
            </div>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  if (transport === "replacing") {
    return (
      <div className={cn("space-y-2 rounded-lg border bg-card p-3", compact && "p-2.5")}>
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs text-muted-foreground">
            Replacing{" "}
            <span className="font-medium text-foreground">
              {(committedVideo?.label ?? name) || "current video"}
            </span>
            . Your saved video is unchanged until the new upload completes.
          </p>
          <Button variant="ghost" size="sm" onClick={cancelReplace}>
            <X className="h-4 w-4" /> Keep current
          </Button>
        </div>
        {fileInput}
        {dropZone(true)}
        {orgInfo}
      </div>
    );
  }

  if (transport === "uploading" || transport === "retrying" || transport === "paused") {
    return (
      <div className={cn("rounded-lg border bg-card p-3", compact && "p-2.5")}>
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <div className="grid h-12 w-16 shrink-0 place-items-center rounded-md bg-muted">
            <Film className="h-5 w-5 text-muted-foreground" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="truncate text-sm font-medium">{name}</span>
              <div className="flex shrink-0 flex-wrap items-center gap-1">
                {transport === "paused" ? (
                  <Button variant="ghost" size="sm" onClick={resumeUpload}>
                    <Play className="h-4 w-4" /> Resume
                  </Button>
                ) : (
                  <Button variant="ghost" size="sm" onClick={pauseUpload}>
                    <Pause className="h-4 w-4" /> Pause
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => void discardUpload()}>
                  <Trash2 className="h-4 w-4" /> Discard
                </Button>
              </div>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <Meter value={progress} height={6} />
              <span className="w-auto shrink-0 text-right text-xs tabular-nums text-muted-foreground sm:w-auto">
                {Math.round(progress)}% · {transportLabel()}
                {transport === "uploading" && transfer && (
                  <> · {formatRate(transfer.rate)} · {formatEta(transfer.eta)}</>
                )}
              </span>
            </div>
            {transport === "paused" && pendingDraft && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {interrupted
                  ? "This upload was interrupted. Choose the same file to continue, or discard it."
                  : "Select the same file to resume this upload."}
              </p>
            )}
            {lengthUnknown && transport !== "paused" && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                We couldn&apos;t read this video&apos;s length, so it holds the longest a video can be until it&apos;s
                processed. If it&apos;s longer than the minutes you have left, it will be refused and its minutes still count.
              </p>
            )}
            {notice && orgInfo}
          </div>
        </div>
        {fileInput}
      </div>
    );
  }

  if (transport === "error") {
    return (
      <div className={cn("rounded-lg border border-destructive/40 bg-destructive/5 p-3", compact && "p-2.5")}>
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <div className="grid h-12 w-16 shrink-0 place-items-center rounded-md bg-destructive/10">
            <AlertCircle className="h-5 w-5 text-destructive" />
          </div>
          <div className="min-w-0 flex-1">
            <span className="truncate text-sm font-medium">{name}</span>
            <p className="mt-0.5 text-xs text-destructive">{error}</p>
          </div>
          <div className="flex w-full shrink-0 flex-wrap gap-1 sm:w-auto">
            <Button variant="ghost" size="sm" onClick={() => inputRef.current?.click()}>
              <RefreshCw className="h-4 w-4" /> Retry
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void discardUpload()}>
              <Trash2 className="h-4 w-4" /> Discard
            </Button>
          </div>
        </div>
        {fileInput}
      </div>
    );
  }

  return (
    <>
      {fileInput}
      {dropZone(false)}
      {orgInfo}
    </>
  );
}
