import { Injectable } from "@nestjs/common";
import { Prisma, DeliveryPartnerStatus } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_SUMMARY_INCLUDE } from "../courses/course.mapper";
import type { Db } from "../../common/types";
import { commissionSelect } from "./partner-commissions";

const COURSE_ASSIGNMENT_INCLUDE = {
  course: { include: COURSE_SUMMARY_INCLUDE },
} satisfies Prisma.DeliveryPartnerCourseAssignmentInclude;

export type CourseAssignmentRow = Prisma.DeliveryPartnerCourseAssignmentGetPayload<{
  include: typeof COURSE_ASSIGNMENT_INCLUDE;
}>;

export const partnerSelect = {
  id: true,
  userId: true,
  commissionPercent: true,
  region: true,
  status: true,
  totalEarningsCents: true,
  pendingEarningsCents: true,
  paidEarningsCents: true,
  referralCount: true,
  createdAt: true,
  user: { select: { name: true, email: true, avatar: true, avatarKey: true } },
} satisfies Prisma.DeliveryPartnerSelect;

export type DeliveryPartnerRow = Prisma.DeliveryPartnerGetPayload<{
  select: typeof partnerSelect;
}>;

const CAMPAIGN_COURSES_INCLUDE = {
  campaignCourses: { include: { course: { select: { id: true, title: true } } } },
} satisfies Prisma.DeliveryPartnerCampaignInclude;

export type CampaignRow = Prisma.DeliveryPartnerCampaignGetPayload<{
  include: typeof CAMPAIGN_COURSES_INCLUDE;
}>;

export type CampaignWithPartnerRow = Prisma.DeliveryPartnerCampaignGetPayload<{
  include: { partner: { include: { user: { select: { name: true } } } } } & typeof CAMPAIGN_COURSES_INCLUDE;
}>;

