import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { ReminderChannel } from "@prisma/client";
import { Job } from "bullmq";
import { EMAIL_TEMPLATES } from "../email/email-templates.registry";
import { EmailService } from "../email/email.service";
// import { SmsService } from "../email/sms.service"; // SMS reminders are paused.
import { NotificationPreferencesService } from "../notifications/notification-preferences.service";
import { NotificationsService } from "../notifications/notifications.service";
import { NOTIFICATIONS_QUEUE } from "./jobs.constants";
import { NotificationsRepository } from "./notifications.repository";

export interface ReminderJobData {
  userId: string;
  channel: ReminderChannel;
  /** A ReminderTrigger value (marketing automation) or a NotificationEvent
   *  value (Phase 1 transactional/lifecycle events) — plain string so one
   *  worker and one preference table cover both. */
  trigger: string;
  subject: string;
  /** Present only for Phase 1-originated events; reminders leave this unset
   *  and get the plain single-line template they've always had. */
  body?: string;
  href?: string;
  ctaLabel?: string;
  ruleId?: string;
}

/**
 * Sends engagement reminders AND Phase 1's transactional-event emails — one
 * worker for both, since they're the same shape of problem (retry with
 * backoff, respect opt-outs, log what was sent). EMAIL uses the configured
 * EmailService provider. SMS reminder delivery is paused. Delivery
 * is recorded in ReminderLog *after* a successful send, so a send failure
 * throws and BullMQ retries without marking the reminder sent (and without
 * starting its cooldown).
 */
@Processor(NOTIFICATIONS_QUEUE)
export class NotificationsProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationsProcessor.name);

  constructor(
    private readonly repo: NotificationsRepository,
    private readonly email: EmailService,
    // private readonly sms: SmsService,
    private readonly prefs: NotificationPreferencesService,
    private readonly notifications: NotificationsService,
  ) {
    super();
  }

  async process(job: Job<ReminderJobData>): Promise<unknown> {
    if (job.name !== "reminder") return undefined;
    const { userId, channel, trigger, subject, body, href, ctaLabel, ruleId } = job.data;

    // Ignore SMS jobs already queued before SMS reminders were paused.
    if (channel !== "EMAIL") return { ok: false, reason: "SMS reminders paused" };

    const user = await this.repo.findUserForReminder(userId);
    if (!user) return { ok: false, reason: "user gone" };

    // Opt-outs are enforced here rather than in the producer: every reminder
    // or notification email, whatever enqueued it, passes through this worker.
    const wanted = await this.prefs.wantsChannel(userId, trigger, channel);
    if (!wanted) {
      this.logger.log(`reminder skipped (${channel}/${trigger}) — user opted out`);
      return { ok: false, reason: "opted out" };
    }

    // In-app-only event with no email template (jobs queued before such
    // events were filtered out): nothing to send, so don't retry it.
    if (body && !EMAIL_TEMPLATES[trigger]) return { ok: false, reason: "no email template" };

    if (body) {
      await this.email.sendNotificationEmail(trigger, user.email, user.name, subject, body, href);
    } else {
      await this.email.sendReminder(user.email, user.name, subject, { href, ctaLabel });
    }
    // SMS delivery remains paused until the SMS provider and UI are enabled:
    // const sent = await this.sms.send(user.phone, subject);
    // if (!sent) return { ok: false, reason: "no phone number" };

    await this.repo.createReminderLog({ userId, channel, trigger, subject, ruleId });
    this.logger.log(`reminder sent (${channel}/${trigger}) to ${userId}`);
    return { ok: true };
  }
  /** Fires once a job has used up every retry: the email is now truly lost,
   *  not "still retrying". Record it as FAILED so it's visible in the email
   *  log, and alert platform admins about transactional emails (like "You
   *  have a new course"). Automation reminders are only logged: a provider
   *  outage during a large run would otherwise flood the admins. */
  @OnWorkerEvent("failed")
  async onFailed(job: Job<ReminderJobData> | undefined, err?: Error): Promise<void> {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    const { userId, trigger, subject, ruleId } = job.data;
    this.logger.error(`email exhausted retries: trigger=${trigger} user=${userId} (${err?.message ?? job.failedReason})`);
    try {
      await this.repo.createReminderLog({ userId, channel: job.data.channel, trigger, subject, ruleId, status: "FAILED" });
    } catch (e) {
      this.logger.error("Could not record failed email", e as Error);
    }
    // Never alert about a failed alert: that email failing again would loop.
    if (ruleId || trigger === "EMAIL_DELIVERY_FAILED") return;
    try {
      await this.notifications.notifyAdmins({
        event: "EMAIL_DELIVERY_FAILED",
        title: "An email failed to send",
        body: `The "${subject}" email (${trigger}) could not be delivered after ${job.attemptsMade} attempts. Check the email provider's logs and limits.`,
        href: "/admin/marketing",
      });
    } catch (e) {
      this.logger.error("Could not notify admins of a failed email", e as Error);
    }
  }
}
