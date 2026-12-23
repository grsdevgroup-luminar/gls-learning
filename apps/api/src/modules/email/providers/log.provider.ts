import { Injectable, Logger } from "@nestjs/common";
import type {
  EmailProvider,
  SendEmailInput,
  SendEmailResult,
} from "./email-provider";

/**
 * No-op adapter used when `EMAIL_DRIVER=log` or when running without
 * provider credentials (dev, CI). Logs the outbound envelope instead of
 * sending, so template call-sites still exercise their code paths.
 */
@Injectable()
export class LogProvider implements EmailProvider {
  private readonly logger = new Logger("EmailProvider:log");

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    const to = Array.isArray(input.to) ? input.to.join(", ") : input.to;
    // Outside production, print the text body too so local sign-in codes are
    // readable. Never in production: it would put live one-time codes in logs.
    const body = process.env.NODE_ENV === "production" ? "" : ` text=${JSON.stringify(input.text ?? "")}`;
    this.logger.log(`[DEV EMAIL] to=${to} subject=${JSON.stringify(input.subject)}${body}`);
    return { id: undefined };
  }
}
