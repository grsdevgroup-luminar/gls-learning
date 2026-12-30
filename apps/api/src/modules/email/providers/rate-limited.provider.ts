import type { EmailProvider, SendEmailInput, SendEmailResult } from "./email-provider";

/**
 * Spaces every outgoing email evenly so this API never sends faster than
 * `perSecond`, whichever queue (mail, notifications, automations) or request
 * the send comes from. Email services reject bursts over their API limit
 * (Resend's default is a few requests a second) with "Too many requests";
 * before this, a bulk action like granting a course to 17 students sent
 * them all at once and some were dropped after their retries also collided.
 *
 * Sends wait their turn instead of being refused, so nothing is lost. The
 * limit is per API process; with more than one instance, set
 * EMAIL_MAX_PER_SECOND to the provider limit divided by the instance count.
 */
export class RateLimitedEmailProvider implements EmailProvider {
  private nextSlot = 0;
  private readonly gapMs: number;

  constructor(
    private readonly inner: EmailProvider,
    perSecond: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  ) {
    this.gapMs = Math.ceil(1000 / Math.max(1, perSecond));
  }

  async send(input: SendEmailInput): Promise<SendEmailResult> {
    // Reserve the next free slot synchronously, so concurrent callers each
    // get their own slot instead of all seeing the same "now".
    const slot = Math.max(this.now(), this.nextSlot);
    this.nextSlot = slot + this.gapMs;
    const wait = slot - this.now();
    if (wait > 0) await this.sleep(wait);
    return this.inner.send(input);
  }
}
