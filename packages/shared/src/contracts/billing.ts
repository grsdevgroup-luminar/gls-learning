import { z } from "zod";

/** Org subscription plans. Prices are AUD cents; null limits mean unlimited. */
export const BillingInterval = { MONTHLY: "MONTHLY", YEARLY: "YEARLY" } as const;
export type BillingInterval = (typeof BillingInterval)[keyof typeof BillingInterval];

/** Days a lapsed paid plan keeps its limits before falling back to Free. */
export const ORG_PLAN_GRACE_DAYS = 7;
/** Smallest amount the gateways will charge (same as course checkout). */
export const ORG_PLAN_MIN_PRICE_CENTS = 50;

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
});
export type OrgBillingCheckoutInput = z.infer<typeof OrgBillingCheckoutSchema>;

/** POST /organizations/:id/billing/custom-plan-request (org owner). */
export const CUSTOM_PLAN_NOTE_MAX = 1000;
export const RequestCustomPlanSchema = z.object({
  note: z.string().trim().max(CUSTOM_PLAN_NOTE_MAX).optional(),
});
export type RequestCustomPlanInput = z.infer<typeof RequestCustomPlanSchema>;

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
  /** Seats the org asked for when it applied; null when unknown. */
  requestedSeats: number | null;
  /** The owner's open custom plan request, if any. */
  customPlanRequest: { requestedAt: string; note: string | null } | null;
}
