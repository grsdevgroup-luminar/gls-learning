import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, type OrgPlan, type Organization } from "@prisma/client";
import {
  BASE_CURRENCY,
  ORG_PLAN_MIN_PRICE_CENTS,
  isOrgAccessLocked,
  type AssignOrgPlanInput,
  type CheckoutSessionDto,
  type OrgBillingCheckoutInput,
  type OrgBillingDto,
  type OrgPlanDto,
  type OrgPlanLimitsDto,
  type OrgUsageDto,
  type UpsertOrgPlanInput,
} from "@grslearning/shared";
import type { Env } from "../../config/env";
import type { RequestUser } from "../../common/decorators/decorators";
import type { Db } from "../../common/types";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../common/audit/audit.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import { PaymentsService } from "../payment/payments.service";
import { OrdersService } from "../commerce/orders.service";
import { BunnyStreamClient } from "../media/bunny-stream";
import { orgCourseUsage } from "../organizations/org-course-usage";
import {
  NO_PERIOD,
  applyPlan,
  findFreePlan,
  graceEndsAt,
  lockOrg,
  planLimitsData,
  planPrice,
  usageMonth,
} from "./org-plan";
import { GB, orgStorageBytes, orgStreamingBytes, orgUploadMinutesThisMonth } from "./org-usage";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DAY_MS = 86_400_000;
/** Bunny list page size (the size the existing client already uses). */
const BUNNY_PAGE = 100;
const MAX_SYNC_PAGES = 500;
/** Delivered bytes per watched second when a video's size is unknown (~5 Mbps). */
const DEFAULT_BYTES_PER_SEC = 625_000;

const fmtDate = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

type OrgWithPlan = Organization & { plan: OrgPlan };

@Injectable()
export class OrgBillingService {
  private readonly logger = new Logger(OrgBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    private readonly bunny: BunnyStreamClient,
  ) {}

