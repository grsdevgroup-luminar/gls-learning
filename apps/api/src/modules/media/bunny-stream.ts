import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SUPPORTED_VIDEO_EXTENSIONS, type TusUploadTarget } from "@grslearning/shared";
import type { Env } from "../../config/env";

/**
 * Bunny Stream integration: pure signing/parsing helpers plus a thin HTTP
 * client. Everything on the playback hot path (embed token, tus signature) is
 * local CPU work — no network round-trip per play or per upload start beyond
 * the single "create video" call.
 *
 * Docs: https://bunny.net/docs/stream (Create/Get/Delete/Fetch video, TUS
 * resumable uploads, webhooks, embed token authentication).
 */

export const BUNNY_API_BASE = "https://video.bunnycdn.com";
export const BUNNY_TUS_ENDPOINT = `${BUNNY_API_BASE}/tusupload`;
export const BUNNY_EMBED_BASE = "https://player.mediadelivery.net/embed";

/** Per-request ceiling so a slow Bunny API never stalls a request thread. */
const REQUEST_TIMEOUT_MS = 10_000;

// ─── File helpers ────────────────────────────────────────────────────────────

export function fileExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot < 1) return "";
  return filename.slice(dot).toLowerCase();
}

export function isSupportedVideoFilename(filename: string): boolean {
  return (SUPPORTED_VIDEO_EXTENSIONS as readonly string[]).includes(
    fileExtension(filename),
  );
}

/** Bunny video ids are UUIDs. Anything else (e.g. a 32-hex Cloudflare UID not
 *  yet migrated) can't play on Bunny, so playback reports it as not ready. */
