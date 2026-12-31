import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_SUMMARY_INCLUDE } from "../courses/course.mapper";
import type { Db } from "../../common/types";

/** Orders that still count as revenue (net of `refundedCents`). */
const REVENUE_STATUSES = { in: ["PAID", "PARTIALLY_REFUNDED"] } satisfies Prisma.EnumOrderStatusFilter;

/** Course-purchase orders only — org plan payments (ORG_SUBSCRIPTION) are
 *  not course revenue and are managed from organization billing. */
const COURSE = "COURSE" as const;

/** Per-currency paid totals — legacy USD and AUD cents must never be summed
 *  directly; the service converts each group with toBaseCents. */
const revenueByCurrency = {
  by: ["currency"],
  where: { purpose: COURSE, status: REVENUE_STATUSES },
  _sum: { totalCents: true, refundedCents: true },
} satisfies Prisma.OrderGroupByArgs;

@Injectable()
export class AdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  setUserCountry(userId: string, country: string) {
    return this.prisma.user.updateMany({ where: { id: userId }, data: { country } });
  }

  // ── overview ──────────────────────────────────────────────────────────────
  overviewCounts() {
    return this.prisma.$transaction([
      this.prisma.order.groupBy(revenueByCurrency),
      this.prisma.enrollment.count(),
      this.prisma.enrollment.count({ where: { status: "COMPLETED" } }),
      this.prisma.user.count({ where: { role: "STUDENT" } }),
      // Match the Active Instructors roster, which is based on approved
      // instructor profiles rather than the user's role field alone.
      this.prisma.user.count({
        where: { instructorProfile: { status: "APPROVED" } },
      }),
      this.prisma.course.count({ where: { status: "PUBLISHED", archivedAt: null, revisionOfId: null } }),
      this.prisma.order.count({ where: { purpose: COURSE, status: "PAID" } }),
      this.prisma.order.count({ where: { purpose: COURSE, status: "REFUNDED" } }),
    ]);
  }

  // ── analytics ─────────────────────────────────────────────────────────────
  analyticsBatch(since14: Date) {
    return this.prisma.$transaction([
      this.prisma.order.findMany({
        where: { purpose: COURSE, status: REVENUE_STATUSES, paidAt: { gte: since14 } },
        select: { totalCents: true, refundedCents: true, currency: true, paidAt: true },
      }),
      this.prisma.enrollment.findMany({
        where: { enrolledAt: { gte: since14 } },
        select: { enrolledAt: true },
      }),
      this.prisma.order.findMany({
        where: { purpose: COURSE, status: REVENUE_STATUSES },
        select: {
          country: true,
          totalCents: true,
          refundedCents: true,
          currency: true,
          user: { select: { country: true } },
        },
      }),
      this.prisma.user.count({ where: { role: "STUDENT" } }),
      this.prisma.enrollment.count(),
      this.prisma.enrollment.count({ where: { status: "COMPLETED" } }),
      this.prisma.orderItem.count({ where: { order: { status: "PAID" } } }),
      this.prisma.order.findMany({
        where: { purpose: COURSE, status: "PAID" },
        orderBy: { paidAt: "desc" },
        take: 5,
        select: { id: true, totalCents: true, currency: true, paidAt: true, user: { select: { name: true } } },
      }),
      this.prisma.enrollment.findMany({
        orderBy: { enrolledAt: "desc" },
        take: 5,
        select: { enrolledAt: true, user: { select: { name: true } }, course: { select: { title: true } } },
      }),
      this.prisma.review.findMany({
        where: { status: "APPROVED" },
        orderBy: { createdAt: "desc" },
        take: 3,
        select: { createdAt: true, rating: true, user: { select: { name: true } }, course: { select: { title: true } } },
      }),
      this.prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        take: 3,
        select: { createdAt: true, name: true },
      }),
    ]);
  }

  // ── students ──────────────────────────────────────────────────────────────
  findStudentsPage(where: Prisma.UserWhereInput, page: number, pageSize: number) {
    return this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: {
          studentProfile: true,
          _count: { select: { enrollments: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
  }

  findStudentProfile(userId: string) {
    return this.prisma.user.findFirst({
      where: { id: userId, role: "STUDENT" },
      include: {
        studentProfile: true,
        enrollments: {
          orderBy: { lastActivityAt: "desc" },
          include: {
            course: {
              select: {
                id: true,
                title: true,
                sections: { select: { lessons: { select: { id: true } } } },
              },
            },
            lessonProgress: { where: { completed: true }, select: { lessonId: true } },
            certificate: { select: { issuedAt: true, revokedAt: true } },
          },
        },
      },
    });
  }

  studentStatsCounts() {
    return this.prisma.$transaction([
      this.prisma.user.count({ where: { role: "STUDENT" } }),
      this.prisma.user.count({
        where: { role: "STUDENT", studentProfile: { status: "ACTIVE" } },
      }),
    ]);
  }

  // ── courses ───────────────────────────────────────────────────────────────
  findCoursesPage(
    where: Prisma.CourseWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.course.findMany({
        where,
        // Admin-only extras (org-assignment count) on top of the shared
        // summary shape — not added to COURSE_SUMMARY_INCLUDE itself, which
        // every other consumer (public catalog, org course lists) also uses.
        include: { ...COURSE_SUMMARY_INCLUDE, _count: { select: { orgAssignments: true } } },
        orderBy: { updatedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.course.count({ where }),
    ]);
  }

  findCourseOrganizations(courseId: string) {
    return this.prisma.courseOrgAssignment.findMany({
      where: { courseId },
      select: {
        createdAt: true,
        org: { select: { id: true, name: true, slug: true, status: true, domain: true, adminEmail: true, seatCount: true, usedSeats: true } },
      },
      orderBy: { org: { name: "asc" } },
    });
  }

  courseStatsCounts() {
    return this.prisma.$transaction([
      this.prisma.course.count({ where: { revisionOfId: null } }),
      this.prisma.course.count({ where: { status: "PUBLISHED", archivedAt: null, revisionOfId: null } }),
    ]);
  }

  // ── orders ────────────────────────────────────────────────────────────────
  findOrdersPage(
    where: Prisma.OrderWhereInput,
    page: number,
    pageSize: number,
  ) {
    where = { ...where, purpose: COURSE };
    return this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: { items: true },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);
  }

  orderStatsCounts() {
    return this.prisma.$transaction([
      this.prisma.order.count({ where: { purpose: COURSE } }),
      this.prisma.order.groupBy(revenueByCurrency),
      this.prisma.order.count({ where: { purpose: COURSE, status: "REFUNDED" } }),
    ]);
  }

  findOrderWithItems(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });
  }

  findOrderWithItemsOrThrow(orderId: string) {
    return this.prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      include: { items: true },
    });
  }

  // ── coupons ───────────────────────────────────────────────────────────────
  findCouponsPage(
    where: Prisma.CouponWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.coupon.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.coupon.count({ where }),
    ]);
  }

  findCouponByCode(code: string, tx?: Db) {
    return this.db(tx).coupon.findUnique({ where: { code } });
  }

  upsertCoupon(
    code: string,
    create: Prisma.CouponCreateInput,
    update: Prisma.CouponUpdateInput,
  ) {
    return this.prisma.coupon.upsert({
      where: { code },
      update,
      create,
    });
  }

  demoteOtherFeaturedCoupons(code: string, tx?: Db) {
    return this.db(tx).coupon.updateMany({
      where: { featured: true, code: { not: code } },
      data: { featured: false },
    });
  }

  updateCoupon(code: string, data: Prisma.CouponUpdateInput, tx?: Db) {
    return this.db(tx).coupon.update({ where: { code }, data });
  }

  deleteCoupon(code: string) {
    return this.prisma.coupon.delete({ where: { code } });
  }

  // ── platform settings ─────────────────────────────────────────────────────
  findHomeCourseRefs(ids: string[]) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.prisma.course.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true, status: true, visibility: true, archivedAt: true },
    });
  }

  upsertSettings(
    id: string,
    update: Prisma.PlatformSettingsUpdateInput,
    create: Prisma.PlatformSettingsCreateInput,
  ) {
    return this.prisma.platformSettings.upsert({
      where: { id },
      update,
      create,
    });
  }

  // ── user management ───────────────────────────────────────────────────────
  /** Suspending also revokes every refresh token so open sessions end as
   *  soon as their short-lived access token expires (the JWT strategy rejects
   *  suspended users on the very next request anyway). */
  setUserSuspended(userId: string, suspended: boolean) {
    return this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { suspendedAt: suspended ? new Date() : null },
      }),
      ...(suspended ? [this.prisma.refreshToken.deleteMany({ where: { userId } })] : []),
    ]);
  }

  findUser(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId } });
  }

  /** Audited events that happened *to* this student — invite created/
   *  revoked, member removed/restored — newest first. See
   *  AuditService.record's affectedUserId field. */
  findStudentActivity(userId: string, limit = 50) {
    return this.prisma.auditLog.findMany({
      where: { affectedUserId: userId },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  findUsersByIds(ids: string[]) {
    return this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
  }

  countOrdersByUser(userId: string) {
    return this.prisma.order.count({ where: { userId } });
  }

  countCoursesByInstructor(instructorId: string) {
    return this.prisma.course.count({ where: { instructorId } });
  }

  deleteUserCascade(userId: string) {
    return this.prisma.$transaction([
      this.prisma.review.deleteMany({ where: { userId } }),
      this.prisma.comment.deleteMany({ where: { userId } }),
      this.prisma.user.delete({ where: { id: userId } }),
    ]);
  }

  // ── refunds ───────────────────────────────────────────────────────────────
  /** Set the order's status + cumulative refunded total in one write. Called
   *  after per-item refundedCents rows have been bumped so the two stay in sync. */
  /** Conditional on the cash total and refund version, so concurrent
   *  credit-only refunds cannot both restore the same original credit. */
  updateOrderRefundState(
    orderId: string,
    expectedRefundedCents: number,
    expectedRefundVersion: number,
    data: { status: "PARTIALLY_REFUNDED" | "REFUNDED"; refundedCents: number },
    tx?: Db,
  ) {
    return this.db(tx).order.updateMany({
      where: { id: orderId, refundedCents: expectedRefundedCents,
        refundVersion: expectedRefundVersion, status: REVENUE_STATUSES },
      data: { ...data, refundVersion: { increment: 1 } },
    });
  }

  incrementOrderItemRefunded(
    itemId: string,
    amountCents: number,
    creditRestoreCents: number,
    tx?: Db,
  ) {
    return this.db(tx).orderItem.update({
      where: { id: itemId },
      data: {
        refundedCents: { increment: amountCents },
        creditRestoredCents: { increment: creditRestoreCents },
      },
      select: { id: true, courseId: true, refundedCents: true, priceCents: true },
    });
  }

  /** Roll back course revenue by the refunded amount. When the item was fully
   *  refunded (`decrementStudentCount=true`) the course's student count also
   *  decrements — mirrors the fulfill-time increment in orders.service. */
  decrementCourseOnRefund(
    courseId: string,
    amountCents: number,
    decrementStudentCount: boolean,
    tx?: Db,
  ) {
    return this.db(tx).course.update({
      where: { id: courseId },
      data: {
        revenueCents: { decrement: amountCents },
        ...(decrementStudentCount ? { studentCount: { decrement: 1 } } : {}),
      },
      select: { instructorId: true },
    });
  }

  /** Same idea as decrementCourseOnRefund but for the instructor's totals. */
  decrementInstructorOnRefund(
    instructorUserId: string,
    amountCents: number,
    decrementStudentCount: boolean,
    tx?: Db,
  ) {
    return this.db(tx).instructorProfile.updateMany({
      where: { userId: instructorUserId },
      data: {
        earningsCents: { decrement: amountCents },
        ...(decrementStudentCount ? { studentCount: { decrement: 1 } } : {}),
      },
    });
  }

  decrementStudentTotalSpent(userId: string, totalCents: number, tx?: Db) {
    return this.db(tx).studentProfile.updateMany({
      where: { userId },
      data: { totalSpentCents: { decrement: totalCents } },
    });
  }

  /** The delivery-partner referral attached to this order, if any — refunds
   *  need to know whether a commission was earned here before reversing it. */
  findReferralForOrder(orderId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerReferral.findUnique({
      where: { orderId },
      select: {
        id: true,
        partnerId: true,
        commissionCents: true,
        reversedCents: true,
        status: true,
      },
    });
  }

  /** Reverses `reverseCents` off a partner's earnings for a refunded
   *  commission. A CONFIRMED (not yet paid out) commission comes off both
   *  pending and lifetime totals. A PAID commission's `paidEarningsCents` is
   *  left untouched — that money really was sent — only `totalEarningsCents`
   *  (lifetime earned) drops, which the payout balance calculation
   *  (`availableCents = lifetimeEarned - paidOut - inFlight`, floored at 0)
   *  turns into an automatic clawback against the partner's next payout. */
  reverseReferralEarnings(
    partnerId: string,
    reverseCents: number,
    wasPaidOut: boolean,
    tx?: Db,
  ) {
    return this.db(tx).deliveryPartner.update({
      where: { id: partnerId },
      data: wasPaidOut
        ? { totalEarningsCents: { decrement: reverseCents } }
        : {
            pendingEarningsCents: { decrement: reverseCents },
            totalEarningsCents: { decrement: reverseCents },
          },
    });
  }

  updateReferralReversal(
    referralId: string,
    reversedCents: number,
    status: Prisma.DeliveryPartnerReferralUpdateInput["status"],
    tx?: Db,
    /** Set when this call actually reduced the commission (a refund date). */
    reversedAt?: Date,
  ) {
    return this.db(tx).deliveryPartnerReferral.update({
      where: { id: referralId },
      data: { reversedCents, status, ...(reversedAt ? { reversedAt } : {}) },
    });
  }

  deleteEnrollmentsForRefund(userId: string, courseIds: string[], tx?: Db) {
    if (courseIds.length === 0) return { count: 0 };
    return this.db(tx).enrollment.deleteMany({
      where: {
        userId,
        courseId: { in: courseIds },
      },
    });
  }

  runTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(fn);
  }

  // ── automation rules ──────────────────────────────────────────────────────
  findAllAutomationRules() {
    return this.prisma.automationRule.findMany({
      orderBy: { createdAt: "asc" },
    });
  }

  findAutomationRule(id: string) {
    return this.prisma.automationRule.findUnique({ where: { id } });
  }

  updateAutomationRule(id: string, data: Prisma.AutomationRuleUpdateInput) {
    return this.prisma.automationRule.update({ where: { id }, data });
  }

  createAutomationRule(data: Prisma.AutomationRuleCreateInput) {
    return this.prisma.automationRule.create({ data });
  }

  deleteAutomationRule(id: string) {
    return this.prisma.automationRule.delete({ where: { id } });
  }

  // ── reminder logs ─────────────────────────────────────────────────────────
  findReminderLogs() {
    return this.prisma.reminderLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { user: { select: { name: true } } },
    });
  }
}
