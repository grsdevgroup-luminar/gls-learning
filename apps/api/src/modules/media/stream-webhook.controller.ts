import {
  Controller,
  HttpCode,
  Post,
  RawBodyRequest,
  Req,
} from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { SkipThrottle } from "@nestjs/throttler";
import type { Request } from "express";
import { Public } from "../../common/decorators/decorators";
import { MediaService } from "./media.service";

const header = (req: Request, name: string) => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

@ApiTags("media")
@Controller()
export class StreamWebhookController {
  constructor(private readonly media: MediaService) {}

  /** Bunny Stream encoding events. Authenticated by HMAC, not by session. */
  @Public()
  @SkipThrottle()
  @Post("webhooks/bunny-stream")
  @HttpCode(200)
  async bunnyStream(
    @Req() req: RawBodyRequest<Request>,
  ): Promise<{ received: true }> {
    await this.media.handleStreamWebhook(req.rawBody as Buffer, {
      signature: header(req, "x-bunnystream-signature"),
      version: header(req, "x-bunnystream-signature-version"),
      algorithm: header(req, "x-bunnystream-signature-algorithm"),
    });
    return { received: true };
  }
}
