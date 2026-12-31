import { randomUUID } from "node:crypto";
import { InjectQueue } from "@nestjs/bullmq";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ContactMessageInput, RequestOtpInput } from "@grslearning/shared";
import type { Queue } from "bullmq";
import { firstName } from "../../common/utils/text";
import { certificateVerifyUrl } from "../../common/utils/urls";
import type { Env } from "../../config/env";
import { EMAIL_JOB_RETRY, MAIL_QUEUE } from "../jobs/jobs.constants";
import { escapeHtml, otpCodeBoxHtml, renderEmailLayout } from "./email-layout";
import { EmailTemplatesService } from "./email-templates.service";
import type { MailAttachment, MailJobData } from "./mail-job.types";
import {
  EMAIL_PROVIDER,
  type EmailProvider,
} from "./providers/email-provider";

/** Every retryable, admin-templatable send goes through the `mail` queue
 *  (section 9 of the email-templates plan): a transient provider outage
 *  retries instead of silently dropping the email or failing the request
 *  that triggered it. */
const MAIL_JOB_OPTS = {
  ...EMAIL_JOB_RETRY,
  removeOnComplete: 500,
  removeOnFail: { count: 500 },
};

/** BullMQ rejects a custom job id containing ":" (it collides with the
 *  library's own Redis key namespacing) — join with "|" instead, and strip
 *  any stray colons from the parts themselves just in case. */
function safeJobId(...parts: string[]): string {
  return parts.map((p) => p.replace(/:/g, "_")).join("|");
}

/** The code email says what the code is for. */
const CODE_TEMPLATES: Record<RequestOtpInput["intent"], string> = {
  login: "login_code",
  signup: "signup_code",
  organization: "org_signup_code",
};

