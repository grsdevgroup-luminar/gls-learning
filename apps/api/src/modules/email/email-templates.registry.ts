/**
 * The catalog of every email GRS Learning can send. Each entry's
 * `defaultSubject`/`defaultBody` is the platform's built-in copy — an admin
 * override in the `EmailTemplate` table replaces it, but this registry is
 * always the fallback, so the feature can never leave an email type broken.
 *
 * To add a new email type: add one entry here, then call
 * `EmailTemplatesService.render(key, vars)` at the trigger site. No schema
 * migration, no admin-UI change — it appears in the admin list automatically.
 */
import { otpCodeBoxHtml } from "./email-layout";

export type EmailTemplateCategory =
  | "auth"
  | "organizations"
  | "delivery_partner"
  | "commerce"
  | "learning"
  | "applications"
  | "payouts"
  | "admin_alerts";

export interface EmailTemplateVariable {
  name: string;
  description: string;
  sample: string;
}

export interface EmailTemplateDefinition {
  key: string;
  label: string;
  category: EmailTemplateCategory;
  description: string;
  defaultSubject: string;
  defaultBody: string;
  ctaLabel?: string;
  variables: EmailTemplateVariable[];
  /** For templates with structural, non-editable content (e.g.
   *  `login_code`'s code box) — sample markup so preview/test-send show it
   *  too, not just the real send. Built with the same helper
   *  (`otpCodeBoxHtml`) the real send uses, just with sample values. */
  sampleProtectedHtml?: string;
}

const v = (name: string, description: string, sample: string): EmailTemplateVariable => ({
  name,
  description,
  sample,
});

/** Every email keyed by a `NotificationEvent` value (schema.prisma) shares the
 *  same shape: the call site already renders the real dynamic values
 *  (amounts, course names, …) into `title`/`body` for the in-app
 *  notification, so the template only wraps that pre-rendered copy rather
 *  than re-exposing every discrete field. Keying by the enum's own string
 *  (rather than inventing separate names) means one identifier covers both
 *  the in-app row and the email override — no translation table to keep in
 *  sync. */
