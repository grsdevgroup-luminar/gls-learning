import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { Job } from "bullmq";
import { BunnyStreamClient } from "../media/bunny-stream";
import type { StreamCleanupDeleteJob } from "../media/stream-cleanup.service";
import { UploadRepository } from "../media/upload.repository";
import { STREAM_CLEANUP_QUEUE } from "./jobs.constants";

@Processor(STREAM_CLEANUP_QUEUE)
export class StreamCleanupProcessor extends WorkerHost {
  private readonly logger = new Logger(StreamCleanupProcessor.name);

  constructor(
    private readonly bunny: BunnyStreamClient,
    private readonly uploads: UploadRepository,
  ) {
    super();
  }

  async process(job: Job<StreamCleanupDeleteJob>): Promise<{ ok: true }> {
    if (job.name !== "delete-cf-video") return { ok: true };
    const videoId = job.data.cloudflareUid;

    // A UID may have been reattached while its queued job was waiting.
    if (await this.uploads.countLessonsByCfVideoUid(videoId)) {
      this.logger.warn(`Keeping referenced video ${videoId}`);
      return { ok: true };
    }

    if (!this.bunny.isConfigured()) {
      // Fail so BullMQ retries once credentials are in place.
      throw new Error("Bunny Stream deletion is not configured");
    }

    try {
      await this.bunny.deleteVideo(videoId);
      await this.uploads.clearDeletedCloudflareUid(videoId);
      this.logger.log(`Deleted Bunny Stream video ${videoId}`);
    } catch (err) {
      this.logger.warn(`Video delete failed for ${videoId}: ${(err as Error).message}`);
      throw err;
    }

    return { ok: true };
  }
}
