import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BunnyApiError,
  BunnyVideoStatus,
  bunnyApi,
  isBunnyVideoId,
  isRelevantWebhookStatus,
  isSupportedVideoFilename,
  parseBunnyWebhook,
  resolveBunnyVideoState,
  signEmbedUrl,
  signTusUpload,
  verifyBunnyWebhookSignature,
  type BunnyVideo,
} from "../bunny-stream";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function video(overrides: Partial<BunnyVideo> = {}): BunnyVideo {
  return {
    guid: "vid-1",
    title: "lesson.mp4",
    status: BunnyVideoStatus.Finished,
    length: 599.6,
    encodeProgress: 100,
    availableResolutions: "360p,720p",
    transcodingMessages: [],
    ...overrides,
  };
}

describe("signTusUpload", () => {
  it("signs sha256(libraryId + apiKey + expires + videoId) and never leaks the key", () => {
    const target = signTusUpload({
      libraryId: "123",
      apiKey: "secret-key",
      videoId: "vid-1",
      expires: 1_900_000_000,
    });
    expect(target.endpoint).toBe("https://video.bunnycdn.com/tusupload");
    expect(target.headers).toEqual({
      AuthorizationSignature: sha("123secret-key1900000000vid-1"),
      AuthorizationExpire: "1900000000",
      LibraryId: "123",
      VideoId: "vid-1",
    });
    expect(JSON.stringify(target)).not.toContain("secret-key");
  });
});

describe("signEmbedUrl", () => {
  it("builds a token-authenticated embed URL with extra params", () => {
    const url = new URL(
      signEmbedUrl({
        libraryId: "123",
        tokenKey: "tok",
        videoId: "vid-1",
        expires: 1_900_000_000,
        params: { autoplay: "false" },
      }),
    );
    expect(url.origin + url.pathname).toBe(
      "https://player.mediadelivery.net/embed/123/vid-1",
    );
    expect(url.searchParams.get("token")).toBe(sha("tokvid-11900000000"));
    expect(url.searchParams.get("expires")).toBe("1900000000");
    expect(url.searchParams.get("autoplay")).toBe("false");
  });
});

describe("verifyBunnyWebhookSignature", () => {
  const body = Buffer.from('{"VideoGuid":"vid-1","Status":3,"VideoLibraryId":123}');
  const good = createHmac("sha256", "ro-key").update(body).digest("hex");

  it("accepts a valid v1 hmac-sha256 signature", () => {
    expect(
      verifyBunnyWebhookSignature(
        body,
        { signature: good, version: "v1", algorithm: "hmac-sha256" },
        "ro-key",
      ),
    ).toBe(true);
  });

  it("rejects a missing, wrong, or tampered signature", () => {
    expect(verifyBunnyWebhookSignature(body, {}, "ro-key")).toBe(false);
    expect(verifyBunnyWebhookSignature(body, { signature: good }, "other")).toBe(false);
    expect(
      verifyBunnyWebhookSignature(Buffer.from(`${body} `), { signature: good }, "ro-key"),
    ).toBe(false);
    expect(verifyBunnyWebhookSignature(body, { signature: "abc" }, "ro-key")).toBe(false);
  });

  it("rejects unknown signature versions and algorithms", () => {
    expect(
      verifyBunnyWebhookSignature(body, { signature: good, version: "v2" }, "ro-key"),
    ).toBe(false);
    expect(
      verifyBunnyWebhookSignature(body, { signature: good, algorithm: "md5" }, "ro-key"),
    ).toBe(false);
  });
});

describe("parseBunnyWebhook", () => {
  it("parses the PascalCase payload", () => {
    expect(
      parseBunnyWebhook({ VideoLibraryId: 123, VideoGuid: "vid-1", Status: 3 }),
    ).toEqual({ libraryId: "123", videoId: "vid-1", status: 3 });
  });

  it("throws on malformed payloads", () => {
    expect(() => parseBunnyWebhook(null)).toThrow();
    expect(() => parseBunnyWebhook({ VideoGuid: "x", Status: 3 })).toThrow();
    expect(() => parseBunnyWebhook({ VideoLibraryId: 1, Status: 3 })).toThrow();
  });

  it("only treats outcome-changing statuses as relevant", () => {
    expect([3, 4, 5, 8].every(isRelevantWebhookStatus)).toBe(true);
    expect([0, 1, 2, 6, 9, 32].some(isRelevantWebhookStatus)).toBe(false);
  });
});

