"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as tus from "tus-js-client";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/shared/meter";
import {
  UploadCloud,
  Film,
  CheckCircle2,
  ShieldCheck,
  RefreshCw,
  AlertCircle,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authoringApi } from "@/lib/api/endpoints";
import { ApiError, getApiErrorMessage } from "@/lib/api/errors";
import { toast } from "sonner";
import { MAX_VIDEO_BYTES } from "@grslearning/shared";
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
/** Bunny can take a moment to register a just-finished tus upload; the server
 *  answers 409 until it has, so completion retries on this schedule. */
const COMPLETE_RETRY_DELAYS_MS = [1_000, 2_000, 3_000, 5_000, 8_000] as const;
/** tus statuses worth retrying; any other 4xx (expired signature, rejected
 *  file) fails fast instead of spinning through every retry delay. */
const RETRYABLE_4XX = new Set([409, 423, 429]);
/** The API caps in-flight uploads per author (STREAM_MAX_OUTSTANDING_UPLOADS);
 *  extra lessons wait their turn instead of erroring. */
const QUEUE_RETRY_MS = 5_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function formatBytesPerSec(bps: number): string {
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${Math.max(1, Math.round(bps / 1024))} KB/s`;
}

function formatEta(sec: number): string {
  if (sec < 60) return "less than a minute left";
  if (sec < 3600) return `about ${Math.ceil(sec / 60)} min left`;
  const h = Math.floor(sec / 3600);
  return `about ${h} h ${Math.ceil((sec % 3600) / 60)} min left`;
}

/** Asked on the file pick (a user gesture), so the "ready" ping can reach
 *  authors who switched tabs during a long encode. */
function requestReadyNotificationPermission() {
  if (typeof Notification !== "undefined" && Notification.permission === "default") {
    void Notification.requestPermission().catch(() => undefined);
  }
}

function notifyVideoSettled(
  uploadId: string,
  filename: string,
  ok: boolean,
  reason?: string | null,
) {
  if (ok) {
    toast.success(`"${filename}" is ready to play`, {
      description: "Save the course to publish it to learners.",
    });
  } else {
    toast.error(`"${filename}" could not be processed`, {
      description: reason ?? undefined,
    });
  }
  if (
    typeof Notification !== "undefined" &&
    Notification.permission === "granted" &&
    document.hidden
  ) {
    try {
      new Notification(ok ? "Video ready" : "Video processing failed", {
        body: ok ? `"${filename}" is ready to play.` : `"${filename}" could not be processed.`,
        tag: `video-${uploadId}`,
      });
    } catch {
      /* Some browsers (Android Chrome) only allow notifications via a SW. */
    }
  }
}

type TransportPhase =
  | "idle"
  | "queued"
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

function encodingFromStatus(status: UploadStatus): EncodingPhase {
  if (status === "READY") return "playable";
  if (status === "FAILED") return "failed";
  if (status === "PROCESSING") return "processing";
  return "unknown";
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
  const [encoding, setEncoding] = useState<EncodingPhase>("unknown");
  const [progress, setProgress] = useState(initiallyUploaded ? 100 : 0);
  const [name, setName] = useState(
    initiallyUploaded ? (committedVideo?.label ?? "Uploaded video") : "",
  );
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const [pendingDraft, setPendingDraft] = useState<VideoUploadDraft | null>(null);
  /** Local blob URL of the picked file — previewable instantly, long before
   *  the upload finishes or Bunny has encoded anything. */
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** Bytes/sec and seconds left for the current upload session. */
  const [rate, setRate] = useState<{ bps: number; etaSec: number } | null>(null);
  /** Bunny's encode progress (0–100) while processing. */
  const [encodePct, setEncodePct] = useState<number | null>(null);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const tusRef = useRef<tus.Upload | null>(null);
  const uploadIdRef = useRef<string | null>(initialUploadId);
  const uidRef = useRef<string | null>(committedVideo?.uid ?? null);
  const encodingPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  /** Where this upload session started, so resumed bytes don't inflate speed. */
  const rateBaseRef = useRef<{ at: number; bytes: number } | null>(null);
  /** Set by Discard so a queued upload stops waiting for a slot. */
  const queueCancelledRef = useRef(false);
  const mountedRef = useRef(true);
  const onUploadedRef = useRef(onUploaded);
  onUploadedRef.current = onUploaded;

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
    (uploadId: string, filename: string) => {
      stopEncodingPoll();
      encodingPollRef.current = setInterval(() => {
        void (async () => {
          if (!mountedRef.current) return;
          try {
            const status = await authoringApi.getUploadStatus(uploadId);
            if (!mountedRef.current) return;
            const next = encodingFromStatus(status.status);
            setEncoding(next);
            if (status.encodeProgress != null) setEncodePct(status.encodeProgress);
            if (next === "playable" || next === "failed") {
              stopEncodingPoll();
              if (next === "failed" && status.failureReason) {
                setError(status.failureReason);
              }
              notifyVideoSettled(uploadId, filename, next === "playable", status.failureReason);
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
      if (enc === "processing") pollEncodingStatus(payload.uploadId, payload.filename);
    },
    [courseId, lessonId, pollEncodingStatus],
  );

  const recoverDraftOnMount = useCallback(
    async (draft: VideoUploadDraft) => {
      uploadIdRef.current = draft.uploadId;
      uidRef.current = draft.uid;
      setName(draft.filename);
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
      } catch {
        /* Fall through to paused — draft may still be resumable. */
      }

      if (!mountedRef.current) return;
      setTransport("paused");
      setProgress(0);
    },
    [applyUploadedState],
  );

  useEffect(() => {
    mountedRef.current = true;
    const draft = readVideoUploadDraft(courseId, lessonId);
    if (draft) void recoverDraftOnMount(draft);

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
        if (next === "processing") {
          pollEncodingStatus(initialUploadId, committedVideo?.label ?? "Your video");
        }
        if (next === "failed" && status.failureReason) {
          setError(status.failureReason);
        }
      })
      .catch(() => undefined);
  }, [initialUploadId, transport, pollEncodingStatus, committedVideo?.label]);

  useEffect(() => {
    if (replacingVideo) setTransport("replacing");
  }, [replacingVideo]);

  function transportLabel(): string {
    if (transport === "queued") return "queued";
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

  async function startTusUpload(file: File, resumeDraft?: VideoUploadDraft | null) {
    const durationSecPromise = readVideoDurationSec(file);
    const fingerprint = videoFileFingerprint(file);

    let draft: VideoUploadDraft;
    if (resumeDraft) {
      draft = resumeDraft;
    } else {
      let created: Awaited<ReturnType<typeof authoringApi.createTusUpload>>;
      for (;;) {
        try {
          created = await authoringApi.createTusUpload({
            filename: file.name,
            bytes: file.size,
            ...(courseId ? { courseId } : {}),
          });
          break;
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 429)) throw e;
          if (!mountedRef.current || queueCancelledRef.current) return;
          setTransport("queued");
          await sleep(QUEUE_RETRY_MS);
          if (!mountedRef.current || queueCancelledRef.current) return;
        }
      }
      setTransport("uploading");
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
          const now = Date.now();
          const base = rateBaseRef.current;
          if (!base || bytesUploaded < base.bytes) {
            rateBaseRef.current = { at: now, bytes: bytesUploaded };
          } else if (now - base.at > 2_000) {
            const bps = (bytesUploaded - base.bytes) / ((now - base.at) / 1000);
            if (bps > 0) setRate({ bps, etaSec: (bytesTotal - bytesUploaded) / bps });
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
    setPreviewUrl(URL.createObjectURL(file));
    requestReadyNotificationPermission();
    queueCancelledRef.current = false;
    // Until this pick gets its own upload id, Discard must not target the
    // previously committed upload (it's still attached to the lesson).
    uploadIdRef.current = null;
    rateBaseRef.current = null;
    setRate(null);
    setEncodePct(null);
    setError("");
    setEncoding("unknown");
    setTransport("uploading");
    setProgress(0);

    try {
      await startTusUpload(file, canResume ? draft : null);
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
    rateBaseRef.current = null;
    setRate(null);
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
    setPreviewUrl(null);
    setTransport("uploaded");
    setProgress(100);
    setEncoding("unknown");
    setError("");
    return true;
  }

  async function discardUpload() {
    stopEncodingPoll();
    queueCancelledRef.current = true;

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
    setPreviewUrl(null);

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

  function beginReplace() {
    stopEncodingPoll();
    onReplaceRequested?.();
    setTransport("replacing");
    setError("");
    setProgress(0);
  }

  function cancelReplace() {
    onReplaceCancelled?.();
    setPreviewUrl(null);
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

  const preview = previewUrl && (
    <video
      src={previewUrl}
      controls
      muted
      playsInline
      preload="metadata"
      className="mt-3 aspect-video max-h-64 w-full rounded-md bg-black object-contain"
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

  if (transport === "uploaded") {
    const encodingNote =
      encoding === "playable"
        ? "Ready for playback after you save the course"
        : encoding === "failed"
          ? "The video could not be processed"
          : encoding === "processing"
            ? "Uploaded — processing, playable shortly"
            : "Uploaded — processing will begin shortly";

    return (
      <div className={cn("rounded-lg border bg-card p-3", compact && "p-2.5")}>
      <div className="flex flex-wrap items-center gap-3">
        <div className="brand-gradient grid h-12 w-16 shrink-0 place-items-center rounded-md text-white">
          <Film className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{name}</span>
            <CheckCircle2
              className={cn(
                "h-4 w-4 shrink-0",
                encoding === "failed" ? "text-destructive" : "text-success",
              )}
            />
          </div>
          <p
            className={cn(
              "mt-1 flex items-center gap-1 text-[11px]",
              encoding === "failed" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            <ShieldCheck className="h-3 w-3" /> {encodingNote}
          </p>
          {encoding === "failed" && error && (
            <p className="mt-0.5 text-[11px] text-destructive">{error}</p>
          )}
          {(encoding === "processing" || encoding === "unknown") && (
            <div className="mt-1.5 space-y-1">
              <div className="flex items-center gap-2">
                <Meter value={encodePct ?? 0} height={4} />
                <span className="shrink-0 text-[11px] text-muted-foreground">
                  {encodePct ? `${encodePct}%` : "starting…"}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Encoding usually takes a few minutes. We&apos;ll notify you when
                it&apos;s ready — feel free to keep working.
              </p>
            </div>
          )}
        </div>
        <Button variant="ghost" size="sm" className="w-full sm:w-auto" onClick={beginReplace}>
          <RefreshCw className="h-4 w-4" /> Replace
        </Button>
      </div>
      {preview}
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
      </div>
    );
  }

  if (
    transport === "queued" ||
    transport === "uploading" ||
    transport === "retrying" ||
    transport === "paused"
  ) {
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
                ) : transport === "queued" ? null : (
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
              <span className="w-auto shrink-0 text-right text-xs text-muted-foreground sm:w-32">
                {Math.round(progress)}% · {transportLabel()}
              </span>
            </div>
            {transport === "queued" && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Waiting for one of your other uploads to finish — this one starts
                automatically. Keep this tab open.
              </p>
            )}
            {transport === "uploading" && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {rate
                  ? `${formatBytesPerSec(rate.bps)} · ${formatEta(rate.etaSec)}`
                  : "Measuring upload speed…"}{" "}
                · Keep this tab open — you can keep editing other lessons.
              </p>
            )}
            {transport === "paused" && pendingDraft && (
              <p className="mt-1 text-[11px] text-muted-foreground">
                Select the same file to resume this upload.
              </p>
            )}
          </div>
        </div>
        {preview}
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
    </>
  );
}