const NOTIFICATION_EVENT_TEMPLATES: {
  key: string;
  label: string;
  category: EmailTemplateCategory;
  description: string;
  /** Matches what the real call site actually puts in `title`/`body` today —
   *  distinct per event so previews and test-sends actually look like the
   *  email that event sends, not a generic placeholder. */
  sampleTitle: string;
  sampleBody: string;
}[] = [
  { key: "ORDER_PAID", label: "Order paid", category: "commerce", description: "Sent when an order transitions to paid, alongside the receipt.", sampleTitle: "Payment confirmed", sampleBody: "Your order for Intro to React is paid — you're enrolled." },
  { key: "ORDER_REFUNDED", label: "Order refunded", category: "commerce", description: "Sent when an admin refunds an order (full or partial).", sampleTitle: "Order refunded", sampleBody: "USD 49.00 store credit added for: Intro to React. Reason: duplicate charge." },
  { key: "CREDIT_GRANTED", label: "Store credit granted", category: "commerce", description: "Sent when an admin manually grants store credit.", sampleTitle: "Store credit added", sampleBody: "USD 25.00 store credit was added to your account." },
  { key: "CERTIFICATE_ISSUED", label: "Certificate issued", category: "commerce", description: "Sent when a student completes a course.", sampleTitle: "Certificate issued", sampleBody: "You completed a course — your certificate is ready." },
  { key: "CERTIFICATE_REVOKED", label: "Certificate revoked", category: "learning", description: "Sent to a learner when GRS Learning revokes their certificate.", sampleTitle: "Certificate revoked", sampleBody: "Your certificate CERT-A8CFDE3AA464 for Intro to React has been revoked and can no longer be verified. If you think this is a mistake, please contact GRS Learning." },
  { key: "CERTIFICATE_RESTORED", label: "Certificate restored", category: "learning", description: "Sent to a learner when GRS Learning restores a revoked certificate.", sampleTitle: "Certificate restored", sampleBody: "Your certificate CERT-A8CFDE3AA464 for Intro to React has been restored. It can be verified again and is back on your dashboard." },
  { key: "QUIZ_REVIEW_COMPLETED", label: "Quiz review completed", category: "learning", description: "Sent to a student when all written answers in a quiz attempt have been reviewed.", sampleTitle: "Your quiz has been reviewed", sampleBody: "Your answers for Introduction Quiz in Intro to React have been reviewed. Open the lesson to see your score and feedback." },
  { key: "INSTRUCTOR_APPLICATION_APPROVED", label: "Instructor application approved", category: "applications", description: "Sent when an admin approves an instructor application.", sampleTitle: "Instructor application approved", sampleBody: "You're approved as an instructor — you can start building courses." },
  { key: "INSTRUCTOR_APPLICATION_REJECTED", label: "Instructor application rejected", category: "applications", description: "Sent when an admin rejects an instructor application.", sampleTitle: "Instructor application update", sampleBody: "Thanks for applying — we're not able to approve your application at this time." },
  { key: "DELIVERY_PARTNER_APPLICATION_APPROVED", label: "Delivery partner application approved", category: "applications", description: "Sent when an admin approves a delivery partner application.", sampleTitle: "Delivery partner application approved", sampleBody: "You're approved as a delivery partner — your referral code is ready." },
  { key: "DELIVERY_PARTNER_APPLICATION_REJECTED", label: "Delivery partner application rejected", category: "applications", description: "Sent when an admin rejects a delivery partner application.", sampleTitle: "Delivery partner application update", sampleBody: "Your delivery partner application was not approved this time." },
  { key: "PAYOUT_REQUESTED", label: "Payout requested", category: "payouts", description: "Sent when an instructor/delivery partner requests a payout.", sampleTitle: "Payout requested", sampleBody: "Your $250.00 payout is pending admin review." },
  { key: "PAYOUT_APPROVED", label: "Payout approved", category: "payouts", description: "Sent when an admin approves a payout request.", sampleTitle: "Payout approved", sampleBody: "Your $250.00 payout was approved and is being processed." },
  { key: "PAYOUT_PAID", label: "Payout paid", category: "payouts", description: "Sent when a payout is marked paid or a Stripe transfer completes.", sampleTitle: "Payout sent", sampleBody: "Your $250.00 payout was sent to your Stripe account." },
  { key: "PAYOUT_REJECTED", label: "Payout rejected", category: "payouts", description: "Sent when an admin rejects a payout request.", sampleTitle: "Payout rejected", sampleBody: "Your $250.00 payout request was rejected: bank details could not be verified." },
  { key: "REFERRAL_CONFIRMED", label: "Referral confirmed", category: "payouts", description: "Sent to a delivery partner when their referral converts.", sampleTitle: "Referral confirmed", sampleBody: "A referral you sent just converted — $15.00 commission pending." },
  { key: "COURSE_DELETED_BY_ADMIN", label: "Course deleted by admin", category: "commerce", description: "Sent to the instructor when an admin deletes a course they own.", sampleTitle: "Course deleted by admin", sampleBody: "An admin deleted your course \"Intro to React\" — reason: Violates content guidelines." },
  { key: "ORG_MEMBER_REMOVED", label: "Removed from organization", category: "organizations", description: "Sent to a member when an org admin removes them.", sampleTitle: "Removed from organization", sampleBody: "You were removed from TechCorp Inc. — reason: No longer with the company." },
  { key: "ORG_SEATS_LOW", label: "Organization seats low or full", category: "organizations", description: "Sent to org admins when a join crosses the 80% or 100% seat threshold.", sampleTitle: "Seats running low", sampleBody: "TechCorp Inc. is nearing its seat limit (16/20 used)." },
  { key: "ORG_COURSE_ASSIGNED", label: "Organization course assigned", category: "organizations", description: "Sent to organization admins when a course is assigned to their organization.", sampleTitle: "Course assigned to your organization", sampleBody: "Intro to React is now available to TechCorp Inc." },
  { key: "ORG_COURSE_UNASSIGNED", label: "Organization course removed", category: "organizations", description: "Sent to organization admins when an assigned course is removed.", sampleTitle: "Course removed from your organization", sampleBody: "Intro to React is no longer assigned to TechCorp Inc." },
  { key: "COURSE_ACCESS_GRANTED", label: "Course access given", category: "learning", description: "Sent to a student when a platform admin gives them access to a course.", sampleTitle: "You have a new course", sampleBody: "You've been given access to \"Intro to React\". It's in your dashboard now." },
  { key: "ORG_COURSE_PUBLISHED", label: "Organization course published", category: "organizations", description: "Sent to the organization's members and to platform admins when an organization admin publishes a course or its changes.", sampleTitle: "New course available", sampleBody: "TechCorp Inc. published \"Intro to React\". It's now in your team courses." },
  { key: "ORG_STATUS_CHANGED", label: "Organization status changed", category: "organizations", description: "Sent to organization admins when their organization's trial, active, or suspension status changes.", sampleTitle: "Organization status updated", sampleBody: "TechCorp Inc. is now active." },
  { key: "ORG_PLAN_CHANGED", label: "Organization plan changed", category: "organizations", description: "Sent to organization owners when their plan is activated, renewed, changed or moved back to Free.", sampleTitle: "Standard plan active", sampleBody: "TechCorp Inc. is on the Standard plan until 23 Jan 2027." },
  { key: "ORG_PLAN_EXPIRING", label: "Organization plan expiring", category: "organizations", description: "Sent to organization owners a few days before a paid plan ends, and when it enters its grace period.", sampleTitle: "Your plan ends soon", sampleBody: "TechCorp Inc.'s Standard plan ends on 23 Jan 2027. Renew to keep your limits." },
  { key: "ORG_PLAN_EXPIRED", label: "Organization plan expired", category: "organizations", description: "Sent to organization owners when an unrenewed plan falls back to the Free plan.", sampleTitle: "Moved to the Free plan", sampleBody: "TechCorp Inc.'s Standard plan was not renewed, so it is now on the Free plan." },
  { key: "ORG_AUTO_RENEW", label: "Organization automatic renewal", category: "organizations", description: "Sent to organization owners and the cardholder when automatic renewal is turned on or off, about 7 days before each automatic payment, and when one fails.", sampleTitle: "Your plan renews soon", sampleBody: "The Standard plan for TechCorp Inc. renews automatically on 23 Jan 2027. We'll charge A$99.00 to the card Visa ending 4242. To stop it, turn off automatic renewal in Billing before then." },
  { key: "ORG_USAGE_LIMIT", label: "Organization usage limit", category: "organizations", description: "Sent to organization owners when video streaming reaches 80% or 100% of the monthly allowance.", sampleTitle: "Streaming allowance used", sampleBody: "TechCorp Inc. has used 100% of this month's video streaming. Upgrade to keep videos playing." },
  { key: "ORG_PAYMENT_ALERT", label: "Organization payment needs attention", category: "admin_alerts", description: "Sent to platform admins when an organization's plan payment needs a person: paid but not applied, a dispute or partial refund at the payment provider, or a refund or lost dispute the provider reported.", sampleTitle: "Subscription payment needs review", sampleBody: "Order ord_123 (A$99.00) was paid but not applied because the organization's plan changed after checkout. Refund it or assign the plan manually." },
  { key: "ORG_CUSTOM_PLAN_REQUESTED", label: "Custom plan requested", category: "admin_alerts", description: "Sent to platform admins when an organization owner requests a custom subscription plan.", sampleTitle: "Custom plan requested", sampleBody: "TechCorp Inc. requested a custom plan: \"We need 40 seats and 10 courses.\" Requested seats: 40." },
  { key: "ORG_CUSTOM_PLAN_READY", label: "Custom plan ready", category: "organizations", description: "Sent to organization owners when a custom plan has been created for them.", sampleTitle: "Your custom plan is ready", sampleBody: "TechCorp Inc. has a new custom plan, \"TechCorp 40\". Open Billing to subscribe." },
  { key: "ORG_CUSTOM_PLAN_DECLINED", label: "Custom plan request declined", category: "organizations", description: "Sent to organization owners when a platform admin declines their custom plan request.", sampleTitle: "Custom plan request update", sampleBody: "We couldn't set up the custom plan TechCorp Inc. requested: 1,000 seats needs a call with our team. You can choose a plan or send a new request from Billing." },
  { key: "ORG_SEATS_CHANGED", label: "Organization seats changed", category: "organizations", description: "Sent to organization admins when GRS Learning increases or decreases their seat count.", sampleTitle: "Seats increased", sampleBody: "TechCorp Inc. now has 25 seats (was 20). 16 are in use." },
  { key: "NAME_CHANGE_REJECTED", label: "Name change request rejected", category: "applications", description: "Sent to an instructor when an admin rejects their display-name change request.", sampleTitle: "Name change request update", sampleBody: "Your requested name doesn't match your verified identity documents." },
  { key: "NAME_CHANGE_REQUESTED", label: "Name change requested", category: "admin_alerts", description: "Sent to admins when an instructor submits a display-name change request.", sampleTitle: "Instructor name change requested", sampleBody: "Priya Nair requested to change their name to \"Priya Sharma\"." },
  { key: "NAME_CHANGE_APPROVED", label: "Name change request approved", category: "applications", description: "Sent to an instructor when an admin approves their display-name change request.", sampleTitle: "Name change approved", sampleBody: "Your name has been updated to \"Priya Sharma\"." },
  { key: "EXPERTISE_CHANGE_REQUESTED", label: "Expertise change requested", category: "admin_alerts", description: "Sent to admins when an instructor submits an expertise change request.", sampleTitle: "Instructor expertise change requested", sampleBody: "Priya Nair requested to change their expertise to \"Data Science\"." },
  { key: "EXPERTISE_CHANGE_APPROVED", label: "Expertise change request approved", category: "applications", description: "Sent to an instructor when an admin approves their expertise change request.", sampleTitle: "Expertise change approved", sampleBody: "Your expertise has been updated to \"Data Science\"." },
  { key: "EXPERTISE_CHANGE_REJECTED", label: "Expertise change request rejected", category: "applications", description: "Sent to an instructor when an admin rejects their expertise change request.", sampleTitle: "Expertise change request update", sampleBody: "Your requested expertise doesn't match your verified credentials." },
  { key: "EMAIL_DELIVERY_FAILED", label: "Email delivery failed", category: "admin_alerts", description: "Sent to admins when a transactional email exhausts every retry.", sampleTitle: "An email failed to send", sampleBody: "The \"login_code\" email to jane@example.com could not be delivered after 3 attempts. Check the email provider configuration." },
  { key: "TABLE_SIZE_WARNING", label: "Notification table size warning", category: "admin_alerts", description: "Sent to admins when the Notification table crosses the size threshold that signals it's time to plan partitioning.", sampleTitle: "Notification table is getting large", sampleBody: "The Notification table has reached 5,000,000 rows — time to plan the partitioning conversion." },
  { key: "INSTRUCTOR_APPLICATION_SUBMITTED", label: "New instructor application", category: "admin_alerts", description: "Sent to admins when a new instructor application is submitted.", sampleTitle: "New instructor application", sampleBody: "Priya Nair applied to become an instructor." },
  { key: "DELIVERY_PARTNER_APPLICATION_SUBMITTED", label: "New delivery partner application", category: "admin_alerts", description: "Sent to admins when a new delivery partner application is submitted.", sampleTitle: "New delivery partner application", sampleBody: "Priya Nair applied to become a delivery partner." },
  { key: "ORG_APPLICATION_SUBMITTED", label: "New organization application", category: "admin_alerts", description: "Sent to admins when someone registers an organization from the signup page.", sampleTitle: "New organization application", sampleBody: "Priya Nair applied to register Acme Corp." },
  { key: "ORG_APPLICATION_RECEIVED", label: "Organization application received", category: "applications", description: "Sent to the applicant right after they register an organization.", sampleTitle: "We've received your organization application", sampleBody: "Thanks for registering Acme Corp. We'll review it and email you as soon as it's approved." },
  { key: "ORG_APPLICATION_REJECTED", label: "Organization application rejected", category: "applications", description: "Sent to the applicant when an admin rejects their organization application.", sampleTitle: "Organization application update", sampleBody: "Your application for Acme Corp was not approved. Reason: missing company details." },
  { key: "COURSE_DELETION_REQUESTED", label: "Course deletion requested", category: "admin_alerts", description: "Sent to admins when an instructor requests deletion of a course they own.", sampleTitle: "Course deletion requested", sampleBody: "An instructor requested deletion of \"Intro to React\" — reason: Content is outdated." },
  { key: "COURSE_DELETION_REQUEST_APPROVED", label: "Course deletion request approved", category: "commerce", description: "Sent to the instructor when an admin approves their course-deletion request.", sampleTitle: "Course deletion approved", sampleBody: "Your request to delete \"Intro to React\" was approved — the course has been removed." },
  { key: "COURSE_DELETION_REQUEST_REJECTED", label: "Course deletion request rejected", category: "commerce", description: "Sent to the instructor when an admin rejects their course-deletion request.", sampleTitle: "Course deletion rejected", sampleBody: "Your request to delete \"Intro to React\" was rejected — reason: Course has active enrollments." },
];