describe("resolveBunnyVideoState", () => {
  it("maps Created to awaiting-upload", () => {
    expect(resolveBunnyVideoState(video({ status: 0 }))).toEqual({ kind: "awaiting-upload" });
  });

  it("maps Finished to ready with a rounded duration", () => {
    expect(resolveBunnyVideoState(video())).toEqual({ kind: "ready", durationSec: 600, storageBytes: null });
  });

  it("is ready early once the first rendition is playable", () => {
    expect(
      resolveBunnyVideoState(video({ status: 3, availableResolutions: "360p" })).kind,
    ).toBe("ready");
    expect(
      resolveBunnyVideoState(video({ status: 3, availableResolutions: "" })).kind,
    ).toBe("processing");
  });

  it("keeps uploaded/processing videos processing", () => {
    expect(resolveBunnyVideoState(video({ status: 1 })).kind).toBe("processing");
    expect(resolveBunnyVideoState(video({ status: 2 })).kind).toBe("processing");
  });

  it("reports the last transcoding message on failure", () => {
    expect(
      resolveBunnyVideoState(
        video({
          status: 5,
          transcodingMessages: [{ message: "first" }, { message: "Corrupt file" }],
        }),
      ),
    ).toEqual({ kind: "failed", reason: "Corrupt file" });
    expect(resolveBunnyVideoState(video({ status: 6, transcodingMessages: null })).kind).toBe(
      "failed",
    );
  });

  it("reports no duration until Bunny knows it", () => {
    expect(resolveBunnyVideoState(video({ length: 0 }))).toEqual({
      kind: "ready",
      durationSec: null,
      storageBytes: null,
    });
  });
});

describe("isBunnyVideoId", () => {
  it("accepts UUIDs and rejects Cloudflare UIDs", () => {
    expect(isBunnyVideoId("0b5c1a8e-3f2d-4c6b-9a7e-1d2f3a4b5c6d")).toBe(true);
    expect(isBunnyVideoId("a1b2c3d4e5f60718293a4b5c6d7e8f90")).toBe(false);
  });
});

describe("isSupportedVideoFilename", () => {
  it("accepts known containers case-insensitively", () => {
    expect(isSupportedVideoFilename("a.MP4")).toBe(true);
    expect(isSupportedVideoFilename("a.mkv")).toBe(true);
    expect(isSupportedVideoFilename("a.exe")).toBe(false);
    expect(isSupportedVideoFilename(".mp4")).toBe(false);
  });
});

describe("bunnyApi", () => {
  const creds = { libraryId: "123", apiKey: "key" };
  afterEach(() => vi.restoreAllMocks());

  it("sends the AccessKey header and returns the created guid", async () => {
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify(video()), { status: 200 }));
    const created = await bunnyApi.createVideo(creds, "lesson.mp4");
    expect(created.guid).toBe("vid-1");
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe("https://video.bunnycdn.com/library/123/videos");
    expect((init?.headers as Record<string, string>).AccessKey).toBe("key");
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns null for a missing video and treats delete-404 as success", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async () => new Response("", { status: 404 }),
    );
    await expect(bunnyApi.getVideo(creds, "gone")).resolves.toBeNull();
    await expect(bunnyApi.deleteVideo(creds, "gone")).resolves.toBeUndefined();
  });

  it("surfaces provider errors as BunnyApiError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "Library not found" }), { status: 401 }),
    );
    const err = await bunnyApi.getVideo(creds, "x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BunnyApiError);
    expect((err as BunnyApiError).providerMessage).toBe("Library not found");
  });
});
