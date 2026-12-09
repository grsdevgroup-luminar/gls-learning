import { describe, expect, it, vi } from "vitest";
import type { Job } from "bullmq";
import type { BunnyStreamClient } from "../../media/bunny-stream";
import type { UploadRepository } from "../../media/upload.repository";
import type { StreamCleanupDeleteJob } from "../../media/stream-cleanup.service";
import { StreamCleanupProcessor } from "../stream-cleanup.processor";

function makeProcessor(references = 0, configured = true) {
  const uploads = {
    countLessonsByCfVideoUid: vi.fn().mockResolvedValue(references),
    clearDeletedCloudflareUid: vi.fn().mockResolvedValue({ count: 1 }),
  } as unknown as UploadRepository;
  const bunny = {
    isConfigured: vi.fn().mockReturnValue(configured),
    deleteVideo: vi.fn().mockResolvedValue(undefined),
  } as unknown as BunnyStreamClient;
  const job = {
    name: "delete-cf-video",
    data: { cloudflareUid: "vid-1" },
  } as Job<StreamCleanupDeleteJob>;
  return { processor: new StreamCleanupProcessor(bunny, uploads), uploads, bunny, job };
}

describe("StreamCleanupProcessor", () => {
  it("keeps a video that a lesson still references", async () => {
    const { processor, uploads, bunny, job } = makeProcessor(1);
    await expect(processor.process(job)).resolves.toEqual({ ok: true });
    expect(bunny.deleteVideo).not.toHaveBeenCalled();
    expect(uploads.clearDeletedCloudflareUid).not.toHaveBeenCalled();
  });

  it("deletes an unreferenced video and clears its stored UID", async () => {
    const { processor, uploads, bunny, job } = makeProcessor();
    await expect(processor.process(job)).resolves.toEqual({ ok: true });
    expect(bunny.deleteVideo).toHaveBeenCalledWith("vid-1");
    expect(uploads.clearDeletedCloudflareUid).toHaveBeenCalledWith("vid-1");
  });

  it("fails the job when Bunny is not configured so cleanup can retry", async () => {
    const { processor, uploads, job } = makeProcessor(0, false);
    await expect(processor.process(job)).rejects.toThrow("not configured");
    expect(uploads.clearDeletedCloudflareUid).not.toHaveBeenCalled();
  });

  it("rethrows provider failures so BullMQ retries with backoff", async () => {
    const { processor, bunny, uploads, job } = makeProcessor();
    vi.mocked(bunny.deleteVideo).mockRejectedValue(new Error("503"));
    await expect(processor.process(job)).rejects.toThrow("503");
    expect(uploads.clearDeletedCloudflareUid).not.toHaveBeenCalled();
  });
});
