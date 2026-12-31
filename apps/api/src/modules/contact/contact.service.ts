import { Injectable, Logger } from "@nestjs/common";
import type { ContactMessageInput } from "@grslearning/shared";
import { COMPANY } from "../../common/utils/company";
import { EmailService } from "../email/email.service";
import { ContactRepository } from "./contact.repository";

@Injectable()
export class ContactService {
  private readonly logger = new Logger(ContactService.name);

  constructor(
    private readonly repo: ContactRepository,
    private readonly email: EmailService,
  ) {}

  /** Queues the message for the support inbox. A queueing failure is thrown,
   *  so the visitor is never told a lost message was sent. */
  async submit({ trap, ...message }: ContactMessageInput): Promise<{ ok: true }> {
    if (trap) {
      // Look successful, so the bot has nothing to adapt to.
      this.logger.warn("Contact message dropped by the spam trap");
      return { ok: true };
    }
    const to = (await this.repo.findSupportEmail()) || COMPANY.supportEmail;
    await this.email.sendContactMessage(to, message);
    return { ok: true };
  }
}
