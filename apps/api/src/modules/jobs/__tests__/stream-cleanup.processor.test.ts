import { describe, expect, it, vi } from "vitest";
import type { ConfigService } from "@nestjs/config";
import type { Job } from "bullmq";
import type { Env } from "../../../config/env";
import type { UploadRepository } from "../../media/upload.repository";
import type { StreamCleanupDeleteJob } from "../../media/stream-cleanup.service";
import { deleteCloudflareStreamVideo } from "../../media/cloudflare-tus";
import { StreamCleanupProcessor } from "../stream-cleanup.processor";

vi.mock("../../media/cloudflare-tus", () => ({
  deleteCloudflareStreamVideo: vi.fn().mockResolvedValue(undefined),
}));

function makeProcessor(references = 0, configured = true) {
  const uploads = {
    countLessonsByCfVideoUid: vi.fn().mockResolvedValue(references),
    clearDeletedCloudflareUid: vi.fn().mockResolvedValue({ count: 1 }),
  } as unknown as UploadRepository;
  const config = {
    get: vi.fn((key: string) =>
      configured ? (key === "CLOUDFLARE_ACCOUNT_ID" ? "account" : "token") : undefined,
    ),
  } as unknown as ConfigService<Env, true>;
  const job = {
    name: "delete-cf-video",
    data: { cloudflareUid: "cf_vid_1" },
  } as Job<StreamCleanupDeleteJob>;
  return { processor: new StreamCleanupProcessor(config, uploads), uploads, job };
}

describe("StreamCleanupProcessor", () => {
  it("keeps a video that a lesson still references", async () => {
    vi.clearAllMocks();
    const { processor, uploads, job } = makeProcessor(1);
    await expect(processor.process(job)).resolves.toEqual({ ok: true });
    expect(deleteCloudflareStreamVideo).not.toHaveBeenCalled();
    expect(uploads.clearDeletedCloudflareUid).not.toHaveBeenCalled();
  });

  it("deletes an unreferenced video and clears its stored UID", async () => {
    vi.clearAllMocks();
    const { processor, uploads, job } = makeProcessor();
    await expect(processor.process(job)).resolves.toEqual({ ok: true });
    expect(deleteCloudflareStreamVideo).toHaveBeenCalledWith("account", "token", "cf_vid_1");
    expect(uploads.clearDeletedCloudflareUid).toHaveBeenCalledWith("cf_vid_1");
  });

  it("fails the job when deletion credentials are missing so cleanup can retry", async () => {
    vi.clearAllMocks();
    const { processor, uploads, job } = makeProcessor(0, false);
    await expect(processor.process(job)).rejects.toThrow("not configured");
    expect(uploads.clearDeletedCloudflareUid).not.toHaveBeenCalled();
  });
});