@Injectable()
export class DeliveryPartnerRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findUserByIdOrThrow(userId: string) {
    return this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
  }

  findPendingApplicationByUser(userId: string) {
    return this.prisma.deliveryPartnerApplication.findFirst({
      where: { userId, status: "PENDING" },
    });
  }

  /** Most recent application regardless of status — lets `me()` reflect a
   *  pending or rejected application before any DeliveryPartner row exists (that
   *  row is only created on approval). */
  /** One open role application per account: a pending instructor
   *  application blocks reapplying as a delivery partner until reviewed. */
  findPendingInstructorApplication(userId: string, tx?: Db) {
    return this.db(tx).instructorApplication.findFirst({
      where: { userId, status: "PENDING" },
      select: { id: true },
    });
  }

  findLatestApplicationByUser(userId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerApplication.findFirst({
      where: { userId },
      orderBy: [{ appliedAt: "desc" }, { id: "desc" }],
    });
  }

  findLatestApprovedApplicationByUser(userId: string) {
    return this.prisma.deliveryPartnerApplication.findFirst({
      where: { userId, status: "APPROVED" },
      orderBy: [{ appliedAt: "desc" }, { id: "desc" }],
      select: { country: true },
    });
  }

  createApplication(
    data: Prisma.DeliveryPartnerApplicationUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).deliveryPartnerApplication.create({ data });
  }

  findApplicationsPage(
    where: Prisma.DeliveryPartnerApplicationWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.deliveryPartnerApplication.findMany({
        where,
        orderBy: { appliedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.deliveryPartnerApplication.count({ where }),
    ]);
  }

  applicationStatusCounts() {
    return this.prisma.$transaction([
      this.prisma.deliveryPartnerApplication.count({ where: { status: "PENDING" } }),
      this.prisma.deliveryPartnerApplication.count({ where: { status: "APPROVED" } }),
      this.prisma.deliveryPartnerApplication.count({ where: { status: "REJECTED" } }),
    ]);
  }

  findApplicationById(appId: string) {
    return this.prisma.deliveryPartnerApplication.findUnique({
      where: { id: appId },
    });
  }

  runTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, options?: { isolationLevel: Prisma.TransactionIsolationLevel }) {
    return this.prisma.$transaction(fn, options);
  }

  updateApplication(
    appId: string,
    data: Prisma.DeliveryPartnerApplicationUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).deliveryPartnerApplication.update({
      where: { id: appId },
      data,
    });
  }

  updateUserRole(
    userId: string,
    role: Prisma.UserUpdateInput["role"],
    tx?: Db,
  ) {
    return this.db(tx).user.update({
      where: { id: userId },
      data: { role },
    });
  }

  upsertDeliveryPartner(userId: string, commissionPercent: number, region: string, tx?: Db) {
    return this.db(tx).deliveryPartner.upsert({
      where: { userId },
      update: { status: "APPROVED" },
      create: {
        userId,
        status: "APPROVED",
        commissionPercent,
        region,
      },
    });
  }

  findPartnerByUserId(userId: string) {
    return this.prisma.deliveryPartner.findUnique({
      where: { userId },
      select: partnerSelect,
    });
  }

  findPartnerIdByUserId(userId: string) {
    return this.prisma.deliveryPartner.findUnique({
      where: { userId },
      select: { id: true },
    });
  }

  findReferralsByPartner(partnerId: string) {
    return this.prisma.deliveryPartnerReferral.findMany({
      where: { partnerId },
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          include: { user: { select: { name: true } }, items: true },
        },
      },
    });
  }

  // ── commission history ──────────────────────────────────────────────────
  findCommissionsPage(where: Prisma.DeliveryPartnerReferralWhereInput, skip: number, take: number) {
    return this.prisma.$transaction([
      this.prisma.deliveryPartnerReferral.findMany({
        where,
        select: commissionSelect,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take,
      }),
      this.prisma.deliveryPartnerReferral.count({ where }),
    ]);
  }

  /** Every matching commission, for totals, monthly and campaign summaries. */
  findAllCommissions(where: Prisma.DeliveryPartnerReferralWhereInput) {
    return this.prisma.deliveryPartnerReferral.findMany({ where, select: commissionSelect });
  }

  findCampaignSummaries(partnerId: string) {
    return this.prisma.deliveryPartnerCampaign.findMany({
      where: { partnerId },
      select: { id: true, code: true, discountPercent: true, startDate: true, endDate: true, active: true },
    });
  }

  findPartnersPage(
    where: Prisma.DeliveryPartnerWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.deliveryPartner.findMany({
        where,
        select: partnerSelect,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.deliveryPartner.count({ where }),
    ]);
  }

  updatePartner(partnerId: string, data: Prisma.DeliveryPartnerUpdateInput) {
    return this.prisma.deliveryPartner.update({
      where: { id: partnerId },
      data,
      select: partnerSelect,
    });
  }

  findOrderTotalById(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      select: { totalCents: true },
    });
  }

  findReferralByOrderId(orderId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerReferral.findUnique({
      where: { orderId },
      include: {
        partner: { select: { userId: true } },
        order: { select: { campaignId: true } },
      },
    });
  }

  /** Attaches a campaign-driven referral to an order — the only referral
   *  path. Usage count is *not* incremented here — see confirmReferralTx,
   *  which only counts a campaign redemption once the order is actually paid,
   *  so an abandoned cart never consumes a capped campaign's seats. */
  createPendingReferralTx(
    partnerId: string,
    orderId: string,
    commissionCents: number,
    campaignId: string,
    campaignCode: string,
    commissionPercent: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.deliveryPartnerReferral.create({
        data: { partnerId, orderId, commissionCents, commissionPercent, status: "PENDING" },
      }),
      this.prisma.deliveryPartner.update({
        where: { id: partnerId },
        data: { referralCount: { increment: 1 } },
      }),
      // Stamp the order so reporting can join on partnerId/campaignId without
      // going through the referral table.
      this.prisma.order.update({
        where: { id: orderId },
        data: { partnerId, campaignId, campaignCode },
      }),
    ]);
  }

  updateApplicationDocuments(applicationId: string, documents: Prisma.InputJsonValue) {
    return this.prisma.deliveryPartnerApplication.update({
      where: { id: applicationId },
      data: { documents },
    });
  }

  /** `campaignId` is passed when this order's referral came from a campaign
   *  code — a paid order is the only thing that should ever consume a
   *  capped campaign's usageLimit (an abandoned cart must not). */
  /** Returns false (and writes nothing) when the referral is no longer
   *  PENDING — the conditional status flip makes a concurrent or repeated
   *  confirm credit the partner exactly once. */
  confirmReferralTx(
    orderId: string,
    partnerId: string,
    commissionCents: number,
    campaignId?: string | null,
    outerTx?: Db,
  ): Promise<boolean> {
    const run = async (tx: Db) => {
      const { count } = await tx.deliveryPartnerReferral.updateMany({
        where: { orderId, status: "PENDING" },
        data: { status: "CONFIRMED" },
      });
      if (count === 0) return false;
      await tx.deliveryPartner.update({
        where: { id: partnerId },
        data: {
          pendingEarningsCents: { increment: commissionCents },
          totalEarningsCents: { increment: commissionCents },
        },
      });
      if (campaignId) {
        await tx.deliveryPartnerCampaign.update({
          where: { id: campaignId },
          data: { usageCount: { increment: 1 } },
        });
      }
      return true;
    };
    // Inside the caller's transaction (order fulfilment) when given one, so
    // the order and its commission are committed or rolled back together.
    return outerTx ? run(outerTx) : this.prisma.$transaction((tx) => run(tx));
  }

  /** Closes a referral that never earned anything (its order was settled as a
   *  duplicate payment). No balance changes: an unconfirmed referral was
   *  never credited. Mirrors how a refund closes a PENDING referral. */
  closePendingReferral(orderId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerReferral.updateMany({
      where: { orderId, status: "PENDING" },
      data: { status: "REVERSED" },
    });
  }

  // ── campaigns (admin-created; see docs/FEATURE_FLOWS.md §5.2) ────────────

  findCampaignsForPartner(partnerId: string) {
    return this.prisma.deliveryPartnerCampaign.findMany({
      where: { partnerId },
      include: CAMPAIGN_COURSES_INCLUDE,
      orderBy: { createdAt: "desc" },
    });
  }

  findCampaignById(id: string) {
    return this.prisma.deliveryPartnerCampaign.findUnique({
      where: { id },
      include: CAMPAIGN_COURSES_INCLUDE,
    });
  }

  /** Checkout-time lookup — includes the partner so the caller can check
   *  approval status and read the partner's name/commissionPercent in one
   *  round trip, plus the SPECIFIC-scope course ids for eligibility checks. */
  findCampaignByCode(code: string) {
    return this.prisma.deliveryPartnerCampaign.findUnique({
      where: { code },
      include: {
        partner: { include: { user: { select: { name: true } } } },
        ...CAMPAIGN_COURSES_INCLUDE,
      },
    });
  }

  createCampaign(
    partnerId: string,
    code: string,
    data: {
      discountPercent: number;
      startDate: Date;
      endDate: Date;
      usageLimit: number;
      scope: Prisma.DeliveryPartnerCampaignCreateInput["scope"];
      courseIds: string[];
    },
  ) {
    const { courseIds, ...rest } = data;
    return this.prisma.deliveryPartnerCampaign.create({
      data: {
        partnerId,
        code,
        ...rest,
        campaignCourses: { create: courseIds.map((courseId) => ({ courseId })) },
      },
      include: CAMPAIGN_COURSES_INCLUDE,
    });
  }

  /** `courseIds`, when present, replaces the full SPECIFIC-scope set —
   *  callers pass it whenever the caller sent courseIds at all (including an
   *  empty array when flipping back to GLOBAL). */
  updateCampaign(
    id: string,
    data: Prisma.DeliveryPartnerCampaignUpdateInput,
    courseIds?: string[],
  ) {
    return this.prisma.deliveryPartnerCampaign.update({
      where: { id },
      data: {
        ...data,
        ...(courseIds !== undefined
          ? { campaignCourses: { deleteMany: {}, create: courseIds.map((courseId) => ({ courseId })) } }
          : {}),
      },
      include: CAMPAIGN_COURSES_INCLUDE,
    });
  }

  deleteCampaign(id: string) {
    return this.prisma.deliveryPartnerCampaign.delete({ where: { id } });
  }

  // ── course assignment (admin-only; see DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §3) ──

  findPartnerById(partnerId: string, tx?: Db) {
    return this.db(tx).deliveryPartner.findUnique({ where: { id: partnerId } });
  }

  /** Precondition check for assignment — mirrors OrganizationsRepository's
   *  identically-named method: a course must be Published before it can be
   *  handed to any partner/org. */
  findCourseStatus(courseId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: { status: true, archivedAt: true, ownerOrgId: true },
    });
  }

  /** Validates a SPECIFIC-scope campaign's course selection — every id must
   *  exist and be PUBLISHED, independent of partner course-assignment. */
  countPublishedCourses(courseIds: string[]) {
    return this.prisma.course.count({
      where: { id: { in: courseIds }, status: "PUBLISHED", archivedAt: null },
    });
  }

  findCourseAssignment(courseId: string, partnerId: string) {
    return this.prisma.deliveryPartnerCourseAssignment.findUnique({
      where: { courseId_partnerId: { courseId, partnerId } },
    });
  }

  createCourseAssignment(courseId: string, partnerId: string, memberCap: number) {
    return this.prisma.deliveryPartnerCourseAssignment.create({
      data: { courseId, partnerId, memberCap },
      include: COURSE_ASSIGNMENT_INCLUDE,
    });
  }

  updateCourseAssignmentCap(id: string, memberCap: number) {
    return this.prisma.deliveryPartnerCourseAssignment.update({
      where: { id },
      data: { memberCap },
      include: COURSE_ASSIGNMENT_INCLUDE,
    });
  }

  deleteCourseAssignment(id: string) {
    return this.prisma.deliveryPartnerCourseAssignment.delete({ where: { id } });
  }

  findCourseAssignmentsForPartner(partnerId: string) {
    return this.prisma.deliveryPartnerCourseAssignment.findMany({
      where: { partnerId },
      include: COURSE_ASSIGNMENT_INCLUDE,
      orderBy: { createdAt: "desc" },
    });
  }

  findCourseAssignmentById(id: string, tx?: Db) {
    return this.db(tx).deliveryPartnerCourseAssignment.findUnique({
      where: { id },
      include: COURSE_ASSIGNMENT_INCLUDE,
    });
  }

  /// One-way — usedSeats never decrements (see DeliveryPartnerService.removeMember).
  incrementUsedSeats(assignmentId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerCourseAssignment.update({
      where: { id: assignmentId },
      data: { usedSeats: { increment: 1 } },
    });
  }

  // ── members + invitations (partner-authenticated; per course assignment) ──

  createInvitation(data: Prisma.DeliveryPartnerInvitationUncheckedCreateInput, tx?: Db) {
    return this.db(tx).deliveryPartnerInvitation.create({ data });
  }

  /** Lifetime counter — incremented alongside createInvitation, in the same
   *  transaction, and never decremented anywhere. */
  incrementTotalInvitesSent(assignmentId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerCourseAssignment.update({
      where: { id: assignmentId },
      data: { totalInvitesSent: { increment: 1 } },
    });
  }

  /** An open (unclaimed, undeclined, unexpired) invitation for this email on
   *  this course assignment — used to reject a duplicate invite before
   *  creating another one. */
  findPendingInvitation(courseAssignmentId: string, email: string, tx?: Db) {
    return this.db(tx).deliveryPartnerInvitation.findFirst({
      where: { courseAssignmentId, email, claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
    });
  }

  /** An active (non-removed) member with this email on this course
   *  assignment — used alongside findPendingInvitation so inviting someone
   *  already on the roster is rejected the same way as re-inviting a
   *  pending one. */
  findActiveMemberByEmail(courseAssignmentId: string, email: string, tx?: Db) {
    return this.db(tx).deliveryPartnerMember.findFirst({
      where: { courseAssignmentId, email, removedAt: null },
    });
  }

  /** Public claim-page lookup — includes just enough to render the preview
   *  (course title, partner name) without exposing anything else. */
  findInvitationByToken(token: string) {
    return this.prisma.deliveryPartnerInvitation.findUnique({
      where: { token },
      include: {
        courseAssignment: {
          include: {
            course: { select: { title: true } },
            partner: { include: { user: { select: { name: true } } } },
          },
        },
      },
    });
  }

  findInvitationByTokenPlain(token: string, tx?: Db) {
    return this.db(tx).deliveryPartnerInvitation.findUnique({ where: { token } });
  }

  markInvitationClaimed(token: string, tx?: Db) {
    return this.db(tx).deliveryPartnerInvitation.update({
      where: { token },
      data: { claimedAt: new Date() },
    });
  }

  markInvitationDeclined(token: string, tx?: Db) {
    return this.db(tx).deliveryPartnerInvitation.update({
      where: { token },
      data: { declinedAt: new Date() },
    });
  }

  findActiveInvitationsForAssignment(courseAssignmentId: string) {
    return this.prisma.deliveryPartnerInvitation.findMany({
      where: {
        courseAssignmentId,
        claimedAt: null,
        declinedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  /** Same shape as findActiveInvitationsForAssignment, but across every
   *  course assignment the partner holds — powers the partner-wide "direct
   *  invites" list instead of the per-course dialog. */
  findInvitationsForPartner(partnerId: string) {
    return this.prisma.deliveryPartnerInvitation.findMany({
      where: {
        claimedAt: null,
        declinedAt: null,
        expiresAt: { gt: new Date() },
        courseAssignment: { partnerId },
      },
      orderBy: { createdAt: "desc" },
      include: { courseAssignment: { include: { course: { select: { title: true } } } } },
    });
  }

  findInvitationById(inviteId: string) {
    return this.prisma.deliveryPartnerInvitation.findUnique({ where: { id: inviteId } });
  }

  deleteInvitation(inviteId: string) {
    return this.prisma.deliveryPartnerInvitation.delete({ where: { id: inviteId } });
  }

  /** Not a Prisma `upsert` — see OrganizationsRepository.upsertOrgMember's
   *  identical note: the unique key is now a partial index (active rows
   *  only), which Prisma's generated compound-unique input can't target. */
  async upsertMember(
    courseAssignmentId: string,
    userId: string,
    email: string,
    name: string,
    tx?: Db,
  ) {
    const db = this.db(tx);
    const active = await db.deliveryPartnerMember.findFirst({
      where: { courseAssignmentId, email, removedAt: null },
    });
    if (active) {
      return db.deliveryPartnerMember.update({ where: { id: active.id }, data: { userId } });
    }
    return db.deliveryPartnerMember.create({ data: { courseAssignmentId, userId, email, name } });
  }

  findMembersForAssignment(courseAssignmentId: string) {
    return this.prisma.deliveryPartnerMember.findMany({
      where: { courseAssignmentId, removedAt: null },
      orderBy: { joinedAt: "desc" },
      // The account's current name; the member's own is a copy from joining.
      include: { user: { select: { name: true } } },
    });
  }

  /** Same shape as findMembersForAssignment, but across every course
   *  assignment the partner holds — powers the partner-wide "direct invites"
   *  list instead of the per-course dialog. */
  findMembersForPartner(partnerId: string) {
    return this.prisma.deliveryPartnerMember.findMany({
      where: { courseAssignment: { partnerId }, removedAt: null },
      orderBy: { joinedAt: "desc" },
      include: { user: { select: { name: true } }, courseAssignment: { include: { course: { select: { title: true } } } } },
    });
  }

  findMember(memberId: string) {
    return this.prisma.deliveryPartnerMember.findFirst({
      where: { id: memberId, removedAt: null },
    });
  }

  /** Soft delete — the row is kept (with removedAt/removedBy/removedReason
   *  set) so a platform admin can see and restore it later. See
   *  DeliveryPartnerMember's doc comment in schema.prisma. */
  softRemoveMember(memberId: string, removedBy: string, removedReason: string | null) {
    return this.prisma.deliveryPartnerMember.update({
      where: { id: memberId },
      data: { removedAt: new Date(), removedBy, removedReason },
    });
  }

  /** Every course a user has active access to via a delivery partner —
   *  resolved at read time from membership, same style as
   *  OrgMember/CourseOrgAssignment; no separate access-grant flag to keep in
   *  sync. */
  findMemberCoursesForUser(userId: string) {
    return this.prisma.deliveryPartnerMember.findMany({
      where: { userId, removedAt: null, courseAssignment: { course: { archivedAt: null } } },
      include: {
        courseAssignment: {
          include: {
            course: { include: COURSE_SUMMARY_INCLUDE },
            partner: { include: { user: { select: { name: true } } } },
          },
        },
      },
      orderBy: { joinedAt: "desc" },
    });
  }

  /** Every membership row (active + soft-removed) this student has ever had
   *  against any of the partner's course assignments — admin-only view. */
  findMembershipHistoryForUser(userId: string) {
    return this.prisma.deliveryPartnerMember.findMany({
      where: { userId },
      include: {
        courseAssignment: {
          include: {
            course: { select: { title: true } },
            partner: { include: { user: { select: { name: true } } } },
          },
        },
      },
      orderBy: { joinedAt: "desc" },
    });
  }

  findMostRecentRemovedMembership(userId: string, courseAssignmentId: string) {
    return this.prisma.deliveryPartnerMember.findFirst({
      where: { userId, courseAssignmentId, removedAt: { not: null } },
      orderBy: { removedAt: "desc" },
    });
  }

  /** Un-deletes the same row (preserves the original joinedAt) rather than
   *  creating a new one — see softRemoveMember's doc comment. */
  restoreMember(memberId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerMember.update({
      where: { id: memberId },
      data: { removedAt: null, removedBy: null, removedReason: null },
    });
  }

  findUsersByIds(ids: string[]) {
    return this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
  }

  findUserByEmail(email: string) {
    return this.prisma.user.findUnique({ where: { email }, select: { id: true } });
  }
}