  // ── plan catalogue (platform admin) ─────────────────────────────────────
  async listPlans(): Promise<OrgPlanDto[]> {
    const plans = await this.prisma.orgPlan.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      include: { org: { select: { name: true } }, _count: { select: { orgs: true } } },
    });
    return plans.map((p) => ({ ...toPlanDto(p), orgName: p.org?.name ?? null, orgCount: p._count.orgs }));
  }

  async createPlan(adminId: string, input: UpsertOrgPlanInput): Promise<OrgPlanDto> {
    if (input.orgId && !(await this.prisma.organization.findUnique({ where: { id: input.orgId }, select: { id: true } })))
      throw new BadRequestException("Organization not found");
    const plan = await this.prisma.orgPlan
      .create({ data: { ...planData(input), orgId: input.orgId ?? null } })
      .catch(uniqueCode);
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_CREATED", entity: "OrgPlan", entityId: plan.id, metadata: { after: planData(input) } });
    return toPlanDto(plan);
  }

  /** Saves the plan and re-applies its limits to every org on it, in one
   *  transaction holding the plan row lock (activations read it FOR SHARE). */
  async updatePlan(adminId: string, id: string, input: UpsertOrgPlanInput): Promise<OrgPlanDto> {
    const { plan, before, orgs } = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "OrgPlan" WHERE "id" = ${id} FOR UPDATE`;
      const before = await tx.orgPlan.findUnique({ where: { id } });
      if (!before) throw new NotFoundException("Plan not found");
      const data = planData(input);
      if (before.isFree) {
        // The fallback plan stays free and available.
        Object.assign(data, { monthlyPriceCents: 0, yearlyPriceCents: null, active: true });
      }
      const plan = await tx.orgPlan.update({ where: { id }, data }).catch(uniqueCode);
      const { count: orgs } = await tx.organization.updateMany({ where: { planId: id }, data: planLimitsData(plan) });
      return { plan, before, orgs };
    });
    void this.audit.record({
      actorUserId: adminId,
      action: "ADMIN_ORG_PLAN_UPDATED",
      entity: "OrgPlan",
      entityId: id,
      metadata: { before: planData(toPlanDto(before)), after: planData(toPlanDto(plan)), orgsUpdated: orgs },
    });
    return toPlanDto(plan);
  }

  async deletePlan(adminId: string, id: string): Promise<{ ok: true }> {
    const plan = await this.prisma.orgPlan.findUnique({
      where: { id },
      include: { _count: { select: { orgs: true, orders: true } } },
    });
    if (!plan) throw new NotFoundException("Plan not found");
    if (plan.isFree) throw new ConflictException("The Free plan can't be deleted");
    if (plan._count.orgs || plan._count.orders)
      throw new ConflictException("Organizations or payments use this plan — deactivate it instead");
    await this.prisma.orgPlan.delete({ where: { id } });
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_DELETED", entity: "OrgPlan", entityId: id, metadata: { code: plan.code } });
    return { ok: true };
  }

  /** Platform admin puts an org on a plan without payment (invoiced or custom
   *  deals). Carries no paid value, so it never yields carry-over credit. */
  async assignPlan(adminId: string, orgId: string, input: AssignOrgPlanInput): Promise<void> {
    const plan = await this.prisma.orgPlan.findUnique({ where: { id: input.planId } });
    if (!plan) throw new NotFoundException("Plan not found");
    if (plan.orgId && plan.orgId !== orgId) throw new BadRequestException("That custom plan belongs to another organization");
    const end = plan.isFree || !input.periodEnd ? null : new Date(input.periodEnd);
    if (end && end <= new Date()) throw new BadRequestException("The paid-until date must be in the future");

    const emails = await this.prisma.$transaction(async (tx) => {
      if (!(await lockOrg(tx, orgId))) throw new NotFoundException("Organization not found");
      const now = new Date();
      const org = await applyPlan(tx, orgId, plan, { interval: null, start: end ? now : null, end, paidCents: 0, orderId: null }, now);
      await this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_ASSIGNED", entity: "Organization", entityId: orgId, metadata: { planId: plan.id, periodEnd: end?.toISOString() ?? null } }, tx);
      return this.notifyOwners(tx, org, {
        event: "ORG_PLAN_CHANGED",
        title: `${plan.name} plan active`,
        body: end ? `${org.name} is on the ${plan.name} plan until ${fmtDate(end)}.` : `${org.name} is now on the ${plan.name} plan.`,
      });
    });
    this.sendEmails(emails);
  }

  /** Refunds a subscription payment through its gateway and takes back the
   *  time it bought: its value comes off the end of the current period (Free
   *  if nothing is left). A payment whose time is already used up or replaced
   *  is refunded without touching the plan. */
  async refundOrder(adminId: string, orderId: string, reason: string): Promise<{ ok: true }> {
    const order = await this.orders.findById(orderId);
    if (!order || order.purpose !== "ORG_SUBSCRIPTION") throw new NotFoundException("Subscription payment not found");
    if (order.status !== "PAID") throw new BadRequestException("Only paid subscription payments can be refunded");
    // Gateway first: if it fails nothing changes here and the admin can retry
    // (Stripe/PayPal refunds are keyed on the order, so a retry won't double-refund).
    await this.payments.refundGatewayPayment(order);
    const emails = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.order.updateMany({
        where: { id: orderId, status: "PAID" },
        data: { status: "REFUNDED", refundedCents: order.totalCents },
      });
      if (!count) return [];
      await this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_SUBSCRIPTION_REFUNDED", entity: "Order", entityId: orderId, affectedUserId: order.userId, metadata: { orgId: order.orgId, reason } }, tx);
      if (!order.orgId || !(await lockOrg(tx, order.orgId))) return [];
      const org = await tx.organization.findUniqueOrThrow({ where: { id: order.orgId }, include: { plan: true } });
      const now = new Date();
      const { planPeriodStart: start, planPeriodEnd: end, planPaidCents: paid } = org;
      if (!paysCurrentPeriod(org, order) || !start || !end || end <= now || paid <= 0) return [];
      // planPaidCents is the value of [start, end]; remove this order's share.
      const msPerCent = (end.getTime() - start.getTime()) / paid;
      const newEnd = new Date(end.getTime() - Math.ceil(order.totalCents * msPerCent));
      if (newEnd > now) {
        await tx.organization.update({
          where: { id: org.id },
          data: { planPeriodEnd: newEnd, planPaidCents: Math.max(0, paid - order.totalCents) },
        });
        return this.notifyOwners(tx, org, {
          event: "ORG_PLAN_CHANGED",
          title: "Subscription payment refunded",
          body: `A payment was refunded, so ${org.name}'s ${org.plan.name} plan now ends on ${fmtDate(newEnd)}.`,
        });
      }
      const free = await findFreePlan(tx);
      const updated = await applyPlan(tx, org.id, free, NO_PERIOD);
      return this.notifyOwners(tx, updated, {
        event: "ORG_PLAN_EXPIRED",
        title: "Moved to the Free plan",
        body: `Your subscription payment was refunded, so ${org.name} is now on the Free plan.`,
      });
    });
    this.sendEmails(emails);
    return { ok: true };
  }

  // ── org billing page ────────────────────────────────────────────────────
  async billing(user: RequestUser, idOrSlug: string): Promise<OrgBillingDto> {
    const org = await this.findOrg(idOrSlug);
    if (user.role !== "ADMIN") await this.assertOwner(user, org.id);

    const [usage, plans, orders] = await Promise.all([
      this.usage(org),
      this.prisma.orgPlan.findMany({
        where: { active: true, isFree: false, OR: [{ orgId: null }, { orgId: org.id }] },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      }),
      this.prisma.order.findMany({
        where: { orgId: org.id, purpose: "ORG_SUBSCRIPTION" },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { orgPlan: { select: { name: true } } },
      }),
    ]);
    const now = new Date();
    const graceEnd = graceEndsAt(org.planPeriodEnd);
    return {
      plan: toPlanDto(org.plan),
      interval: org.planInterval,
      periodStart: org.planPeriodStart?.toISOString() ?? null,
      periodEnd: org.planPeriodEnd?.toISOString() ?? null,
      inGrace: !!org.planPeriodEnd && org.planPeriodEnd <= now && !!graceEnd && now < graceEnd,
      graceEndsAt: org.planPeriodEnd ? graceEnd!.toISOString() : null,
      limits: orgLimits(org),
      usage,
      plans: plans.filter((p) => planPrice(p, "MONTHLY") || planPrice(p, "YEARLY")).map(toPlanDto),
      orders: orders
        .filter((o) => o.status !== "FAILED" || o.paidAt)
        .map((o) => ({
          id: o.id,
          planName: o.orgPlan?.name ?? "Plan",
          interval: o.planInterval,
          totalCents: o.totalCents,
          currency: o.currency,
          gateway: o.gateway,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
          paidAt: o.paidAt?.toISOString() ?? null,
          ...(user.role === "ADMIN" ? { current: o.status === "PAID" && paysCurrentPeriod(org, o) } : {}),
        })),
    };
  }

  /**
   * Opens a gateway payment for one period of a plan. Everything that decides
   * the charge comes from the database: the plan, its price for the interval,
   * the org. The client's expectedTotalCents is only a guard (409 if stale).
   */
  async checkout(
    user: RequestUser,
    idOrSlug: string,
    input: OrgBillingCheckoutInput,
    idempotencyKey?: string,
  ): Promise<CheckoutSessionDto> {
    if (idempotencyKey !== undefined && !IDEMPOTENCY_KEY_RE.test(idempotencyKey))
      throw new BadRequestException("Invalid Idempotency-Key");
    const org = await this.findOrg(idOrSlug);
    if (user.role === "ADMIN")
      throw new ForbiddenException("Platform admins assign plans from Admin → Organizations");
    await this.assertOwner(user, org.id);
    if (isOrgAccessLocked(org)) throw new ForbiddenException("This organization's access is currently suspended");

    const plan = await this.prisma.orgPlan.findUnique({ where: { id: input.planId } });
    if (!plan || !plan.active || plan.isFree || (plan.orgId !== null && plan.orgId !== org.id))
      throw new NotFoundException("Plan not found");
    const price = planPrice(plan, input.interval);
    if (!price || price < ORG_PLAN_MIN_PRICE_CENTS)
      throw new BadRequestException("This plan isn't available for that billing period");
    await this.assertGatewayEnabled(input.gateway);
    if (input.expectedTotalCents !== price)
      throw new ConflictException("This plan's price has changed — please review it and try again");

    const urls = this.returnUrls(org.slug);
    if (idempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { user_idempotency_key: { userId: user.id, idempotencyKey } },
      });
      if (existing) return this.replay(existing.id, org.id, plan.id, input, price, urls);
    }

    await this.assertFitsPlan(org, plan);
    await this.settleOlderCheckouts(org.id);

    let orderId: string;
    try {
      ({ id: orderId } = await this.prisma.order.create({
        data: {
          userId: user.id,
          purpose: "ORG_SUBSCRIPTION",
          orgId: org.id,
          orgPlanId: plan.id,
          planInterval: input.interval,
          gateway: input.gateway,
          subtotalCents: price,
          totalCents: price,
          currency: BASE_CURRENCY,
          idempotencyKey: idempotencyKey ?? null,
        },
        select: { id: true },
      }));
    } catch (err) {
      // Same key raced in from a double-click: replay the winner.
      if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const winner = await this.prisma.order.findUniqueOrThrow({
          where: { user_idempotency_key: { userId: user.id, idempotencyKey } },
        });
        return this.replay(winner.id, org.id, plan.id, input, price, urls);
      }
      throw err;
    }
    const order = (await this.orders.findById(orderId))!;
    return this.payments.startPayment(order, input.gateway, urls(order.id));
  }

  // ── scheduled ───────────────────────────────────────────────────────────
  /** Daily. Warns before a paid period ends and when grace starts, then moves
   *  orgs whose grace is over to Free. Window-based (24h), so each notice is
   *  sent once per period without a "notified" flag. */
  async sweep(now = new Date()): Promise<{ downgraded: number }> {
    const paid = { plan: { isFree: false } } satisfies Prisma.OrganizationWhereInput;
    const [ending, ended] = await Promise.all([
      this.prisma.organization.findMany({
        where: { ...paid, planPeriodEnd: { gte: new Date(now.getTime() + 3 * DAY_MS), lt: new Date(now.getTime() + 4 * DAY_MS) } },
        include: { plan: true },
      }),
      this.prisma.organization.findMany({
        where: { ...paid, planPeriodEnd: { gte: new Date(now.getTime() - DAY_MS), lt: now } },
        include: { plan: true },
      }),
    ]);
    const emails: NotifyInput[] = [];
    for (const org of ending)
      emails.push(...(await this.notifyOwners(this.prisma, org, {
        event: "ORG_PLAN_EXPIRING",
        title: "Your plan ends soon",
        body: `${org.name}'s ${org.plan.name} plan ends on ${fmtDate(org.planPeriodEnd!)}. Renew to keep your limits.`,
      })));
    for (const org of ended)
      emails.push(...(await this.notifyOwners(this.prisma, org, {
        event: "ORG_PLAN_EXPIRING",
        title: "Your plan has ended",
        body: `${org.name}'s ${org.plan.name} plan ended. Renew by ${fmtDate(graceEndsAt(org.planPeriodEnd)!)} to keep your limits — after that you move to the Free plan.`,
      })));

    const cutoff = graceEndsAt(now)!.getTime() - 2 * (graceEndsAt(now)!.getTime() - now.getTime()); // now − grace
    const lapsed = await this.prisma.organization.findMany({
      where: { ...paid, planPeriodEnd: { lt: new Date(cutoff) } },
      select: { id: true, planId: true, planPeriodEnd: true },
    });
    let downgraded = 0;
    for (const candidate of lapsed) {
      const sent = await this.prisma.$transaction(async (tx) => {
        if (!(await lockOrg(tx, candidate.id))) return [];
        const org = await tx.organization.findUniqueOrThrow({ where: { id: candidate.id }, include: { plan: true } });
        // A renewal or admin change since the read above wins.
        if (org.planId !== candidate.planId || org.planPeriodEnd?.getTime() !== candidate.planPeriodEnd?.getTime()) return [];
        const free = await findFreePlan(tx);
        const updated = await applyPlan(tx, org.id, free, NO_PERIOD);
        await this.audit.record({ actorUserId: null, action: "ORG_PLAN_EXPIRED", entity: "Organization", entityId: org.id, metadata: { from: org.planId } }, tx);
        downgraded++;
        return this.notifyOwners(tx, updated, {
          event: "ORG_PLAN_EXPIRED",
          title: "Moved to the Free plan",
          body: `${org.name}'s ${org.plan.name} plan wasn't renewed, so it's now on the Free plan. Your courses and learners are kept; adding more is limited to the Free plan. Upgrade any time from Billing.`,
        });
      });
      emails.push(...sent);
    }
    this.sendEmails(emails);
    return { downgraded };
  }

  /**
   * Hourly. Folds Bunny's per-video watch time into each org's streaming
   * usage for the month, and refreshes stored size/length. One list call per
   * 100 videos. Streaming bytes are an estimate: watched seconds × half the
   * video's stored bytes per second (≈ its top rendition), so it errs high.
   * The first time a video is seen only its baseline is recorded.
   */
  async syncStreamingUsage(now = new Date()): Promise<{ videos: number }> {
    if (!this.bunny.isConfigured()) return { videos: 0 };
    const month = usageMonth(now);
    const added = new Map<string, number>();
    let seen = 0;
    for (let page = 1; page <= MAX_SYNC_PAGES; page++) {
      const { items, totalItems } = await this.bunny.listVideos(page, BUNNY_PAGE);
      if (!items.length) break;
      const uploads = await this.prisma.upload.findMany({
        where: { orgId: { not: null }, cloudflareUid: { in: items.map((v) => v.guid) } },
        select: { id: true, orgId: true, cloudflareUid: true, watchTimeSec: true },
      });
      const byGuid = new Map(items.map((v) => [v.guid, v]));
      for (const upload of uploads) {
        const video = byGuid.get(upload.cloudflareUid!)!;
        seen++;
        const watched = BigInt(Math.max(0, Math.floor(video.totalWatchTime ?? 0)));
        const facts = {
          storageBytes: (video.storageSize ?? 0) > 0 ? BigInt(video.storageSize!) : undefined,
          durationSec: video.length > 0 ? Math.round(video.length) : undefined,
        };
        const delta = upload.watchTimeSec === null ? 0n : watched - upload.watchTimeSec;
        if (delta <= 0n) {
          // Baseline, nothing new, or Bunny's counter went backwards (re-encode).
          await this.prisma.upload.updateMany({ where: { id: upload.id, watchTimeSec: upload.watchTimeSec }, data: { watchTimeSec: watched, ...facts } });
          continue;
        }
        const bytesPerSec = video.storageSize && video.length > 0 ? video.storageSize / video.length / 2 : DEFAULT_BYTES_PER_SEC;
        const bytes = BigInt(Math.ceil(Number(delta) * bytesPerSec));
        await this.prisma.$transaction(async (tx) => {
          // Conditional on the old value, so an overlapping run can't count twice.
          const { count } = await tx.upload.updateMany({ where: { id: upload.id, watchTimeSec: upload.watchTimeSec }, data: { watchTimeSec: watched, ...facts } });
          if (!count) return;
          await tx.$executeRaw`
            UPDATE "Organization"
               SET "streamingBytesMonth" = CASE WHEN "streamingMonth" = ${month} THEN "streamingBytesMonth" + ${bytes} ELSE ${bytes} END,
                   "streamingMonth" = ${month}
             WHERE "id" = ${upload.orgId}`;
        });
        added.set(upload.orgId!, (added.get(upload.orgId!) ?? 0) + Number(bytes));
      }
      if (page * BUNNY_PAGE >= totalItems) break;
    }
    await this.notifyStreamingThresholds(added, now);
    return { videos: seen };
  }

  // ── helpers ─────────────────────────────────────────────────────────────
  private async notifyStreamingThresholds(added: Map<string, number>, now: Date) {
    if (!added.size) return;
    const orgs = await this.prisma.organization.findMany({ where: { id: { in: [...added.keys()] }, streamingGbMonthly: { not: null } } });
    const emails: NotifyInput[] = [];
    for (const org of orgs) {
      const limit = org.streamingGbMonthly! * GB;
      const after = orgStreamingBytes(org, now);
      const before = after - added.get(org.id)!;
      const crossed = [1, 0.8].find((t) => before < limit * t && after >= limit * t);
      if (crossed === undefined) continue;
      emails.push(...(await this.notifyOwners(this.prisma, org, {
        event: "ORG_USAGE_LIMIT",
        title: crossed === 1 ? "Video streaming allowance used" : "Video streaming at 80%",
        body: crossed === 1
          ? `${org.name} has used this month's video streaming allowance, so your course videos are paused until next month. Upgrade your plan to resume now.`
          : `${org.name} has used 80% of this month's video streaming allowance.`,
      })));
    }
    this.sendEmails(emails);
  }

  async usage(org: Organization): Promise<OrgUsageDto> {
    const [courseUsage, staffMembers, staffInvites, storageBytes, uploadMinutesThisMonth] = await Promise.all([
      orgCourseUsage(this.prisma, [org.id]).then((m) => m.get(org.id)!),
      this.prisma.orgMember.count({ where: { orgId: org.id, role: "STAFF", removedAt: null } }),
      this.prisma.orgInvitation.count({ where: { orgId: org.id, role: "STAFF", claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } } }),
      orgStorageBytes(this.prisma, org.id),
      orgUploadMinutesThisMonth(this.prisma, org.id),
    ]);
    return {
      seats: org.usedSeats,
      courses: courseUsage.courses,
      courseMinutes: Math.ceil(courseUsage.seconds / 60),
      staff: staffMembers + staffInvites,
      storageBytes,
      streamingBytes: orgStreamingBytes(org),
      uploadMinutesThisMonth,
    };
  }

  /** Buying a plan smaller than what the org already uses would leave it
   *  stuck over its limits — refuse with what to remove first. */
  private async assertFitsPlan(org: Organization, plan: OrgPlan) {
    const u = await this.usage(org);
    const over = [
      u.seats > plan.seatLimit && `${u.seats} learners (plan allows ${plan.seatLimit})`,
      u.courses > plan.courseLimit && `${u.courses} courses (plan allows ${plan.courseLimit})`,
      u.courseMinutes > plan.courseMinutesLimit && `${u.courseMinutes} video minutes (plan allows ${plan.courseMinutesLimit})`,
      u.staff > plan.staffLimit && `${u.staff} team users (plan allows ${plan.staffLimit})`,
      plan.storageGbLimit !== null && u.storageBytes > plan.storageGbLimit * GB &&
        `${(u.storageBytes / GB).toFixed(1)} GB of video (plan allows ${plan.storageGbLimit} GB)`,
    ].filter(Boolean);
    if (over.length)
      throw new BadRequestException(`Your organization uses more than the ${plan.name} plan allows: ${over.join(", ")}. Remove some first or choose a larger plan.`);
  }

  /** Older unpaid checkouts for this org: complete the ones the provider says
   *  are paid, fail the rest. A FAILED order paid later is still honoured by
   *  the activator, but only as extra time — it can't switch plans. */
  private async settleOlderCheckouts(orgId: string) {
    const pending = await this.prisma.order.findMany({
      where: { orgId, purpose: "ORG_SUBSCRIPTION", status: "PENDING" },
      select: { id: true },
    });
    for (const { id } of pending) {
      const order = await this.orders.findById(id);
      if (!order) continue;
      const resolution = await this.payments.reconcilePendingPayment(order).catch(() => ({ status: "RESUME" as const }));
      if (resolution.status === "PAID") {
        await this.orders.fulfill(order.id, resolution.providerPaymentId);
        throw new ConflictException("A previous payment for this organization just completed — refresh the billing page");
      }
      await this.prisma.order.updateMany({ where: { id, status: "PENDING" }, data: { status: "FAILED" } });
    }
  }

  private async replay(
    orderId: string,
    orgId: string,
    planId: string,
    input: OrgBillingCheckoutInput,
    price: number,
    urls: (id: string) => { successUrl: string; cancelUrl: string },
  ): Promise<CheckoutSessionDto> {
    const order = (await this.orders.findById(orderId))!;
    if (
      order.purpose !== "ORG_SUBSCRIPTION" ||
      order.orgId !== orgId ||
      order.orgPlanId !== planId ||
      order.planInterval !== input.interval ||
      order.gateway !== input.gateway ||
      order.totalCents !== price
    )
      throw new ConflictException("This Idempotency-Key was already used for a different checkout");
    if (order.status !== "PENDING") throw new ConflictException("This checkout is already finished — refresh the billing page");
    return this.payments.startPayment(order, input.gateway, urls(order.id));
  }

  private returnUrls(slug: string) {
    const origin = this.config.get("WEB_ORIGIN", { infer: true });
    const base = `${origin}/org/${encodeURIComponent(slug)}/billing`;
    return (orderId: string) => ({
      successUrl: `${base}?order=${encodeURIComponent(orderId)}`,
      cancelUrl: `${base}?canceled=${encodeURIComponent(orderId)}`,
    });
  }

  /** Same PlatformSettings kill-switch as course checkout. */
  private async assertGatewayEnabled(gateway: OrgBillingCheckoutInput["gateway"]) {
    const s = await this.prisma.platformSettings.findUnique({ where: { id: "singleton" } });
    if (!s) return;
    const on = gateway === "STRIPE" ? s.stripeEnabled : gateway === "PAYPAL" ? s.paypalEnabled : s.sslcommerzEnabled;
    if (!on) throw new BadRequestException("That payment method is currently unavailable");
  }

  private async findOrg(idOrSlug: string): Promise<OrgWithPlan> {
    const org = await this.prisma.organization.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      include: { plan: true },
    });
    if (!org) throw new NotFoundException("Organization not found");
    return org;
  }

  /** Billing is for the org's owner(s) — role ADMIN members — not team users. */
  private async assertOwner(user: RequestUser, orgId: string) {
    const member = await this.prisma.orgMember.findFirst({
      where: { orgId, userId: user.id, role: "ADMIN", removedAt: null },
      select: { id: true },
    });
    if (!member) throw new ForbiddenException("Only the organization's owner can manage billing");
  }

  private async notifyOwners(
    db: Db,
    org: Pick<Organization, "id" | "slug">,
    input: Omit<NotifyInput, "userId" | "href">,
  ): Promise<NotifyInput[]> {
    const owners = await db.orgMember.findMany({
      where: { orgId: org.id, role: "ADMIN", removedAt: null, userId: { not: null } },
      select: { userId: true },
    });
    const out: NotifyInput[] = [];
    for (const { userId } of owners) {
      const n: NotifyInput = { ...input, userId: userId!, href: `/org/${org.slug}/billing` };
      await this.notifications.notify(n, db);
      out.push(n);
    }
    return out;
  }

  private sendEmails(inputs: NotifyInput[]) {
    for (const input of inputs) void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
  }
}

