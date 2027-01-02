import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { AutomationRule, Coupon, PlatformSettings, Prisma } from "@prisma/client";
import type {
  AdminAnalyticsDto,
  AdminCourseQuery,
  AdminCourseStatsDto,
  AdminOrderQuery,
  AdminOrderStatsDto,
  AdminOverviewDto,
  AdminStudentActivityEntryDto,
  AdminStudentDto,
  AdminStudentMembershipsDto,
  AdminStudentProfileDto,
  AdminStudentStatsDto,
  AutomationRuleDto,
  CouponDto,
  Paginated,
  PlatformSettingsDto,
  SearchQuery,
  UpdatePlatformSettingsInput,
  ReminderLogDto,
  OrderDto,
  PatchCouponInput,
  RefundOrderInput,
  UpsertAutomationRuleInput,
  UpsertCouponInput,
} from "@grslearning/shared";
import {
  BASE_CURRENCY,
  DEFAULT_AUTOMATION_PARAMS,
  formatMoney,
  toBaseCents,
  automationConditionFromParams,
  parseAutomationRuleParams,
  parseHomeCourses,
} from "@grslearning/shared";
import type { Db } from "../../common/types";
import { toCourseSummary } from "../courses/course.mapper";
import { CreditsService } from "../credits/credits.service";
import { NotificationsService } from "../notifications/notifications.service";
import { OrganizationsService } from "../organizations/organizations.service";
import { DeliveryPartnerService } from "../delivery-partner/delivery-partner.service";
import { AdminRepository } from "./admin.repository";

/** Settings are a single pinned row (see the PlatformSettings model). */
const SETTINGS_ID = "singleton";

/** Normalized refund action derived from RefundOrderInput + the live order.
 *  `entries` mirrors input.items but resolved against the order's current
 *  refundedCents so downstream writes don't need to re-query. */
interface RefundPlan {
  entries: {
    itemId: string;
    courseId: string;
    titleSnapshot: string;
    priceCents: number;
    amountCents: number;
    earningsReversalCents: number;
    creditRestoreCents: number;
    /** True when its cash share is refunded and original credit restored. */
    fullyRefundedAfter: boolean;
  }[];
  total: number;
  creditRestoreTotal: number;
  newOrderRefunded: number;
  status: "PARTIALLY_REFUNDED" | "REFUNDED";
}

/** Paid revenue net of partial refunds, in AUD (legacy USD converted). */
function netAud(o: { totalCents: number; refundedCents: number; currency: string }) {
  return toBaseCents(o.totalCents - o.refundedCents, o.currency);
}

/** Sums a per-currency groupBy of paid orders into one AUD figure. */
function netRevenueAud(
  groups: { currency: string; _sum: { totalCents: number | null; refundedCents: number | null } }[],
) {
  return groups.reduce(
    (sum, g) =>
      sum +
      netAud({
        currency: g.currency,
        totalCents: g._sum.totalCents ?? 0,
        refundedCents: g._sum.refundedCents ?? 0,
      }),
    0,
  );
}

@Injectable()
export class AdminService {
  constructor(
    private readonly repo: AdminRepository,
    private readonly credits: CreditsService,
    private readonly notifications: NotificationsService,
    @Inject(forwardRef(() => OrganizationsService))
    private readonly organizations: OrganizationsService,
    private readonly deliveryPartners: DeliveryPartnerService,
  ) {}

  async overview(): Promise<AdminOverviewDto> {
    const [
      revenue,
      enrollments,
      completedEnrollments,
      students,
      instructors,
      publishedCourses,
      paidOrders,
      refundedOrders,
    ] = await this.repo.overviewCounts();

    const completionRatePct = enrollments
      ? Math.round((completedEnrollments / enrollments) * 100)
      : 0;
    const refundRatePct = paidOrders + refundedOrders
      ? Math.round((refundedOrders / (paidOrders + refundedOrders)) * 100)
      : 0;

    return {
      revenueCents: netRevenueAud(revenue),
      enrollments,
      students,
      instructors,
      publishedCourses,
      completionRatePct,
      refundRatePct,
      paidOrders,
    };
  }

  async analytics(): Promise<AdminAnalyticsDto> {
    const since14 = new Date();
    since14.setHours(0, 0, 0, 0);
    since14.setDate(since14.getDate() - 13);

    const [
      recentOrders,
      recentEnrollments,
      paidOrdersByRegion,
      totalStudents,
      enrolledCourses,
      completedCourses,
      purchasedCourses,
      latestOrders,
      latestEnrollments,
      latestReviews,
      latestSignups,
    ] = await this.repo.analyticsBatch(since14);

    const revenueTrend = this.buildRevenueTrend(since14, recentOrders, recentEnrollments);
    const revenueByRegion = this.buildRevenueByRegion(paidOrdersByRegion);
    const funnel = this.buildFunnel(
      totalStudents,
      enrolledCourses,
      purchasedCourses,
      completedCourses,
    );
    const recentActivity = this.buildRecentActivity(
      latestOrders,
      latestEnrollments,
      latestReviews,
      latestSignups,
    );

    return { revenueTrend, revenueByRegion, funnel, recentActivity };
  }