export function isBunnyVideoId(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

// ─── Signing ─────────────────────────────────────────────────────────────────

const sha256Hex = (input: string) =>
  createHash("sha256").update(input, "utf8").digest("hex");

/**
 * Presigned tus headers for one video. The signature is bound to this video id
 * and expiry, so handing it to the browser never exposes the library API key.
 * Formula (Bunny docs): sha256_hex(libraryId + apiKey + expires + videoId).
 */
export function signTusUpload(input: {
  libraryId: string;
  apiKey: string;
  videoId: string;
  /** Unix seconds. */
  expires: number;
}): TusUploadTarget {
  const { libraryId, apiKey, videoId, expires } = input;
  return {
    endpoint: BUNNY_TUS_ENDPOINT,
    headers: {
      AuthorizationSignature: sha256Hex(`${libraryId}${apiKey}${expires}${videoId}`),
      AuthorizationExpire: String(expires),
      LibraryId: libraryId,
      VideoId: videoId,
    },
  };
}

/**
 * Token-authenticated embed URL. Formula (Bunny docs):
 * sha256_hex(tokenKey + videoId + expires), `expires` in Unix seconds.
 * Requires "Embed view token authentication" enabled on the library.
 */
export function signEmbedUrl(input: {
  libraryId: string;
  tokenKey: string;
  videoId: string;
  /** Unix seconds. */
  expires: number;
  params?: Record<string, string>;
}): string {
  const { libraryId, tokenKey, videoId, expires, params } = input;
  const query = new URLSearchParams({
    token: sha256Hex(`${tokenKey}${videoId}${expires}`),
    expires: String(expires),
    ...params,
  });
  return `${BUNNY_EMBED_BASE}/${encodeURIComponent(libraryId)}/${encodeURIComponent(videoId)}?${query}`;
}

// ─── Webhooks ────────────────────────────────────────────────────────────────

/**
 * Verifies `X-BunnyStream-Signature`: lowercase hex HMAC-SHA256 of the exact
 * raw body, keyed with the library's Read-Only API key (v1, hmac-sha256).
 */
export function verifyBunnyWebhookSignature(
  rawBody: Buffer,
  headers: {
    signature?: string;
    version?: string;
    algorithm?: string;
  },
  secret: string,
): boolean {
  if (!headers.signature) return false;
  if (headers.version && headers.version !== "v1") return false;
  if (headers.algorithm && headers.algorithm.toLowerCase() !== "hmac-sha256") {
    return false;
  }
  const expected = Buffer.from(
    createHmac("sha256", secret).update(rawBody).digest("hex"),
    "utf8",
  );
  const received = Buffer.from(headers.signature.trim().toLowerCase(), "utf8");
  if (expected.length !== received.length) return false;
  return timingSafeEqual(expected, received);
}

export interface BunnyWebhookEvent {
  libraryId: string;
  videoId: string;
  /** Webhook status code — NOT the same enum as the video API `status`. */
  status: number;
}

/** Webhook status codes that can change an upload's encoding outcome. */
const RELEVANT_WEBHOOK_STATUSES = new Set([
  3, // Finished
  4, // Resolution finished (first playable rendition)
  5, // Failed
  8, // PresignedUploadFailed
]);

export function parseBunnyWebhook(body: unknown): BunnyWebhookEvent {
  if (!body || typeof body !== "object") {
    throw new Error("Webhook payload must be an object");
  }
  const record = body as Record<string, unknown>;
  const videoId = record.VideoGuid;
  const status = record.Status;
  const libraryId = record.VideoLibraryId;
  if (typeof videoId !== "string" || !videoId) {
    throw new Error("Webhook payload missing VideoGuid");
  }
  if (typeof status !== "number") {
    throw new Error("Webhook payload missing Status");
  }
  if (typeof libraryId !== "number" && typeof libraryId !== "string") {
    throw new Error("Webhook payload missing VideoLibraryId");
  }
  return { videoId, status, libraryId: String(libraryId) };
}

export function isRelevantWebhookStatus(status: number): boolean {
  return RELEVANT_WEBHOOK_STATUSES.has(status);
}

// ─── Video state ─────────────────────────────────────────────────────────────

/** Bunny video API `status` enum (Get Video). */
export const BunnyVideoStatus = {
  Created: 0,
  Uploaded: 1,
  Processing: 2,
  Transcoding: 3,
  Finished: 4,
  Error: 5,
  UploadFailed: 6,
  JitSegmenting: 7,
  JitPlaylistsCreated: 8,
} as const;

export interface BunnyVideo {
  guid: string;
  title: string;
  status: number;
  /** Seconds. */
  length: number;
  encodeProgress: number;
  availableResolutions: string | null;
  /** Bytes stored for this video (original + every rendition). */
  storageSize?: number;
  /** Lifetime watch time across all viewers, seconds. */
  totalWatchTime?: number;
  transcodingMessages?: { message?: string | null; level?: number }[] | null;
}

export type BunnyVideoState =
  /** Bunny has not received the uploaded bytes yet. */
  | { kind: "awaiting-upload" }
  | { kind: "processing" }
  | { kind: "ready"; durationSec: number | null; storageBytes: number | null }
  | { kind: "failed"; reason: string };

/**
 * Collapses Bunny's status enum into the app's lifecycle. A video becomes
 * playable as soon as its first rendition finishes (status 3 with
 * `availableResolutions`), so learners and authors don't wait for the full
 * ladder — Bunny's player adds higher qualities as they complete.
 */
export function resolveBunnyVideoState(video: BunnyVideo): BunnyVideoState {
  const durationSec = video.length > 0 ? Math.round(video.length) : null;
  const storageBytes = (video.storageSize ?? 0) > 0 ? video.storageSize! : null;
  switch (video.status) {
    case BunnyVideoStatus.Created:
      return { kind: "awaiting-upload" };
    case BunnyVideoStatus.Finished:
    case BunnyVideoStatus.JitPlaylistsCreated:
      return { kind: "ready", durationSec, storageBytes };
    case BunnyVideoStatus.Transcoding:
      return video.availableResolutions?.trim()
        ? { kind: "ready", durationSec, storageBytes }
        : { kind: "processing" };
    case BunnyVideoStatus.Error:
    case BunnyVideoStatus.UploadFailed:
      return { kind: "failed", reason: bunnyFailureReason(video) };
    default:
      return { kind: "processing" };
  }
}

function bunnyFailureReason(video: BunnyVideo): string {
  const messages = (video.transcodingMessages ?? [])
    .map((m) => m?.message?.trim())
    .filter((m): m is string => !!m);
  if (messages.length) return messages[messages.length - 1].slice(0, 500);
  return video.status === BunnyVideoStatus.UploadFailed
    ? "The upload to Bunny Stream failed"
    : "Bunny Stream could not encode this video";
}

// ─── HTTP client ─────────────────────────────────────────────────────────────

export class BunnyApiError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly providerMessage: string,
  ) {
    super(`Bunny Stream API ${httpStatus}: ${providerMessage}`);
    this.name = "BunnyApiError";
  }
}

async function readBunnyError(res: Response): Promise<string> {
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { message?: string; Message?: string };
      const msg = json.message ?? json.Message;
      if (msg) return msg.slice(0, 500);
    } catch {
      /* not JSON */
    }
    if (text) return text.slice(0, 500);
  } catch {
    /* fall through */
  }
  return `HTTP ${res.status}`;
}

export interface BunnyCredentials {
  libraryId: string;
  apiKey: string;
}

/** Stateless Bunny Stream API calls. Credentials are passed per call so the
 *  migration script can reuse it outside Nest. */