/** Whether a paid order's time is part of the org's current period: the order
 *  that started it, or any payment since (renewals and late extensions). */
function paysCurrentPeriod(
  org: Pick<Organization, "planOrderId" | "planChangedAt" | "planPeriodEnd">,
  order: { id: string; paidAt: Date | null },
): boolean {
  if (!org.planPeriodEnd) return false;
  if (org.planOrderId === order.id) return true;
  return !!org.planChangedAt && !!order.paidAt && order.paidAt >= org.planChangedAt;
}

function planData(p: Omit<UpsertOrgPlanInput, "orgId"> | OrgPlanDto) {
  return {
    code: p.code,
    name: p.name,
    description: p.description ?? null,
    active: p.active ?? true,
    sortOrder: p.sortOrder ?? 0,
    monthlyPriceCents: p.monthlyPriceCents,
    yearlyPriceCents: p.yearlyPriceCents,
    seatLimit: p.seatLimit,
    courseLimit: p.courseLimit,
    courseMinutesLimit: p.courseMinutesLimit,
    staffLimit: p.staffLimit,
    storageGbLimit: p.storageGbLimit,
    streamingGbMonthly: p.streamingGbMonthly,
    uploadMinutesMonthly: p.uploadMinutesMonthly,
    customCertificates: p.customCertificates,
  };
}

