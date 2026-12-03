import { z } from "zod";
import { DeliveryPartnerCampaignScope, DeliveryPartnerStatus, ReferralStatus } from "../enums";
import {
  paginationQuerySchema,
  searchQuerySchema,
  yearMonthSchema,
  type Paginated,
} from "./common.js";
import { countryCodeSchema, emailSchema, passwordSchema } from "./auth.js";
import type { CourseSummaryDto } from "./catalog.js";

export const PARTNER_MAX_CUSTOM_FIELDS = 10;
export const PARTNER_MAX_DOCUMENTS = 5;

export const partnerCustomFieldSchema = z.object({
  label: z.string().trim().min(1).max(60),
  value: z.string().trim().min(1).max(500),
});
export type PartnerCustomField = z.infer<typeof partnerCustomFieldSchema>;

/** Defensive parse for the `customFields` JSON column — salvages individually
 *  valid entries rather than failing the whole read on one bad row. */
export function parsePartnerCustomFields(value: unknown): PartnerCustomField[] {
  const parsed = z.array(partnerCustomFieldSchema).safeParse(value);
  if (parsed.success) return parsed.data;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const one = partnerCustomFieldSchema.safeParse(item);
    return one.success ? [one.data] : [];
  });
}

export const partnerDocumentSchema = z.object({
  title: z.string().trim().min(1).max(80),
  key: z.string(),
  name: z.string(),
  sizeLabel: z.string(),
});
export type PartnerDocument = z.infer<typeof partnerDocumentSchema>;

export function parsePartnerDocuments(value: unknown): PartnerDocument[] {
  const parsed = z.array(partnerDocumentSchema).safeParse(value);
  if (parsed.success) return parsed.data;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const one = partnerDocumentSchema.safeParse(item);
    return one.success ? [one.data] : [];
  });
}

const ApplyDeliveryPartnerSchema = z.object({
  country: countryCodeSchema,
  customFields: z.array(partnerCustomFieldSchema).max(PARTNER_MAX_CUSTOM_FIELDS).default([]),
  // The applicant's requested rate — a starting point for the admin's
  // review, not binding; the admin sets the actual rate on approval.
  expectedCommissionPercent: z.number().min(1, "Commission must be at least 1%").max(50, "Commission cannot exceed 50%").optional(),
});

/** Rejected applicants reuse their account and submit updated application details. */
export const ReapplyDeliveryPartnerSchema = ApplyDeliveryPartnerSchema;
export type ReapplyDeliveryPartnerInput = z.infer<typeof ReapplyDeliveryPartnerSchema>;

/** Creates the account and the delivery-partner application in one step —
 *  applying never requires first creating (or logging into) a student
 *  account. Documents are attached afterward, once the applicant has an
 *  account/application to scope the upload to. */
export const DeliveryPartnerSignupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: emailSchema,
  password: passwordSchema,
}).merge(ApplyDeliveryPartnerSchema);
export type DeliveryPartnerSignupInput = z.infer<typeof DeliveryPartnerSignupSchema>;

export const PARTNER_REJECTION_REASON_MAX_LENGTH = 1000;

export const ReviewPartnerApplicationSchema = z.object({
  status: z.enum([DeliveryPartnerStatus.APPROVED, DeliveryPartnerStatus.REJECTED]),
  commissionPercent: z.number().min(1, "Commission must be at least 1%").max(50, "Commission cannot exceed 50%").optional(),
  note: z.string().max(PARTNER_REJECTION_REASON_MAX_LENGTH, "Rejection reason must be 1,000 characters or fewer").optional(),
}).superRefine((val, ctx) => {
  // A rejection with no reason leaves the applicant with nothing to act on —
  // required here, unlike the approval note, which stays optional context.
  if (val.status === DeliveryPartnerStatus.REJECTED && !val.note?.trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["note"],
      message: "A rejection reason is required",
    });
  }
});
export type ReviewPartnerApplicationInput = z.infer<
  typeof ReviewPartnerApplicationSchema
>;