function notificationEventTemplates(): Record<string, EmailTemplateDefinition> {
  return Object.fromEntries(
    NOTIFICATION_EVENT_TEMPLATES.map(({ key, label, category, description, sampleTitle, sampleBody }) => [
      key,
      {
        key,
        label,
        category,
        description,
        defaultSubject: "{{title}}",
        defaultBody: "Hi {{first_name}}, {{body}}",
        ctaLabel: "View details",
        variables: [
          v("first_name", "The recipient's first name", "Priya"),
          v("title", "The event's headline", sampleTitle),
          v("body", "The event's detail line", sampleBody),
        ],
      } satisfies EmailTemplateDefinition,
    ]),
  );
}

export const EMAIL_TEMPLATES: Record<string, EmailTemplateDefinition> = {
  welcome: {
    key: "welcome",
    label: "Welcome email",
    category: "auth",
    description: "Sent right after a student signs up.",
    defaultSubject: "Welcome to GRS Learning 🎉",
    defaultBody:
      "You're now part of the GRS Learning community. Explore thousands of courses and start growing your skills today.",
    ctaLabel: "Browse courses",
    variables: [v("first_name", "The new student's first name", "Priya")],
  },
  guest_certificate_issued: {
    key: "guest_certificate_issued",
    label: "Certificate issued (no account)",
    category: "learning",
    description: "Sent after an in-person class to a learner who has no student account.",
    defaultSubject: "Your certificate for {{course_title}}",
    defaultBody:
      "Hi {{first_name}}, you completed \"{{course_title}}\" and your certificate is ready.\n\nCertificate Number: {{certificate_number}}\n\nDownload the PDF: {{pdf_link}}\n\nAnyone can check the certificate with its number or the button below. You don't need an account. If you'd like to keep it on a dashboard, sign up with this email address and it will be added automatically.",
    ctaLabel: "View and verify certificate",
    variables: [
      v("first_name", "The learner's first name", "Priya"),
      v("course_title", "The course title", "Intro to React"),
      v("certificate_number", "The Certificate Number", "CERT-A8CFDE3AA464"),
      v("pdf_link", "Link to download the certificate PDF", "https://grslearning.com/api/certificates/CERT-A8CFDE3AA464/pdf"),
    ],
  },
  login_code: {
    key: "login_code",
    label: "Sign-in code",
    category: "auth",
    // The code itself is never a template variable: it can't be placed in the
    // subject (persisted to ReminderLog, shown in inbox previews/provider
    // logs) or dropped by an edit — it only ever travels in the protected box.
    description: "Sent when someone signs in — carries the one-time 6-digit code (in a fixed box admins can't edit).",
    defaultSubject: "Your GRS Learning sign-in code",
    defaultBody:
      "Hi {{first_name}}, use the code below to continue to GRS Learning. It expires in {{expires_minutes}} minutes and can only be used once. If you didn't request it, you can safely ignore this email — nobody can sign in without it.",
    variables: [
      v("first_name", "The recipient's first name (\"there\" before signup)", "Priya"),
      v("expires_minutes", "Minutes until the code expires", "10"),
    ],
    sampleProtectedHtml: otpCodeBoxHtml("482913"),
  },
  signup_code: {
    key: "signup_code",
    label: "Signup code",
    category: "auth",
    description: "Sent when someone verifies their email to sign up or apply as an instructor or partner. The 6-digit code sits in a fixed box admins can't edit.",
    defaultSubject: "Your GRS Learning signup code",
    defaultBody:
      "Hi {{first_name}}, use the code below to verify your email and finish signing up to GRS Learning. It expires in {{expires_minutes}} minutes and can only be used once. If you didn't request it, you can safely ignore this email.",
    variables: [
      v("first_name", "The recipient's first name (\"there\" before signup)", "there"),
      v("expires_minutes", "Minutes until the code expires", "10"),
    ],
    sampleProtectedHtml: otpCodeBoxHtml("482913"),
  },
  org_signup_code: {
    key: "org_signup_code",
    label: "Organization signup code",
    category: "organizations",
    description: "Sent when someone verifies their email on the organization signup form. The 6-digit code sits in a fixed box admins can't edit.",
    defaultSubject: "Your organization signup code for GRS Learning",
    defaultBody:
      "Hi {{first_name}}, use the code below to verify your email and submit your organization's application to GRS Learning. It expires in {{expires_minutes}} minutes and can only be used once. If you didn't request it, you can safely ignore this email.",
    variables: [
      v("first_name", "The recipient's first name (\"there\" before signup)", "there"),
      v("expires_minutes", "Minutes until the code expires", "10"),
    ],
    sampleProtectedHtml: otpCodeBoxHtml("482913"),
  },
  org_invite: {
    key: "org_invite",
    label: "Organization invite",
    category: "organizations",
    description: "Sent when an org admin invites someone to join their team.",
    defaultSubject: "You've been invited to {{org_name}} on GRS Learning",
    defaultBody:
      "Your organization has invited you to join their team on GRS Learning as {{role_label}}. Accept to get access to your company's courses. This invitation expires in 7 days.",
    ctaLabel: "Accept invitation",
    variables: [
      v("org_name", "The inviting organization's name", "Acme Corp"),
      v("role_label", "\"an admin\", \"a learner\" or a team user's role name", "a learner"),
      v("invite_link", "The one-time invitation link", "https://grslearning.dev/join/…"),
    ],
  },
  partner_application_submitted: {
    key: "partner_application_submitted",
    label: "Delivery partner application submitted",
    category: "delivery_partner",
    description: "Sent right after a visitor submits a delivery partner application, in place of the generic welcome email.",
    defaultSubject: "We've received your delivery partner application",
    defaultBody:
      "Hi {{first_name}}, thanks for applying to become a GRS Learning delivery partner. We'll review your application and get back to you within 1–2 business days — you'll receive an email as soon as a decision is made.",
    ctaLabel: "View application status",
    variables: [v("first_name", "The applicant's first name", "Priya")],
  },
  instructor_application_submitted: {
    key: "instructor_application_submitted",
    label: "Instructor application submitted",
    category: "applications",
    description: "Sent right after a visitor submits an instructor application, in place of the generic welcome email.",
    defaultSubject: "We've received your instructor application",
    defaultBody:
      "Hi {{first_name}}, thanks for applying to teach on GRS Learning. We'll review your application and get back to you within 1–2 business days — you'll receive an email as soon as a decision is made.",
    ctaLabel: "View application status",
    variables: [v("first_name", "The applicant's first name", "Priya")],
  },
  partner_member_invite: {
    key: "partner_member_invite",
    label: "Delivery partner member invite",
    category: "delivery_partner",
    description: "Sent when a delivery partner invites someone to access one of their assigned courses.",
    defaultSubject: "You've been invited to {{course_title}} on GRS Learning",
    defaultBody:
      "{{partner_name}} has invited you to access {{course_title}} on GRS Learning, free of charge. Accept to start learning. This invitation expires in 7 days.",
    ctaLabel: "Accept invitation",
    variables: [
      v("partner_name", "The inviting delivery partner's name", "James Whitfield"),
      v("course_title", "The course this invite grants access to", "React 18 Mastery"),
      v("invite_link", "The one-time invitation link", "https://grslearning.dev/join/…"),
    ],
  },
  org_admin_welcome: {
    key: "org_admin_welcome",
    label: "Organization admin welcome",
    category: "organizations",
    description: "Sent when a platform admin creates a new organization.",
    defaultSubject: "Your {{org_name}} organization is ready on GRS Learning",
    defaultBody:
      "Hi {{admin_name}}, your organization has been set up on GRS Learning. Sign in with {{admin_email}} — we'll email you a one-time code, no password needed.",
    ctaLabel: "Sign in",
    variables: [
      v("admin_name", "The new org admin's name", "Priya"),
      v("org_name", "The organization's name", "Acme Corp"),
      v("admin_email", "The org admin's login email", "admin@acme.com"),
      v("login_link", "The sign-in page link", "https://grslearning.dev/login"),
    ],
  },
  receipt: {
    key: "receipt",
    label: "Purchase receipt",
    category: "commerce",
    description: "Sent when an order is marked paid, PDF receipt attached.",
    defaultSubject: "Your GRS Learning receipt — {{total}}",
    defaultBody:
      "Thanks for your purchase, {{first_name}}. Order {{order_id}}: {{items}}. Total paid: {{total}}. Your receipt is attached, and your courses are ready in your dashboard.",
    variables: [
      v("first_name", "The buyer's first name", "Priya"),
      v("order_id", "The order id", "ord_123"),
      v("items", "Comma-separated course titles", "Intro to React, Advanced CSS"),
      v("total", "Formatted order total", "USD 49.00"),
    ],
  },
  ...notificationEventTemplates(),
  contact_message: {
    key: "contact_message",
    label: "Contact form message",
    category: "admin_alerts",
    description: "Sent to the support email (Admin → Settings) when someone uses the Contact page. Replying answers the sender.",
    defaultSubject: "{{topic}}: message from {{sender_name}}",
    defaultBody: "{{message}}\n\nName: {{sender_name}}\nEmail: {{sender_email}}\nPhone: {{sender_phone}}\n\nReply to this email to answer {{sender_name}}.",
    variables: [
      v("sender_name", "The sender's name", "Priya Nair"),
      v("sender_email", "The sender's email address", "priya@example.com"),
      v("sender_phone", "The sender's phone number, or \"Not given\"", "Not given"),
      v("topic", "The topic they chose", "Courses and training"),
      v("message", "What they wrote", "Do you run ISO 9001 training for teams?"),
    ],
  },
  admin_alert_new_enrollment: {
    key: "admin_alert_new_enrollment",
    label: "Admin alert — new enrollment",
    category: "admin_alerts",
    description: "Sent to opted-in admins when a student enrolls (if the toggle is on).",
    defaultSubject: "New enrollment: {{course_title}}",
    defaultBody: "{{learner_name}} enrolled in \"{{course_title}}\".",
    variables: [
      v("learner_name", "The enrolling student's name", "Priya"),
      v("course_title", "The course title", "Intro to React"),
    ],
  },
  admin_alert_new_review: {
    key: "admin_alert_new_review",
    label: "Admin alert — new review",
    category: "admin_alerts",
    description: "Sent to opted-in admins when a course review is submitted (if the toggle is on).",
    defaultSubject: "New {{rating}}★ review: {{course_title}}",
    defaultBody:
      "{{author_name}} left a {{rating}}-star review on \"{{course_title}}\". It stays hidden from the storefront until you approve it in Admin → Reviews.",
    variables: [
      v("author_name", "The reviewer's name", "Priya"),
      v("rating", "Star rating, 1-5", "5"),
      v("course_title", "The course title", "Intro to React"),
    ],
  },
  admin_alert_daily_revenue: {
    key: "admin_alert_daily_revenue",
    label: "Admin alert — daily revenue summary",
    category: "admin_alerts",
    description: "Sent to opted-in admins once a day (if the toggle is on).",
    defaultSubject: "Daily summary — {{revenue}} from {{order_count}} orders",
    defaultBody:
      "Date: {{date}}. Revenue: {{revenue}} across {{order_count}} paid order(s). New enrollments: {{enrollments}}. New signups: {{signups}}.",
    variables: [
      v("date", "The summarized date (UTC)", "2026-09-09"),
      v("revenue", "Formatted gross revenue", "$412.00"),
      v("order_count", "Number of paid orders", "9"),
      v("enrollments", "New enrollments that day", "12"),
      v("signups", "New signups that day", "4"),
    ],
  },
};