export const bunnyApi = {
  async request(
    creds: BunnyCredentials,
    path: string,
    init: RequestInit = {},
  ): Promise<Response> {
    return fetch(`${BUNNY_API_BASE}/library/${encodeURIComponent(creds.libraryId)}${path}`, {
      ...init,
      headers: {
        AccessKey: creds.apiKey,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: init.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  },

  async createVideo(creds: BunnyCredentials, title: string): Promise<BunnyVideo> {
    const res = await bunnyApi.request(creds, "/videos", {
      method: "POST",
      body: JSON.stringify({ title }),
    });
    if (!res.ok) throw new BunnyApiError(res.status, await readBunnyError(res));
    const video = (await res.json()) as BunnyVideo;
    if (!video?.guid) throw new BunnyApiError(502, "Create video returned no guid");
    return video;
  },

  /** Null when the video does not exist (404). */
  async getVideo(creds: BunnyCredentials, videoId: string): Promise<BunnyVideo | null> {
    const res = await bunnyApi.request(creds, `/videos/${encodeURIComponent(videoId)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new BunnyApiError(res.status, await readBunnyError(res));
    return (await res.json()) as BunnyVideo;
  },

  /** Idempotent: a missing video counts as deleted. */
  async deleteVideo(creds: BunnyCredentials, videoId: string): Promise<void> {
    const res = await bunnyApi.request(creds, `/videos/${encodeURIComponent(videoId)}`, {
      method: "DELETE",
    });
    if (res.ok || res.status === 404) return;
    throw new BunnyApiError(res.status, await readBunnyError(res));
  },

  /** Server-side import: Bunny downloads `url` itself (no bytes through us). */
  async fetchVideo(
    creds: BunnyCredentials,
    input: { url: string; title: string },
  ): Promise<void> {
    const res = await bunnyApi.request(creds, "/videos/fetch", {
      method: "POST",
      body: JSON.stringify(input),
    });
    if (!res.ok) throw new BunnyApiError(res.status, await readBunnyError(res));
  },

  /** One page of the library, newest first (1-based page). */
  async listVideos(
    creds: BunnyCredentials,
    page: number,
    itemsPerPage = 1000,
  ): Promise<{ items: BunnyVideo[]; totalItems: number }> {
    const qs = new URLSearchParams({ page: String(page), itemsPerPage: String(itemsPerPage), orderBy: "date" });
    const res = await bunnyApi.request(creds, `/videos?${qs}`);
    if (!res.ok) throw new BunnyApiError(res.status, await readBunnyError(res));
    const json = (await res.json()) as { items?: BunnyVideo[] | null; totalItems?: number };
    return { items: json.items ?? [], totalItems: json.totalItems ?? 0 };
  },

  /** Case-insensitive title substring search (first page only). */
  async searchVideos(
    creds: BunnyCredentials,
    search: string,
  ): Promise<BunnyVideo[]> {
    const qs = new URLSearchParams({ search, itemsPerPage: "100", page: "1" });
    const res = await bunnyApi.request(creds, `/videos?${qs}`);
    if (!res.ok) throw new BunnyApiError(res.status, await readBunnyError(res));
    const json = (await res.json()) as { items?: BunnyVideo[] | null };
    return json.items ?? [];
  },
};

/** Nest wrapper that reads credentials from config. */
@Injectable()
export class BunnyStreamClient {
  constructor(private readonly config: ConfigService<Env, true>) {}

  isConfigured(): boolean {
    return !!(
      this.config.get("BUNNY_STREAM_LIBRARY_ID", { infer: true }) &&
      this.config.get("BUNNY_STREAM_API_KEY", { infer: true })
    );
  }

  credentials(): BunnyCredentials {
    const libraryId = this.config.get("BUNNY_STREAM_LIBRARY_ID", { infer: true });
    const apiKey = this.config.get("BUNNY_STREAM_API_KEY", { infer: true });
    if (!libraryId || !apiKey) {
      throw new ServiceUnavailableException("Bunny Stream is not configured");
    }
    return { libraryId, apiKey };
  }

  createVideo(title: string) {
    return bunnyApi.createVideo(this.credentials(), title);
  }

  getVideo(videoId: string) {
    return bunnyApi.getVideo(this.credentials(), videoId);
  }

  deleteVideo(videoId: string) {
    return bunnyApi.deleteVideo(this.credentials(), videoId);
  }

  listVideos(page: number, itemsPerPage?: number) {
    return bunnyApi.listVideos(this.credentials(), page, itemsPerPage);
  }

  signTusUpload(videoId: string, expires: number): TusUploadTarget {
    return signTusUpload({ ...this.credentials(), videoId, expires });
  }

  signEmbedUrl(videoId: string, expires: number, params?: Record<string, string>): string {
    const tokenKey = this.config.get("BUNNY_STREAM_TOKEN_KEY", { infer: true });
    if (!tokenKey) {
      // Never fall back to unsigned embeds: that would make every video public.
      throw new ServiceUnavailableException("Bunny Stream playback signing is not configured");
    }
    return signEmbedUrl({
      libraryId: this.credentials().libraryId,
      tokenKey,
      videoId,
      expires,
      params,
    });
  }
}