export const UpdatePartnerSchema = z.object({
  commissionPercent: z.number().min(1, "Commission must be at least 1%").max(50, "Commission cannot exceed 50%").optional(),
  status: z.nativeEnum(DeliveryPartnerStatus).optional(),
});
export type UpdatePartnerInput = z.infer<typeof UpdatePartnerSchema>;

export const AdminDeliveryPartnerApplicationQuerySchema = searchQuerySchema.extend({
  status: z.nativeEnum(DeliveryPartnerStatus).optional(),
});
export type AdminDeliveryPartnerApplicationQuery = z.infer<
  typeof AdminDeliveryPartnerApplicationQuerySchema
>;

export const AdminDeliveryPartnerQuerySchema = searchQuerySchema;
export type AdminDeliveryPartnerQuery = z.infer<typeof AdminDeliveryPartnerQuerySchema>;

export const DeliveryPartnerDto = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  email: z.string(),
  avatar: z.string().nullable().optional(),
  region: z.string(),
  commissionPercent: z.number(),
  status: z.nativeEnum(DeliveryPartnerStatus),
  totalEarningsCents: z.number(),
  pendingEarningsCents: z.number(),
  paidEarningsCents: z.number(),
  referralCount: z.number(),
  createdAt: z.string(),
});
export type DeliveryPartnerDto = z.infer<typeof DeliveryPartnerDto>;

export const DeliveryPartnerReferralDto = z.object({
  id: z.string(),
  orderId: z.string(),
  partnerId: z.string(),
  studentName: z.string(),
  /** All course titles joined with ", " — kept for older clients; prefer courseTitles. */
  courseTitle: z.string(),
  /** Each course in the order, in order-item order. */
  courseTitles: z.array(z.string()),
  orderTotalCents: z.number(),
  /** Currency of orderTotalCents — "USD" on pre-cutover orders. Commission
   *  and reversed amounts are always BASE_CURRENCY (AUD): legacy commission
   *  rows were converted at the cutover. */
  currency: z.string(),
  commissionCents: z.number(),
  // Cumulative amount reversed off commissionCents by refunds — 0 unless the
  // order (or part of it) was refunded after this commission was earned.
  reversedCents: z.number(),
  status: z.nativeEnum(ReferralStatus),
  // The campaign code the buyer checked out with — every referral has one,
  // it's nullable only because the underlying Order column is.
  campaignCode: z.string().nullable(),
  createdAt: z.string(),
});
export type DeliveryPartnerReferralDto = z.infer<typeof DeliveryPartnerReferralDto>;

export interface PartnerDocumentDto extends PartnerDocument {
  url: string;
  /** Inline browser URL for previewable PDFs; the regular url remains a download URL. */
  previewUrl?: string;
}

export interface DeliveryPartnerApplicationDto {
  id: string;
  name: string;
  email: string;
  country: string | null;
  customFields: PartnerCustomField[];
  documents: PartnerDocumentDto[];
  expectedCommissionPercent: number | null;
  status: DeliveryPartnerStatus;
  appliedAt: string;
  reviewedAt: string | null;
  note: string | null;
}

export interface DeliveryPartnerApplicationStatsDto {
  pending: number;
  approved: number;
  rejected: number;
}

// ─── Course assignment + members (see DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md) ──
// Mirrors the Organization/CourseOrgAssignment pattern, but access is
// per-course: a member invited through one course assignment does not get
// access to the partner's other assigned courses.

/** Admin-only — sets the per-course member cap at assignment time. 0 (the
 *  default) = unlimited, same convention as DeliveryPartnerCampaign.usageLimit;
 *  an admin can still set a specific cap, mirroring Organization.seatCount. */
export const AssignPartnerCourseSchema = z.object({
  courseId: z.string(),
  memberCap: z.number().int().min(0).max(1000).default(0),
});
export type AssignPartnerCourseInput = z.infer<typeof AssignPartnerCourseSchema>;

export const UpdatePartnerCourseAssignmentSchema = z.object({
  memberCap: z.number().int().min(0).max(1000),
});
export type UpdatePartnerCourseAssignmentInput = z.infer<
  typeof UpdatePartnerCourseAssignmentSchema
>;