  // ── revenue/enrollments per day, last 14 days ──
  private buildRevenueTrend(
    since14: Date,
    recentOrders: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[0],
    recentEnrollments: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[1],
  ) {
    const byDate = new Map<string, { revenueCents: number; enrollments: number }>();
    for (let i = 0; i < 14; i++) {
      const d = new Date(since14);
      d.setDate(since14.getDate() + i);
      byDate.set(d.toISOString().slice(0, 10), { revenueCents: 0, enrollments: 0 });
    }
    for (const o of recentOrders) {
      const key = (o.paidAt ?? new Date()).toISOString().slice(0, 10);
      const row = byDate.get(key);
      if (row) row.revenueCents += netAud(o);
    }
    for (const e of recentEnrollments) {
      const key = e.enrolledAt.toISOString().slice(0, 10);
      const row = byDate.get(key);
      if (row) row.enrollments += 1;
    }
    return [...byDate.entries()].map(([date, v]) => ({ date, ...v }));
  }

  // ── all regions by paid revenue ──
  private buildRevenueByRegion(
    paidOrders: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[2],
  ) {
    const totals = new Map<string, number>();
    for (const order of paidOrders) {
      // New orders use the checkout region. Fall back to the buyer profile for
      // historical orders created before region attribution was persisted.
      const country = order.country?.trim() || order.user.country?.trim() || "Unknown";
      totals.set(country, (totals.get(country) ?? 0) + netAud(order));
    }

    return [...totals]
      .map(([country, revenueCents]) => ({ country, revenueCents }))
      .sort((a, b) => b.revenueCents - a.revenueCents)
  }

  private buildFunnel(
    totalStudents: number,
    enrolledCourses: number,
    purchasedCourses: number,
    completedCourses: number,
  ) {
    return [
      { stage: "Signed up", count: totalStudents },
      { stage: "Enrolled courses", count: enrolledCourses },
      { stage: "Purchased courses", count: purchasedCourses },
      { stage: "Completed courses", count: completedCourses },
    ];
  }

  private buildRecentActivity(
    latestOrders: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[7],
    latestEnrollments: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[8],
    latestReviews: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[9],
    latestSignups: Awaited<ReturnType<AdminRepository["analyticsBatch"]>>[10],
  ): AdminAnalyticsDto["recentActivity"] {
    return [
      ...latestOrders.map((o) => ({
        type: "order" as const,
        label: `${o.user.name} paid ${formatMoney(o.totalCents, o.currency)}`,
        at: (o.paidAt ?? new Date()).toISOString(),
      })),
      ...latestEnrollments.map((e) => ({
        type: "enrollment" as const,
        label: `${e.user.name} enrolled in ${e.course.title}`,
        at: e.enrolledAt.toISOString(),
      })),
      ...latestReviews.map((r) => ({
        type: "review" as const,
        label: `${r.user.name} rated ${r.course.title} ${r.rating}★`,
        at: r.createdAt.toISOString(),
      })),
      ...latestSignups.map((u) => ({
        type: "signup" as const,
        label: `${u.name} signed up`,
        at: u.createdAt.toISOString(),
      })),
    ]
      .sort((a, b) => b.at.localeCompare(a.at))
      .slice(0, 8);
  }

