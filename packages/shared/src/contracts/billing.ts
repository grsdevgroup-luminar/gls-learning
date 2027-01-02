import { z } from "zod";

/** Org subscription plans. Prices are AUD cents; null limits mean unlimited. */
export const BillingInterval = { MONTHLY: "MONTHLY", YEARLY: "YEARLY" } as const;
export type BillingInterval = (typeof BillingInterval)[keyof typeof BillingInterval];

/** Days a lapsed paid plan keeps its limits before falling back to Free. */
export const ORG_PLAN_GRACE_DAYS = 7;
/** A paid plan can be renewed only in the last this-many days of its period,
 *  so an owner can't prepay by accident (two clicks) or months ahead. */
export const ORG_PLAN_RENEW_WINDOW_DAYS = 30;

/** `from` + 1 or 12 calendar months (UTC), clamped to the month's last day
 *  (31 Jan + 1 month = 28/29 Feb). */
export function addInterval(from: Date, interval: BillingInterval): Date {
  const months = interval === "YEARLY" ? 12 : 1;
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

/** Time zone that organization plan dates are read in (the business runs in
 *  AUD). A plan "paid until 30 Dec" ends at the end of 30 Dec here, and every
 *  screen and email shows plan dates in this zone so they always agree. */
export const PLAN_TIME_ZONE = "Australia/Sydney";

/** Milliseconds PLAN_TIME_ZONE is ahead of UTC at `at`. */
function planZoneOffset(at: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: PLAN_TIME_ZONE, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(at)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(at / 1000) * 1000;
}

/** "YYYY-MM-DD" of a plan date, as seen in PLAN_TIME_ZONE (for date inputs). */
export function planDay(date: Date | string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PLAN_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date(date));
}

/** The last moment of calendar day `day` ("YYYY-MM-DD") in PLAN_TIME_ZONE. */
export function planDayEnd(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d, 23, 59, 59, 999);
  let at = wall - planZoneOffset(wall);
  at = wall - planZoneOffset(at); // settle across a daylight-saving change
  return new Date(at);
}

/** A plan date for people, read in PLAN_TIME_ZONE. */
export function formatPlanDate(
  date: Date | string,
  locale = "en-AU",
  style: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" },
): string {
  return new Date(date).toLocaleDateString(locale, { ...style, timeZone: PLAN_TIME_ZONE });
}

/** When renewing opens for a period ending at `periodEnd`. */
export function renewOpensAt(periodEnd: Date | string): Date {
  return new Date(new Date(periodEnd).getTime() - ORG_PLAN_RENEW_WINDOW_DAYS * 86_400_000);
}

/** Smallest amount the gateways will charge (same as course checkout). */
export const ORG_PLAN_MIN_PRICE_CENTS = 50;
/** `error` of the 409 an admin plan change gets when organizations already use
 *  more than the plan allows; resend with allowOverLimit to go ahead. */
export const PLAN_OVER_LIMIT = "PLAN_OVER_LIMIT";

const limit = (max: number) => z.number().int().min(0).max(max);
const optionalLimit = (max: number) => limit(max).nullable();

export const UpsertOrgPlanSchema = z
  .object({
    code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,79}$/, "Use 2–80 lowercase letters, numbers or dashes."),
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(300).nullable().optional(),
    /** Set to make a custom plan only this organization can see and buy. */
    orgId: z.string().min(1).nullable().optional(),
    active: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
    monthlyPriceCents: limit(100_000_000),
    yearlyPriceCents: optionalLimit(1_000_000_000),
    seatLimit: limit(100_000),
    courseLimit: limit(10_000),
    courseMinutesLimit: limit(10_000_000),
    staffLimit: limit(100),
    storageGbLimit: optionalLimit(1_000_000),
    streamingGbMonthly: optionalLimit(10_000_000),
    uploadMinutesMonthly: optionalLimit(10_000_000),
  })
  .extend({
    /** Save even if organizations on this plan already use more than the new
     *  limits (the API answers PLAN_OVER_LIMIT first). */
    allowOverLimit: z.boolean().optional(),
  })
  .refine((p) => p.monthlyPriceCents === 0 || p.monthlyPriceCents >= ORG_PLAN_MIN_PRICE_CENTS, {
    path: ["monthlyPriceCents"],
    message: "Paid plans must cost at least A$0.50.",
  })
  .refine((p) => p.yearlyPriceCents == null || p.yearlyPriceCents >= ORG_PLAN_MIN_PRICE_CENTS, {
    path: ["yearlyPriceCents"],
    message: "Paid plans must cost at least A$0.50.",
  });
export type UpsertOrgPlanInput = z.infer<typeof UpsertOrgPlanSchema>;

export interface OrgPlanLimitsDto {
  seatLimit: number;
  courseLimit: number;
  courseMinutesLimit: number;
  staffLimit: number;
  storageGbLimit: number | null;
  streamingGbMonthly: number | null;
  uploadMinutesMonthly: number | null;
}