export interface DeliveryPartnerCourseAssignmentDto {
  id: string;
  partnerId: string;
  course: CourseSummaryDto;
  memberCap: number;
  /** Lifetime count of accepted invitations — never decreases, even once a
   *  member is later removed. See DeliveryPartnerCourseAssignment.usedSeats. */
  usedSeats: number;
  /** Lifetime invites sent against this assignment — never decreases either,
   *  but counts every invite sent (not just accepted ones), unlike usedSeats.
   *  See DeliveryPartnerCourseAssignment.totalInvitesSent. */
  totalInvitesSent: number;
  createdAt: string;
}

export const InvitePartnerMemberSchema = z.object({
  email: emailSchema,
});
export type InvitePartnerMemberInput = z.infer<typeof InvitePartnerMemberSchema>;

/** Unlike RemoveOrgMemberSchema, a reason is optional here — captured when
 *  the partner provides one, but removal isn't blocked without it. Added for
 *  admin-visibility parity (see AdminStudentMembershipsDto), not to force a
 *  workflow change on the partner side. */
export const RemovePartnerMemberSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
export type RemovePartnerMemberInput = z.infer<typeof RemovePartnerMemberSchema>;

export interface DeliveryPartnerMemberDto {
  id: string;
  courseAssignmentId: string;
  userId: string | null;
  name: string;
  email: string;
  joinedAt: string;
  /** The assignment's course title — denormalized so a partner-wide member
   *  list (spanning every course assignment) doesn't need a second lookup. */
  courseTitle: string;
}

export interface DeliveryPartnerInvitationDto {
  id: string;
  courseAssignmentId: string;
  email: string;
  expiresAt: string;
  createdAt: string;
  courseTitle: string;
}

/** Public preview shown at the claim link before the visitor signs in. */
export interface PartnerInvitationInfoDto {
  valid: boolean;
  email: string | null;
  courseTitle: string | null;
  partnerName: string | null;
}

/** One course a member has access to via a delivery partner — powers the
 *  "From your delivery partners" section on the student's main dashboard. */
export interface PartnerGrantedCourseDto {
  courseAssignmentId: string;
  partnerName: string;
  course: CourseSummaryDto;
  joinedAt: string;
  /** Mirrors Organization's accessLocked, simplified — delivery partner has
   *  no grace-period concept, so this is just "is the partner currently
   *  suspended." A member's access pauses along with their partner's. */
  partnerSuspended: boolean;
}

// ─── Campaigns (admin-created, discount + commission at checkout) ──────────
// GLOBAL (default) applies to every course; SPECIFIC scopes the campaign to
// `courseIds` — independent of the course-assignment feature (which courses
// a partner may distribute to invited members). At most one active campaign
// with an overlapping date range per partner, enforced in the service layer.
// The sole delivery-partner commission attribution mechanism — see
// docs/FEATURE_FLOWS.md §5.2.

const campaignScopeRefinement = (v: { scope?: DeliveryPartnerCampaignScope; courseIds?: string[] }) =>
  v.scope !== "SPECIFIC" || (v.courseIds && v.courseIds.length > 0);

export const CreatePartnerCampaignSchema = z
  .object({
    discountPercent: z.number().min(1, "Discount must be at least 1%").max(100, "Discount cannot exceed 100%"),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    /** 0 (or omitted) = unlimited. Counts paid orders only — see
     *  DeliveryPartnerCampaign.usageLimit in schema.prisma. */
    usageLimit: z.number().int().min(0).max(1_000_000).default(0),
    scope: z.nativeEnum(DeliveryPartnerCampaignScope).default("GLOBAL"),
    /** Required + non-empty when scope is SPECIFIC; ignored otherwise. */
    courseIds: z.array(z.string().min(1)).optional(),
  })
  .refine((v) => v.endDate > v.startDate, {
    message: "End date must be after the start date",
    path: ["endDate"],
  })
  .refine(campaignScopeRefinement, {
    message: "Select at least one course for a course-specific campaign",
    path: ["courseIds"],
  });
export type CreatePartnerCampaignInput = z.infer<typeof CreatePartnerCampaignSchema>;