function uniqueCode(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
    throw new ConflictException("Another plan already uses this code");
  throw err;
}

export function toPlanDto(p: OrgPlan): OrgPlanDto {
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    orgId: p.orgId,
    isFree: p.isFree,
    active: p.active,
    sortOrder: p.sortOrder,
    monthlyPriceCents: p.monthlyPriceCents,
    yearlyPriceCents: p.yearlyPriceCents,
    seatLimit: p.seatLimit,
    courseLimit: p.courseLimit,
    courseMinutesLimit: p.courseMinutesLimit,
    staffLimit: p.staffLimit,
    storageGbLimit: p.storageGbLimit,
    streamingGbMonthly: p.streamingGbMonthly,
    uploadMinutesMonthly: p.uploadMinutesMonthly,
    customCertificates: p.customCertificates,
  };
}

function orgLimits(o: Organization): OrgPlanLimitsDto {
  return {
    seatLimit: o.seatCount,
    courseLimit: o.courseLimit,
    courseMinutesLimit: o.courseMinutesLimit,
    staffLimit: o.staffLimit,
    storageGbLimit: o.storageGbLimit,
    streamingGbMonthly: o.streamingGbMonthly,
    uploadMinutesMonthly: o.uploadMinutesMonthly,
    customCertificates: o.customCertificatesEnabled,
  };
}