export interface OrgPlanDto extends OrgPlanLimitsDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  orgId: string | null;
  /** Custom plans only: the org it belongs to (admin view). */
  orgName?: string | null;
  isFree: boolean;
  active: boolean;
  sortOrder: number;
  monthlyPriceCents: number;
  yearlyPriceCents: number | null;
  /** Admin view: organizations currently on this plan. */
  orgCount?: number;
}

/** PUT /admin/organizations/:id/plan — e.g. an invoiced custom deal. */
export const AssignOrgPlanSchema = z.object({
  planId: z.string().min(1),
  /** ISO date-time; null = no expiry. Ignored for the Free plan. */
  periodEnd: z.string().datetime().nullable(),
  /** Assign even if the organization already uses more than the plan allows. */
  allowOverLimit: z.boolean().optional(),
});
export type AssignOrgPlanInput = z.infer<typeof AssignOrgPlanSchema>;

/** POST /admin/org-billing/orders/:id/refund — refunds through the gateway;
 *  the unused time it bought is taken back (Free if nothing is left). */
export const RefundOrgSubscriptionSchema = z.object({
  reason: z.string().trim().min(1, "A reason is required.").max(500),
});
export type RefundOrgSubscriptionInput = z.infer<typeof RefundOrgSubscriptionSchema>;

export const OrgBillingCheckoutSchema = z.object({
  planId: z.string().min(1),
  interval: z.nativeEnum(BillingInterval),
  gateway: z.enum(["STRIPE", "PAYPAL", "SSLCOMMERZ"]),
  /** The price the owner was shown; the server refuses (409) any other amount. */
  expectedTotalCents: z.number().int().min(0),
  /** Must be true to buy a plan while on a paid plan with no expiry: the owner
   *  has confirmed that deal ends. The server refuses (409) without it. */
  endNoExpiryPlan: z.boolean().optional(),
  /** Save this card and renew the plan with it at the end of each period, at
   *  up to this price. Card (Stripe) payments only. */
  autoRenew: z.boolean().optional(),
});
export type OrgBillingCheckoutInput = z.infer<typeof OrgBillingCheckoutSchema>;

/** POST /organizations/:id/billing/custom-plan-request (org owner). */
export const CUSTOM_PLAN_NOTE_MAX = 1000;
export const RequestCustomPlanSchema = z.object({
  note: z.string().trim().max(CUSTOM_PLAN_NOTE_MAX).optional(),
  /** One option id per limit (Build a custom plan). Omitted: a note-only request. */
  selection: z
    .object({
      SEATS: z.string().min(1),
      COURSES: z.string().min(1),
      COURSE_MINUTES: z.string().min(1),
      STAFF: z.string().min(1),
      STORAGE_GB: z.string().min(1),
      STREAMING_GB: z.string().min(1),
      UPLOAD_MINUTES: z.string().min(1),
    })
    .optional(),
});
export type RequestCustomPlanInput = z.infer<typeof RequestCustomPlanSchema>;
export type PlanBuildSelection = NonNullable<RequestCustomPlanInput["selection"]>;

/** What the owner picked, as limits and an estimated price (copied when sent,
 *  so later option changes don't alter it). The estimate is for platform admins
 *  only: the organization sees a price once an admin creates its plan. */
export interface CustomPlanRequestDetailsDto extends OrgPlanLimitsDto {
  monthlyPriceCents: number;
  /** null = some pick has no yearly price. */
  yearlyPriceCents: number | null;
}

/** One line for a custom plan request: "50 seats · 10 courses · 600 min video · 5 team users · 50 GB storage · 300 GB streaming/month · 300 min uploads/month". */
export function describeCustomPlanRequest(d: OrgPlanLimitsDto): string {
  const n = (v: number) => v.toLocaleString("en-US");
  const parts = [
    `${n(d.seatLimit)} seats`,
    `${n(d.courseLimit)} courses`,
    `${n(d.courseMinutesLimit)} min video`,
    `${n(d.staffLimit)} team users`,
    `${n(d.storageGbLimit ?? 0)} GB storage`,
  ];
  if (d.streamingGbMonthly != null) parts.push(`${n(d.streamingGbMonthly)} GB streaming/month`);
  if (d.uploadMinutesMonthly != null) parts.push(`${n(d.uploadMinutesMonthly)} min uploads/month`);
  return parts.join(" · ");
}

/** POST /admin/organizations/:id/custom-plan-request/decline */
export const DeclineCustomPlanRequestSchema = z.object({
  reason: z.string().trim().max(CUSTOM_PLAN_NOTE_MAX).optional(),
});
export type DeclineCustomPlanRequestInput = z.infer<typeof DeclineCustomPlanRequestSchema>;

export interface OrgUsageDto {
  seats: number;
  courses: number;
  courseMinutes: number;
  staff: number;
  storageBytes: number;
  /** Estimated, this calendar month. */
  streamingBytes: number;
  uploadMinutesThisMonth: number;
}