@Injectable()
export class EmailService {
  private readonly frontendUrl: string;
  private readonly logger = new Logger(EmailService.name);

  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly mailQueue: Queue<MailJobData>,
    @Inject(EMAIL_PROVIDER) private readonly provider: EmailProvider,
    private readonly templates: EmailTemplatesService,
    private readonly config: ConfigService<Env, true>,
  ) {
    this.frontendUrl = config.get("FRONTEND_URL", { infer: true });
  }

  private enqueue(jobId: string, data: MailJobData, opts: { removeOnComplete?: true } = {}): Promise<unknown> {
    return this.mailQueue.add("send", data, { ...MAIL_JOB_OPTS, ...opts, jobId });
  }

  // ── Queued (deferred, retried, admin-templatable) ─────────────────────────

  async sendWelcome(to: string, name: string): Promise<void> {
    await this.enqueue(safeJobId("welcome", to), {
      key: "welcome",
      to,
      vars: { first_name: firstName(name) },
      ctaHref: `${this.frontendUrl}/courses`,
    });
  }

  /** In-person certificate for someone without an account. The PDF link goes
   *  through the web app's /api proxy, which is always publicly reachable. */
  async sendGuestCertificateIssued(to: string, name: string, courseTitle: string, serial: string): Promise<void> {
    const web = this.frontendUrl.replace(/\/+$/, "");
    await this.enqueue(safeJobId("guest_certificate_issued", serial), {
      key: "guest_certificate_issued",
      to,
      vars: {
        first_name: firstName(name),
        course_title: courseTitle,
        certificate_number: serial,
        pdf_link: `${web}/api/certificates/${encodeURIComponent(serial)}/pdf`,
      },
      ctaHref: certificateVerifyUrl(web, serial),
    });
  }

  /** A notification-event email for someone without an account, so there is
   *  no user to notify in-app. `jobKey` is unique per occurrence. */
  async sendGuestNotice(key: string, to: string, name: string, title: string, body: string, href: string, jobKey: string): Promise<void> {
    await this.enqueue(safeJobId(key, jobKey), {
      key,
      to,
      vars: { first_name: firstName(name), title, body },
      ctaHref: `${this.frontendUrl.replace(/\/+$/, "")}${href}`,
    });
  }

  /** Keyed by the OTP row id so every resend is its own job. Its 3 retries
   *  with 30s+ backoff can outlive the code's TTL — a late delivery of an
   *  expired code is harmless (it just fails verification). */
  async sendLoginCode(
    to: string,
    name: string | null,
    code: string,
    otpId: string,
    expiresMinutes: number,
    intent: RequestOtpInput["intent"],
  ): Promise<void> {
    const key = CODE_TEMPLATES[intent];
    await this.enqueue(safeJobId(key, otpId), {
      key,
      to,
      vars: {
        first_name: name ? firstName(name) : "there",
        expires_minutes: String(expiresMinutes),
      },
      protectedHtml: otpCodeBoxHtml(code),
      protectedText: `Your code: ${code}`,
    }, { removeOnComplete: true }); // no live code left in Redis job history
  }

  async sendPartnerApplicationSubmitted(to: string, name: string): Promise<void> {
    await this.enqueue(safeJobId("partner_application_submitted", to), {
      key: "partner_application_submitted",
      to,
      vars: { first_name: firstName(name) },
      ctaHref: `${this.frontendUrl}/partner`,
    });
  }

  /** Keyed by `applicationId`, not just `to` — unlike the other one-shot
   *  signup emails, the same email can legitimately submit more than once
   *  (resuming after a rejection; see AuthService#resolveInstructorApplicantAccount),
   *  and BullMQ treats a repeated `jobId` as the same job, so keying by
   *  recipient alone would silently drop every resubmission's email after
   *  the first. */
  async sendInstructorApplicationSubmitted(
    to: string,
    name: string,
    applicationId: string,
  ): Promise<void> {
    await this.enqueue(safeJobId("instructor_application_submitted", applicationId), {
      key: "instructor_application_submitted",
      to,
      vars: { first_name: firstName(name) },
      ctaHref: `${this.frontendUrl}/teach`,
    });
  }

  async sendOrgInvite(
    to: string,
    orgName: string,
    role: string,
    token: string,
    title?: string | null,
  ): Promise<void> {
    const link = `${this.frontendUrl}/join/${encodeURIComponent(token)}`;
    await this.enqueue(safeJobId("org_invite", token), {
      key: "org_invite",
      to,
      vars: {
        org_name: orgName,
        role_label: title ?? (role === "ADMIN" ? "an admin" : "a learner"),
        invite_link: link,
      },
      ctaHref: link,
    });
  }

  async sendPartnerMemberInvite(
    to: string,
    partnerName: string,
    courseTitle: string,
    token: string,
  ): Promise<void> {
    const link = `${this.frontendUrl}/join/partner/${encodeURIComponent(token)}`;
    await this.enqueue(safeJobId("partner_member_invite", token), {
      key: "partner_member_invite",
      to,
      vars: {
        partner_name: partnerName,
        course_title: courseTitle,
        invite_link: link,
      },
      ctaHref: link,
    });
  }

  async sendOrgAdminWelcome(to: string, adminName: string, orgName: string): Promise<void> {
    const link = `${this.frontendUrl}/login`;
    await this.enqueue(safeJobId("org_admin_welcome", to), {
      key: "org_admin_welcome",
      to,
      vars: { admin_name: adminName, org_name: orgName, admin_email: to, login_link: link },
      ctaHref: link,
    });
  }

  /**
   * Purchase receipt, with the same PDF the buyer can download from
   * /dashboard/billing attached. Queued like every other email, so a
   * transient provider outage retries instead of losing the receipt.
   */
  async sendReceipt(
    to: string,
    name: string,
    order: { id: string; totalCents: number; currency: string; items: { title: string }[] },
    pdf: Buffer,
  ): Promise<void> {
    const total = `${order.currency} ${(order.totalCents / 100).toFixed(2)}`;
    const attachments: MailAttachment[] = [
      {
        filename: `grslearning-receipt-${order.id}.pdf`,
        contentBase64: pdf.toString("base64"),
        contentType: "application/pdf",
      },
    ];
    await this.enqueue(safeJobId("receipt", order.id), {
      key: "receipt",
      to,
      vars: {
        first_name: firstName(name),
        order_id: order.id,
        items: order.items.map((i) => i.title).join(", "),
        total,
      },
      ctaHref: `${this.frontendUrl}/dashboard`,
      attachments,
    });
  }

  /** Operational alert to the platform's own support inbox (admin toggles).
   *  `key` is one of the `admin_alert_*` registry entries. */
  async sendAdminAlert(
    key: string,
    to: string,
    vars: Record<string, unknown>,
  ): Promise<void> {
    const varsFingerprint = Object.values(vars).join("_");
    await this.enqueue(safeJobId(key, to, varsFingerprint), {
      key,
      to,
      vars,
      ctaHref: `${this.frontendUrl}/admin`,
    });
  }

  /** A message from the public contact form, to the support inbox. Replies go
   *  to the visitor. A random job id, so the same person can write twice. */
  async sendContactMessage(to: string, message: Omit<ContactMessageInput, "trap">): Promise<void> {
    await this.enqueue(safeJobId("contact_message", randomUUID()), {
      key: "contact_message",
      to,
      replyTo: message.email,
      vars: {
        sender_name: message.name,
        sender_email: message.email,
        sender_phone: message.phone || "Not given",
        topic: message.topic,
        message: message.message,
      },
    });
  }

  // ── Direct (already running inside a retrying BullMQ worker) ──────────────

  /** Engagement reminder (marketing automation). Reminders stay on
   *  `AutomationRule.template`, not the EmailTemplate registry — this renders
   *  straight into the shared layout rather than looking up a template key. */
  async sendReminder(
    to: string,
    name: string,
    subject: string,
    opts?: { href?: string; ctaLabel?: string },
  ): Promise<void> {
    const safeSubject = escapeHtml(subject);
    const ctaHref = `${this.frontendUrl}${opts?.href ?? "/dashboard"}`;
    const ctaLabel = opts?.ctaLabel ?? "Continue learning";
    const html = renderEmailLayout({
      headline: safeSubject,
      bodyHtml: `<p style="margin:0">Hi ${escapeHtml(firstName(name))}, ${safeSubject}</p>`,
      ctaLabel,
      ctaHref,
    });
    await this.deliver(to, subject, html, `Hi ${name},\n\n${subject}\n\n${ctaHref}`);
  }

  /** Email fan-out for a Phase 1 in-app notification (order paid, application
   *  decision, payout transition, referral confirmed, ...). `key` is the
   *  NotificationEvent value, which doubles as its EmailTemplate registry key. */
  async sendNotificationEmail(
    key: string,
    to: string,
    name: string,
    title: string,
    body: string,
    href?: string,
  ): Promise<void> {
    const { subject, html, text } = await this.templates.render(
      key,
      { first_name: firstName(name), title, body },
      { ctaHref: `${this.frontendUrl}${href ?? "/dashboard"}` },
    );
    await this.deliver(to, subject, html, text);
  }

  private async deliver(to: string, subject: string, html: string, text: string): Promise<void> {
    try {
      await this.provider.send({ to, subject, html, text });
    } catch (err) {
      this.logger.error("Failed to send email", err as Error);
      throw new Error("Email delivery failed");
    }
  }

  /** "Send test email to myself" from the admin template editor — renders
   *  with the registry's sample data and sends immediately (not queued), so
   *  the admin gets instant feedback rather than waiting on a worker. */
  async sendTestEmail(key: string, to: string): Promise<void> {
    const { subject, html, text } = await this.templates.preview(key);
    await this.deliver(to, `[Test] ${subject}`, html, text);
  }

  /** Called by MailProcessor to actually render + send a queued job. Not
   *  part of the public "sendXxx" surface other modules call. */
  async deliverTemplate(
    key: string,
    to: string,
    vars: Record<string, unknown>,
    opts: { ctaHref?: string; protectedHtml?: string; protectedText?: string; attachments?: MailAttachment[]; replyTo?: string },
  ): Promise<{ subject: string }> {
    const { subject, html, text } = await this.templates.render(key, vars, opts);
    try {
      await this.provider.send({
        to,
        replyTo: opts.replyTo,
        subject,
        html,
        text,
        attachments: opts.attachments?.map((a) => ({
          filename: a.filename,
          content: Buffer.from(a.contentBase64, "base64"),
          contentType: a.contentType,
        })),
      });
    } catch (err) {
      this.logger.error(`Failed to send "${key}" email`, err as Error);
      throw err;
    }
    return { subject };
  }
}