  async students(query: SearchQuery): Promise<Paginated<AdminStudentDto>> {
    const where: Prisma.UserWhereInput = {
      role: "STUDENT",
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: "insensitive" } },
              { email: { contains: query.q, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.repo.findStudentsPage(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        country: u.country,
        status: u.studentProfile?.status ?? "ACTIVE",
        totalSpentCents: u.studentProfile?.totalSpentCents ?? 0,
        enrollments: u._count.enrollments,
        joinedAt: u.createdAt.toISOString(),
        suspended: !!u.suspendedAt,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async studentProfile(userId: string): Promise<AdminStudentProfileDto> {
    const user = await this.repo.findStudentProfile(userId);
    if (!user) throw new NotFoundException("Student not found");

    const profile = user.studentProfile;
    const courses = user.enrollments.map((enrollment) => {
      const lessonCount = enrollment.course.sections.reduce(
        (count, section) => count + section.lessons.length,
        0,
      );
      const completedCount = enrollment.lessonProgress.length;
      return {
        id: enrollment.course.id,
        title: enrollment.course.title,
        status: enrollment.status,
        completedLessons: completedCount,
        totalLessons: lessonCount,
        progressPct: lessonCount ? Math.round((completedCount / lessonCount) * 100) : 0,
        enrolledAt: enrollment.enrolledAt.toISOString(),
        lastActivityAt: enrollment.lastActivityAt.toISOString(),
        completedAt: enrollment.completedAt?.toISOString() ?? null,
        // A revoked certificate counts as none.
        certificateIssuedAt: enrollment.certificate && !enrollment.certificate.revokedAt
          ? enrollment.certificate.issuedAt.toISOString()
          : null,
      };
    });

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      avatar: user.avatar,
      country: user.country,
      phone: user.phone,
      status: profile?.status ?? "ACTIVE",
      streakDays: profile?.streakDays ?? 0,
      totalSpentCents: profile?.totalSpentCents ?? 0,
      joinedAt: user.createdAt.toISOString(),
      lastActivityAt: courses[0]?.lastActivityAt ?? null,
      enrollments: courses.length,
      completedCourses: courses.filter((course) => course.status === "COMPLETED").length,
      certificates: courses.filter((course) => course.certificateIssuedAt).length,
      interests: {
        categories: profile?.interestCategories ?? [],
        keywords: profile?.interestKeywords ?? [],
      },
      courses,
    };
  }

  async setStudentCountry(userId: string, country: string): Promise<{ ok: true }> {
    const { count } = await this.repo.setUserCountry(userId, country);
    if (!count) throw new NotFoundException("Student not found");
    return { ok: true };
  }

  /** Global counts, independent of the students search/pagination above. */
  async studentStats(): Promise<AdminStudentStatsDto> {
    const [total, active] = await this.repo.studentStatsCounts();
    return { total, active, idle: total - active };
  }

  /** Every org and delivery-partner-course membership this student has ever
   *  held, current or past — the platform-wide view a delivery partner/org's
   *  own admin console doesn't have. Powers the "Memberships" tab so an
   *  admin can see (and restore, below) a membership an org/partner removed. */
  async studentMemberships(userId: string): Promise<AdminStudentMembershipsDto> {
    const [organizations, deliveryPartnerCourses] = await Promise.all([
      this.organizations.adminMembershipHistory(userId),
      this.deliveryPartners.adminMembershipHistory(userId),
    ]);
    return { organizations, deliveryPartnerCourses };
  }

  /** Restores a student's org membership after an org removed them —
   *  always succeeds, even over the org's seat cap (confirmed product
   *  decision: an admin override must not be blocked by the same org's own
   *  seat settings). */
  restoreOrgMembership(userId: string, orgId: string, adminUserId: string) {
    return this.organizations.adminRestoreMember(userId, orgId, adminUserId);
  }

  /** Mirrors restoreOrgMembership for a delivery-partner course membership. */
  restorePartnerMembership(userId: string, courseAssignmentId: string, adminUserId: string) {
    return this.deliveryPartners.adminRestoreMember(userId, courseAssignmentId, adminUserId);
  }

  /** Audited events that happened to this student — invite created/revoked,
   *  member removed/restored — newest first. Powers the "Activity" tab. */
  async studentActivity(userId: string): Promise<AdminStudentActivityEntryDto[]> {
    const rows = await this.repo.findStudentActivity(userId);
    const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((id): id is string => !!id))];
    const actors = actorIds.length ? await this.repo.findUsersByIds(actorIds) : [];
    const actorById = new Map(actors.map((a) => [a.id, a.name]));
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      actor: r.actorUserId
        ? { id: r.actorUserId, name: actorById.get(r.actorUserId) ?? "Unknown" }
        : null,
      metadata: (r.metadata ?? {}) as Record<string, unknown>,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** `visibility`/`category`/`unassignedToOrgId`/`unassignedToPartnerId`
   *  back the org- and delivery-partner course-assignment dialogs' "Add
   *  courses" pickers (list published courses — public or private — not
   *  yet assigned to a given org/partner); the admin table itself only ever
   *  passes `status`/`q`. */
  async courses(query: AdminCourseQuery) {
    const q = query.q?.trim();
    const where: Prisma.CourseWhereInput = {
      // Hide never-submitted instructor drafts, while retaining previously
      // published courses and legacy drafts with learner or order history.
      revisionOfId: null,
      NOT: {
        status: "DRAFT",
        publishedAt: null,
        instructor: { role: { not: "ADMIN" } },
        enrollments: { none: {} },
        orderItems: { none: {} },
      },

      ...(query.status ? { status: query.status } : {}),
      ...(query.archived === "true"
        ? { archivedAt: { not: null } }
        : query.archived === "false" || query.status === "PUBLISHED" || query.unassignedToOrgId || query.unassignedToPartnerId
          ? { archivedAt: null }
          : {}),
      ...(query.visibility ? { visibility: query.visibility } : {}),
      ...(query.category ? { category: query.category } : {}),
      ...(query.unassignedToOrgId
        ? {
            orgAssignments: { none: { orgId: query.unassignedToOrgId } },
            // Organization-authored courses are private to their own org and
            // never offered for assignment to anyone else.
            ownerOrgId: null,
          }
        : {}),
      ...(query.unassignedToPartnerId
        ? { deliveryPartnerAssignments: { none: { partnerId: query.unassignedToPartnerId } } }
        : {}),
      ...(query.grantableToUserId
        ? {
            status: "PUBLISHED" as const,
            archivedAt: null,
            ownerOrgId: null,
            enrollments: { none: { userId: query.grantableToUserId } },
            instructorId: { not: query.grantableToUserId },
          }
        : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { slug: { contains: q, mode: "insensitive" } },
              { instructor: { name: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.repo.findCoursesPage(
      where,
      query.page,
      query.pageSize,
    );
    // Admin view also exposes revenue and org-assignment count (neither part
    // of the public summary).
    return {
      items: rows.map((r) => ({
        ...toCourseSummary(r),
        revenueCents: r.revenueCents,
        orgAssignmentCount: r._count.orgAssignments,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async courseOrganizations(courseId: string) {
    const rows = await this.repo.findCourseOrganizations(courseId);
    return rows.map(({ org, createdAt }) => ({ ...org, assignedAt: createdAt.toISOString() }));
  }

  async courseStats(): Promise<AdminCourseStatsDto> {
    const [total, published] = await this.repo.courseStatsCounts();
    return { total, published };
  }

  async orders(query: AdminOrderQuery): Promise<Paginated<OrderDto>> {
    const q = query.q?.trim();
    const where: Prisma.OrderWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.gateway ? { gateway: query.gateway } : {}),
      ...(q
        ? {
            OR: [
              { id: { contains: q, mode: "insensitive" } },
              { couponCode: { contains: q, mode: "insensitive" } },
              { campaignCode: { contains: q, mode: "insensitive" } },
              { providerPaymentId: { contains: q, mode: "insensitive" } },
              { providerRef: { contains: q, mode: "insensitive" } },
              { user: { email: { contains: q, mode: "insensitive" } } },
              { user: { name: { contains: q, mode: "insensitive" } } },
              {
                items: {
                  some: {
                    titleSnapshot: { contains: q, mode: "insensitive" },
                  },
                },
              },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.repo.findOrdersPage(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map((row) => this.toOrderDto(row)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async orderStats(): Promise<AdminOrderStatsDto> {
    const [total, paidAgg, refundCount] = await this.repo.orderStatsCounts();
    return {
      total,
      grossPaidCents: netRevenueAud(paidAgg),
      refundCount,
    };
  }

  // ── coupons ──────────────────────────────────────────────────────────────
  private toCouponDto(c: Coupon): CouponDto {
    return {
      code: c.code,
      type: c.type,
      value: c.value,
      description: c.description,
      minSpendCents: c.minSpendCents,
      scope: c.scope,
      courseId: c.courseId,
      expiresAt: c.expiresAt.toISOString(),
      usageLimit: c.usageLimit,
      used: c.used,
      active: c.active,
      featured: c.featured,
    };
  }

  async listCoupons(query: SearchQuery): Promise<Paginated<CouponDto>> {
    const q = query.q?.trim();
    const where: Prisma.CouponWhereInput = q
      ? {
          OR: [
            { code: { contains: q, mode: "insensitive" } },
            { description: { contains: q, mode: "insensitive" } },
          ],
        }
      : {};
    const [rows, total] = await this.repo.findCouponsPage(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map((c) => this.toCouponDto(c)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async upsertCoupon(input: UpsertCouponInput): Promise<CouponDto> {
    const data = {
      type: input.type,
      value: input.value,
      description: input.description,
      minSpendCents: input.minSpendCents ?? null,
      scope: input.scope,
      courseId: input.courseId ?? null,
      expiresAt: new Date(input.expiresAt),
      usageLimit: input.usageLimit,
      active: input.active,
    };
    const c = await this.repo.upsertCoupon(input.code, { code: input.code, ...data }, data);
    return this.toCouponDto(c);
  }

  /** Enable/disable and promote/unpromote. Promoting demotes the incumbent in the
   *  same transaction, so the "only one featured" index is never violated. */
  async patchCoupon(code: string, input: PatchCouponInput): Promise<CouponDto> {
    const c = await this.repo.runTransaction(async (tx) => {
      if (!(await this.repo.findCouponByCode(code, tx)))
        throw new NotFoundException("Coupon not found");
      if (input.featured === true)
        await this.repo.demoteOtherFeaturedCoupons(code, tx);
      return this.repo.updateCoupon(code, input, tx);
    });
    return this.toCouponDto(c);
  }

  async deleteCoupon(code: string): Promise<{ ok: true }> {
    await this.repo.deleteCoupon(code);
    return { ok: true };
  }

  // ── platform settings ──────────────────────────────────────────────────────
  private async toSettingsDto(s: PlatformSettings): Promise<PlatformSettingsDto> {
    const picks = parseHomeCourses(s.homeCourses);
    const courses = await this.repo.findHomeCourseRefs([...picks.top, ...picks.popular]);
    const byId = new Map(courses.map((c) => [c.id, c]));
    const refs = (ids: string[]) =>
      ids.map((id) => {
        const c = byId.get(id);
        return {
          id,
          title: c?.title ?? "Deleted course",
          available: !!c && c.status === "PUBLISHED" && c.visibility === "PUBLIC" && !c.archivedAt,
        };
      });
    return {
      platformName: s.platformName,
      supportEmail: s.supportEmail,
      stripeEnabled: s.stripeEnabled,
      paypalEnabled: s.paypalEnabled,
      sslcommerzEnabled: s.sslcommerzEnabled,
      orgAutoRenewEnabled: s.orgAutoRenewEnabled,
      notifications: (s.notifications ?? {}) as Record<string, boolean>,
      homeCourses: { top: refs(picks.top), popular: refs(picks.popular) },
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  /** The one settings row, created with schema defaults on first read. */
  async settings(): Promise<PlatformSettingsDto> {
    const s = await this.repo.upsertSettings(SETTINGS_ID, {}, { id: SETTINGS_ID });
    return this.toSettingsDto(s);
  }

  async updateSettings(
    input: UpdatePlatformSettingsInput,
  ): Promise<PlatformSettingsDto> {
    const s = await this.repo.upsertSettings(SETTINGS_ID, input, { id: SETTINGS_ID, ...input });
    return this.toSettingsDto(s);
  }

  /**
   * Hard-deletes an account. Refused once the user has financial history:
   * orders are the platform's own accounting record and their `userId` is not
   * nullable, so deleting the user would either destroy or orphan them. Those
   * accounts get suspended instead.
   */
  async setUserSuspended(userId: string, suspended: boolean) {
    const user = await this.repo.findUser(userId);
    if (!user) throw new NotFoundException("User not found");
    if (user.role === "ADMIN")
      throw new BadRequestException("Admin accounts can't be suspended");
    await this.repo.setUserSuspended(userId, suspended);
    return { ok: true as const, suspended };
  }

  async deleteUser(userId: string) {
    const user = await this.repo.findUser(userId);
    if (!user) throw new NotFoundException("User not found");
    const orders = await this.repo.countOrdersByUser(userId);
    if (orders > 0)
      throw new BadRequestException(
        `Cannot delete an account with ${orders} order(s) — suspend it instead`,
      );
    // An instructor's courses carry enrollments and order history of their own.
    const authored = await this.repo.countCoursesByInstructor(userId);
    if (authored > 0)
      throw new BadRequestException(
        `Cannot delete an instructor who still owns ${authored} course(s) — reassign or delete them first`,
      );
    // Reviews and comments are the user's own content and carry no accounting
    // value, so they go with the account.
    await this.repo.deleteUserCascade(userId);
    return { ok: true as const };
  }

  // ── order refunds ──────────────────────────────────────────────────────────
  /**
   * Credit-only refund. One admin action can refund any subset of the order's
   * items with arbitrary per-item amounts (each ≤ that item's remaining
   * refundable). No payment-gateway call is ever made — the student is made
   * whole via store credit only.
   *
   * Access is revoked only for items that become fully refunded in this action
   * (cash returned and original credit restored). A cash-partial refund on an
   * otherwise-active item leaves the student's enrollment intact.
   */
  async refundOrder(
    orderId: string,
    input: RefundOrderInput,
    adminUserId: string,
  ): Promise<OrderDto> {
    const order = await this.loadRefundableOrder(orderId);
    const plan = this.buildRefundPlan(order, input);

    await this.applyRefundToLedger(order, plan, input.comment, adminUserId);

    await this.notifications.notifyEmailAfterCommit(
      this.refundNotifyInput(order, plan, input.comment),
    );

    const updated = await this.repo.findOrderWithItemsOrThrow(orderId);
    return this.toOrderDto(updated);
  }

  private async loadRefundableOrder(orderId: string) {
    const order = await this.repo.findOrderWithItems(orderId);
    if (!order) throw new NotFoundException("Order not found");
    // Subscription orders have no items and must not mint student credit.
    if (order.purpose === "ORG_SUBSCRIPTION")
      throw new BadRequestException("Use the organization billing refund for subscription orders");
    if (order.status === "REFUNDED")
      throw new BadRequestException("Order already fully refunded");
    // An unpaid order was never charged — refunding it would mint credit.
    if (order.status !== "PAID" && order.status !== "PARTIALLY_REFUNDED")
      throw new BadRequestException("Only paid orders can be refunded");
    if (order.items.length > 1 &&
        order.items.some((item) => item.netPriceCents === null) &&
        (order.discountCents > 0 || order.creditAppliedCents > 0))
      throw new BadRequestException("This older multi-course order did not record how its discount or credit was split. Reconcile the course amounts before refunding.");
    return order;
  }

  /** Cross-checks the admin's requested items/amounts against the order's live
   *  state and returns a normalized per-item plan. Also flags which items will
   *  become fully refunded (→ revoke access + decrement student counts). */
  private buildRefundPlan(
    order: NonNullable<Awaited<ReturnType<AdminRepository["findOrderWithItems"]>>>,
    input: RefundOrderInput,
  ): RefundPlan {
    const itemsById = new Map(order.items.map((i) => [i.id, i]));
    const seen = new Set<string>();
    const entries: RefundPlan["entries"] = [];

    for (const req of input.items) {
      if (seen.has(req.orderItemId))
        throw new BadRequestException(
          `Item ${req.orderItemId} appears more than once in the refund request`,
        );
      seen.add(req.orderItemId);

      const item = itemsById.get(req.orderItemId);
      if (!item)
        throw new BadRequestException(
          `Item ${req.orderItemId} does not belong to this order`,
        );

      // Legacy single-course orders have an unambiguous discount allocation.
      const netPrice = item.netPriceCents ??
        (order.items.length === 1 ? item.priceCents - order.discountCents : item.priceCents);
      const itemCredit = item.creditPriceCents ??
        (order.items.length === 1 ? order.creditAppliedCents : 0);
      const cashPrice = netPrice - itemCredit;
      const remaining = cashPrice - item.refundedCents;
      const creditToRestore = itemCredit - item.creditRestoredCents;
      if (remaining <= 0 && creditToRestore <= 0)
        throw new BadRequestException(
          `Item "${item.titleSnapshot}" is already fully refunded`,
        );
      if (req.amountCents === 0 && (remaining > 0 || creditToRestore <= 0))
        throw new BadRequestException(`Select a positive cash refund for "${item.titleSnapshot}"`);
      if (req.amountCents > remaining)
        throw new BadRequestException(
          `Refund amount for "${item.titleSnapshot}" exceeds the remaining ${remaining} cents`,
        );

      const newRefunded = item.refundedCents + req.amountCents;
      // Older fulfillment credited the price before discount. Reverse that
      // historical balance proportionally and settle rounding on full refund.
      const fullyRefundedAfter = newRefunded === cashPrice;
      const creditRestoreCents = fullyRefundedAfter ? creditToRestore : 0;
      const earningsReversalCents = item.netPriceCents === null
        ? cashPrice === 0 ? creditRestoreCents :
          Math.round((item.priceCents * newRefunded) / cashPrice) -
          Math.round((item.priceCents * item.refundedCents) / cashPrice)
        : req.amountCents + creditRestoreCents;
      entries.push({
        itemId: item.id,
        courseId: item.courseId,
        titleSnapshot: item.titleSnapshot,
        priceCents: item.priceCents,
        amountCents: req.amountCents,
        earningsReversalCents,
        creditRestoreCents,
        fullyRefundedAfter,
      });
    }

    // A fully discounted course has no refundable money, but must lose access
    // when all paid courses in the same order are fully refunded.
    const requestedForPaidItems = new Map(entries.map((entry) => [entry.itemId, entry]));
    const paidItemsFinished = order.items.every((item) => {
      const net = item.netPriceCents ??
        (order.items.length === 1 ? item.priceCents - order.discountCents : item.priceCents);
      const credit = item.creditPriceCents ??
        (order.items.length === 1 ? order.creditAppliedCents : 0);
      if (net === 0) return true;
      const entry = requestedForPaidItems.get(item.id);
      return item.refundedCents + (entry?.amountCents ?? 0) === net - credit &&
        item.creditRestoredCents + (entry?.creditRestoreCents ?? 0) === credit;
    });
    if (paidItemsFinished && entries.length > 0) {
      for (const item of order.items) {
        if (seen.has(item.id) || item.netPriceCents !== 0) continue;
        entries.push({ itemId: item.id, courseId: item.courseId,
          titleSnapshot: item.titleSnapshot, priceCents: item.priceCents,
          amountCents: 0, earningsReversalCents: 0, creditRestoreCents: 0,
          fullyRefundedAfter: true });
      }
    }

    const total = entries.reduce((sum, e) => sum + e.amountCents, 0);
    const creditRestoreTotal = entries.reduce((sum, e) => sum + e.creditRestoreCents, 0);
    if (total + creditRestoreTotal <= 0)
      throw new BadRequestException("Select an amount or a credit-paid course to refund");
    // Cash refunds cannot exceed the gateway charge. The original store-credit
    // portion is restored separately, once, when its course is fully refunded.
    const refundableTotal = order.totalCents;
    const alreadyRefunded = order.refundedCents;
    if (alreadyRefunded + total > refundableTotal)
      throw new BadRequestException(
        `Refund total exceeds the order's remaining refundable amount`,
      );

    const newOrderRefunded = alreadyRefunded + total;
    const requested = new Map(entries.map((entry) => [entry.itemId, entry]));
    const allItemsRefunded = order.items.every((item) => {
      const entry = requested.get(item.id);
      const netPrice = item.netPriceCents ??
        (order.items.length === 1 ? item.priceCents - order.discountCents : item.priceCents);
      const credit = item.creditPriceCents ??
        (order.items.length === 1 ? order.creditAppliedCents : 0);
      return item.refundedCents + (entry?.amountCents ?? 0) === netPrice - credit &&
        item.creditRestoredCents + (entry?.creditRestoreCents ?? 0) === credit;
    });
    return {
      entries,
      total,
      creditRestoreTotal,
      newOrderRefunded,
      status: allItemsRefunded ? "REFUNDED" : "PARTIALLY_REFUNDED",
    };
  }

  private refundNotifyInput(
    order: NonNullable<Awaited<ReturnType<AdminRepository["findOrderWithItems"]>>>,
    plan: RefundPlan,
    comment: string,
  ) {
    const lines = plan.entries
      .map(
        (e) =>
          `${e.titleSnapshot} (${order.currency} ${((e.amountCents + e.creditRestoreCents) / 100).toFixed(2)} credit)`,
      )
      .join(", ");
    // The credit itself is always AUD (converted for legacy USD orders).
    const amount = formatMoney(toBaseCents(plan.total + plan.creditRestoreTotal, order.currency), BASE_CURRENCY);
    const isFullOrder = plan.status === "REFUNDED";
    return {
      userId: order.userId,
      event: "ORDER_REFUNDED" as const,
      title: isFullOrder ? "Order refunded" : "Partial refund issued",
      body: `${amount} store credit added for: ${lines}. Reason: ${comment}.`,
      href: "/dashboard/credits",
    };
  }

  private async applyRefundToLedger(
    order: NonNullable<Awaited<ReturnType<AdminRepository["findOrderWithItems"]>>>,
    plan: RefundPlan,
    comment: string,
    adminUserId: string,
  ): Promise<void> {
    // Order amounts stay in the order's own currency; every balance (earnings,
    // revenue, totalSpent, store credit) is AUD, so a legacy USD order's
    // refund is converted at the fixed cutover rate.
    const base = (cents: number) => toBaseCents(cents, order.currency);
    await this.repo.runTransaction(async (tx) => {
      // Optimistic lock first: the plan was built from a read outside this tx,
      // so a concurrent refund that committed in between makes this match 0
      // rows and the whole refund rolls back instead of over-refunding.
      const claimed = await this.repo.updateOrderRefundState(
        order.id,
        order.refundedCents,
        order.refundVersion,
        { status: plan.status, refundedCents: plan.newOrderRefunded },
        tx,
      );
      if (claimed.count === 0)
        throw new ConflictException(
          "This order was just refunded by someone else — reload and try again",
        );

      const fullyRefundedCourseIds: string[] = [];

      for (const entry of plan.entries) {
        await this.repo.incrementOrderItemRefunded(entry.itemId, entry.amountCents, entry.creditRestoreCents, tx);
        const course = await this.repo.decrementCourseOnRefund(
          entry.courseId,
          base(entry.earningsReversalCents),
          entry.fullyRefundedAfter,
          tx,
        );
        await this.repo.decrementInstructorOnRefund(
          course.instructorId,
          base(entry.earningsReversalCents),
          entry.fullyRefundedAfter,
          tx,
        );
        if (entry.fullyRefundedAfter) fullyRefundedCourseIds.push(entry.courseId);
      }

      await this.repo.decrementStudentTotalSpent(order.userId, base(plan.total), tx);
      await this.repo.deleteEnrollmentsForRefund(order.userId, fullyRefundedCourseIds, tx);
      // Commission rows are AUD and the refund/total ratio is currency-free,
      // so the proportional reversal needs no conversion.
      await this.reversePartnerCommissionOnRefund(order.id, order.totalCents, plan.total, tx);

      // Ledger row + in-app notification inside the same tx so the credit,
      // notification, and status transition either all commit or all roll back.
      await this.credits.grantRefund(
        {
          userId: order.userId,
          amountCents: base(plan.total + plan.creditRestoreTotal),
          currency: BASE_CURRENCY,
          orderId: order.id,
          adminUserId,
          comment:
            order.currency === BASE_CURRENCY
              ? comment
              : `${comment} (refund of ${order.currency} ${(plan.total / 100).toFixed(2)})`,
        },
        tx,
      );
      await this.notifications.notify(
        this.refundNotifyInput(order, plan, comment),
        tx,
      );
    });
  }

  /** Reverses the delivery-partner commission on this order proportionally to
   *  what was just refunded — a 50% refund reverses 50% of the commission,
   *  mirroring how `decrementInstructorOnRefund` already prorates instructor
   *  earnings by the refunded dollar amount. `reversedCents` tracks the
   *  running total so several partial refunds on the same order never reverse
   *  more than the commission actually earned. No-ops if the order was never
   *  attributed to a partner, or that commission is already fully reversed. */
  private async reversePartnerCommissionOnRefund(
    orderId: string,
    orderTotalCents: number,
    refundTotalCents: number,
    tx: Db,
  ): Promise<void> {
    if (orderTotalCents <= 0 || refundTotalCents <= 0) return;
    const referral = await this.repo.findReferralForOrder(orderId, tx);
    if (!referral || referral.status === "REVERSED") return;

    // Never confirmed (order refunded before ever being paid, or a rare
    // race) — nothing was credited to the partner, so just close it out.
    if (referral.status === "PENDING") {
      await this.repo.updateReferralReversal(referral.id, referral.reversedCents, "REVERSED", tx);
      return;
    }

    const remaining = referral.commissionCents - referral.reversedCents;
    if (remaining <= 0) return;

    // Proportional to this order's original commission, not the partner's
    // *current* commissionPercent (which may have changed since) — orderTotalCents
    // and commissionCents together preserve the rate that was actually earned.
    const reverseCents = Math.min(
      Math.round((refundTotalCents * referral.commissionCents) / orderTotalCents),
      remaining,
    );
    if (reverseCents <= 0) return;

    const newReversedCents = referral.reversedCents + reverseCents;
    const fullyReversed = newReversedCents >= referral.commissionCents;

    await this.repo.reverseReferralEarnings(
      referral.partnerId,
      reverseCents,
      referral.status === "PAID",
      tx,
    );
    await this.repo.updateReferralReversal(
      referral.id,
      newReversedCents,
      fullyReversed ? "REVERSED" : referral.status,
      tx,
      new Date(),
    );
  }

  private toOrderDto(
    updated: Awaited<ReturnType<AdminRepository["findOrderWithItemsOrThrow"]>>,
  ): OrderDto {
    return {
      id: updated.id,
      status: updated.status,
      gateway: updated.gateway,
      subtotalCents: updated.subtotalCents,
      discountCents: updated.discountCents,
      creditAppliedCents: updated.creditAppliedCents,
      totalCents: updated.totalCents,
      currency: updated.currency,
      couponCode: updated.couponCode,
      items: updated.items.map((i) => ({
        id: i.id,
        courseId: i.courseId,
        title: i.titleSnapshot,
        priceCents: i.priceCents,
        netPriceCents: i.netPriceCents,
        creditPriceCents: i.creditPriceCents,
        creditRestoredCents: i.creditRestoredCents,
        refundedCents: i.refundedCents,
      })),
      refundedCents: updated.refundedCents,
      createdAt: updated.createdAt.toISOString(),
      paidAt: updated.paidAt?.toISOString() ?? null,
      partnerCampaignCode: updated.campaignCode,
    };
  }

  // ── marketing / automation ─────────────────────────────────────────────────
  private toAutomationRuleDto(r: AutomationRule): AutomationRuleDto {
    const params =
      parseAutomationRuleParams(r.trigger, r.params) ??
      DEFAULT_AUTOMATION_PARAMS[r.trigger];
    return {
      id: r.id,
      name: r.name,
      trigger: r.trigger,
      condition: automationConditionFromParams(r.trigger, params),
      params,
      channels: r.channels,
      template: r.template,
      active: r.active,
      sentCount: r.sentCount,
      cooldownHours: r.cooldownHours,
    } as AutomationRuleDto;
  }

  private automationRuleWriteData(input: UpsertAutomationRuleInput) {
    return {
      name: input.name,
      trigger: input.trigger,
      condition: automationConditionFromParams(input.trigger, input.params),
      params: input.params as Prisma.InputJsonValue,
      channels: input.channels,
      template: input.template,
      active: input.active,
      cooldownHours: input.cooldownHours,
    };
  }

  async listAutomationRules(): Promise<AutomationRuleDto[]> {
    const rows = await this.repo.findAllAutomationRules();
    return rows.map((r) => this.toAutomationRuleDto(r));
  }

  async upsertAutomationRule(
    id: string | undefined,
    input: UpsertAutomationRuleInput,
  ): Promise<AutomationRuleDto> {
    if (id) {
      const existing = await this.repo.findAutomationRule(id);
      if (!existing) throw new NotFoundException("Automation rule not found");
      return this.toAutomationRuleDto(
        await this.repo.updateAutomationRule(id, this.automationRuleWriteData(input)),
      );
    }
    return this.toAutomationRuleDto(
      await this.repo.createAutomationRule(this.automationRuleWriteData(input)),
    );
  }

  async deleteAutomationRule(id: string) {
    const existing = await this.repo.findAutomationRule(id);
    if (!existing) throw new NotFoundException("Automation rule not found");
    await this.repo.deleteAutomationRule(id);
    return { ok: true as const };
  }

  /** Recent sends, newest first. Joined with the recipient's name so the admin
   *  table doesn't need a second lookup per row. */
  async listReminderLogs(): Promise<ReminderLogDto[]> {
    const rows = await this.repo.findReminderLogs();
    return rows.map((l) => ({
      id: l.id,
      userId: l.userId,
      userName: l.user?.name ?? null,
      ruleId: l.ruleId,
      channel: l.channel,
      trigger: l.trigger,
      subject: l.subject,
      status: l.status,
      createdAt: l.createdAt.toISOString(),
    }));
  }
}