export interface OrgBillingOrderDto {
  id: string;
  planName: string;
  interval: BillingInterval | null;
  totalCents: number;
  currency: string;
  gateway: string;
  status: string;
  createdAt: string;
  paidAt: string | null;
  /** Admin view only: true when this payment still has unused time in the current period. */
  current?: boolean;
}

/** Days before the period ends that the "we'll charge your card" notice goes out. */
export const ORG_AUTO_RENEW_NOTICE_DAYS = 7;

/** Automatic renewal as the organization's team sees it. */
export interface OrgAutoRenewDto {
  /** What the next renewal charges: today's price, never above the agreed one. */
  amountCents: number;
  interval: BillingInterval;
  nextChargeAt: string;
  /** e.g. "Visa ending 4242" */
  cardLabel: string;
  cardholderName: string;
  /** GRS Learning has switched automatic charges off for now. */
  paused: boolean;
}

/** GET /organizations/:id/billing (org owner). */
export interface OrgBillingDto {
  plan: OrgPlanDto;
  interval: BillingInterval | null;
  periodStart: string | null;
  /** null = no expiry. */
  periodEnd: string | null;
  /** Past periodEnd but still inside the grace window. */
  inGrace: boolean;
  graceEndsAt: string | null;
  /** Limits currently in force (copied from the plan). */
  limits: OrgPlanLimitsDto;
  usage: OrgUsageDto;
  /** Plans this org can buy (public + its own custom plans), paid only. */
  plans: OrgPlanDto[];
  orders: OrgBillingOrderDto[];
  /** null = automatic renewal is off. */
  autoRenew: OrgAutoRenewDto | null;
  /** Whether it can be turned on at checkout (card payments only). */
  autoRenewAvailable: boolean;
  /** Seats the org asked for when it applied; null when unknown. */
  requestedSeats: number | null;
  /** The owner's open custom plan request, if any (limits only, no estimate). */
  customPlanRequest: { requestedAt: string; note: string | null; details: OrgPlanLimitsDto | null } | null;
  /** Build a custom plan: null until an admin has set up options for every limit. */
  builder: OrgPlanBuilderDto | null;
}

// ── Build a custom plan (request) ─────────────────────────────────────────
/** The limits an owner picks when requesting a custom plan. */
export const OrgPlanOptionKind = {
  SEATS: "SEATS",
  COURSES: "COURSES",
  COURSE_MINUTES: "COURSE_MINUTES",
  STAFF: "STAFF",
  STORAGE_GB: "STORAGE_GB",
  STREAMING_GB: "STREAMING_GB",
  UPLOAD_MINUTES: "UPLOAD_MINUTES",
} as const;
export type OrgPlanOptionKind = (typeof OrgPlanOptionKind)[keyof typeof OrgPlanOptionKind];
export const ORG_PLAN_OPTION_KINDS = Object.values(OrgPlanOptionKind);

/** Largest value per kind: the same caps as an admin-made plan's limits. */
const ORG_PLAN_OPTION_MAX: Record<OrgPlanOptionKind, number> = {
  SEATS: 100_000,
  COURSES: 10_000,
  COURSE_MINUTES: 10_000_000,
  STAFF: 100,
  STORAGE_GB: 1_000_000,
  STREAMING_GB: 10_000_000,
  UPLOAD_MINUTES: 10_000_000,
};

export const UpsertOrgPlanOptionSchema = z
  .object({
    kind: z.nativeEnum(OrgPlanOptionKind),
    value: z.number().int().min(1),
    monthlyPriceCents: limit(100_000_000),
    yearlyPriceCents: optionalLimit(1_000_000_000),
    active: z.boolean().optional(),
  })
  .refine((o) => o.value <= ORG_PLAN_OPTION_MAX[o.kind], { path: ["value"], message: "That value is too large." });
export type UpsertOrgPlanOptionInput = z.infer<typeof UpsertOrgPlanOptionSchema>;

export interface OrgPlanOptionDto {
  id: string;
  kind: OrgPlanOptionKind;
  value: number;
  monthlyPriceCents: number;
  yearlyPriceCents: number | null;
  active: boolean;
}

/** GET /admin/org-plan-options */
export interface OrgPlanOptionsAdminDto {
  options: OrgPlanOptionDto[];
}

/** What the owner picks from on Billing: active options only, never priced. */
export interface OrgPlanBuilderDto {
  options: Pick<OrgPlanOptionDto, "id" | "kind" | "value">[];
}

/** Estimated price of a set of picks: the sum of their prices. Yearly only
 *  when every pick has a yearly price. Stored with the request
 *  for platform admins. */
export function planBuildPrice(
  options: Pick<OrgPlanOptionDto, "monthlyPriceCents" | "yearlyPriceCents">[],
  interval: BillingInterval,
): number | null {
  if (interval === "MONTHLY") return options.reduce((sum, o) => sum + o.monthlyPriceCents, 0);
  if (options.some((o) => o.yearlyPriceCents == null)) return null;
  return options.reduce((sum, o) => sum + o.yearlyPriceCents!, 0);
}