export const UpdatePartnerCampaignSchema = z
  .object({
    discountPercent: z.number().min(1).max(100).optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    usageLimit: z.number().int().min(0).max(1_000_000).optional(),
    active: z.boolean().optional(),
    scope: z.nativeEnum(DeliveryPartnerCampaignScope).optional(),
    courseIds: z.array(z.string().min(1)).optional(),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate > v.startDate, {
    message: "End date must be after the start date",
    path: ["endDate"],
  })
  .refine(
    (v) => v.scope === undefined || campaignScopeRefinement(v),
    {
      message: "Select at least one course for a course-specific campaign",
      path: ["courseIds"],
    },
  );
export type UpdatePartnerCampaignInput = z.infer<typeof UpdatePartnerCampaignSchema>;

export interface DeliveryPartnerCampaignDto {
  id: string;
  partnerId: string;
  code: string;
  discountPercent: number;
  startDate: string;
  endDate: string;
  active: boolean;
  usageLimit: number;
  usageCount: number;
  status: "disabled" | "scheduled" | "expired" | "limit-reached" | "active";
  scope: DeliveryPartnerCampaignScope;
  courseIds: string[];
  /** Titles for `courseIds`, so the admin UI doesn't need a second round-trip. */
  courses: { id: string; title: string }[];
  createdAt: string;
}

// ── partner commission history ──────────────────────────────────────────────

/**
 * What a commission means to the partner, derived from the referral and its order:
 *  - PENDING     checkout started or payment being confirmed; nothing earned yet
 *  - EARNED      confirmed, waiting to be paid out
 *  - PAID_OUT    covered by a completed payout
 *  - REVERSED    a refund took back some or all of an earned commission
 *  - NOT_EARNED  the order was abandoned, refunded before payment, or a duplicate
 * A partly refunded commission keeps EARNED / PAID_OUT and shows `reversedCents`.
 */
export const PARTNER_COMMISSION_STATUSES = ["PENDING", "EARNED", "PAID_OUT", "REVERSED", "NOT_EARNED"] as const;
export type PartnerCommissionStatus = (typeof PARTNER_COMMISSION_STATUSES)[number];

/** GET /me/delivery-partner/commissions — newest first. `month` is the UTC
 *  month the referral was made (checkout). */
export const partnerCommissionsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(PARTNER_COMMISSION_STATUSES).optional(),
  campaignCode: z.string().trim().min(1).max(64).optional(),
  month: yearMonthSchema.optional(),
});
export type PartnerCommissionsQuery = z.infer<typeof partnerCommissionsQuerySchema>;

/** One referred order. Money is AUD cents (legacy USD orders converted). */
export interface PartnerCommissionDto {
  id: string;
  orderId: string;
  /** When the buyer checked out with the code (ISO). */
  date: string;
  /** When the order was paid, if it was. */
  paidAt: string | null;
  studentName: string;
  courseTitles: string[];
  campaignCode: string | null;
  orderTotalCents: number;
  /** Rate applied to this order. */
  ratePercent: number | null;
  /** True when the rate was worked out from the amounts (older rows did not record it). */
  rateIsDerived: boolean;
  commissionCents: number;
  reversedCents: number;
  /** When a refund last reduced this commission. */
  reversedAt: string | null;
  /** What this order currently contributes to lifetime earnings. */
  netCents: number;
  status: PartnerCommissionStatus;
}

export interface PartnerCommissionTotalsDto {
  count: number;
  /** Commission on confirmed orders, before refunds. */
  earnedCents: number;
  reversedCents: number;
  netCents: number;
  /** Commission on orders not yet paid/confirmed (not counted in earned). */
  pendingCents: number;
}

export interface PartnerCommissionsPageDto extends Paginated<PartnerCommissionDto> {
  totals: PartnerCommissionTotalsDto;
}

/** Lifetime results for one campaign code. */
export interface PartnerCampaignPerformanceDto {
  campaignId: string;
  code: string;
  discountPercent: number;
  startDate: string;
  endDate: string;
  active: boolean;
  /** Confirmed (paid) orders. */
  sales: number;
  /** What buyers paid on those orders, less refunds (AUD cents). */
  revenueCents: number;
  /** Net commission after refunds. */
  commissionCents: number;
  reversedCents: number;
  pendingCount: number;
}
