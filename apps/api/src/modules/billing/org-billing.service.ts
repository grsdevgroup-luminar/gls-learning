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
  ORG_PLAN_GRACE_DAYS,
  ORG_PLAN_MIN_PRICE_CENTS,
  PLAN_OVER_LIMIT,
  describeCustomPlanRequest,
  isOrgAccessLocked,
  renewOpensAt,
  ORG_PLAN_RENEW_WINDOW_DAYS,
  type AssignOrgPlanInput,
  type CheckoutSessionDto,
  type CustomPlanRequestDetailsDto,
  type DeclineCustomPlanRequestInput,
  type OrgBillingCheckoutInput,
  type OrgBillingDto,
  type OrgPlanDto,
  type OrgPlanLimitsDto,
  type OrgUsageDto,
  type RequestCustomPlanInput,
  type UpsertOrgPlanInput, formatPlanDate } from "@grslearning/shared";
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
import { findOrgTeamMember } from "../organizations/org-team";
import {
  NO_PERIOD,
  applyPlan,
  applyPlanKeepingValue,
  findFreePlan,
  graceEndsAt,
  lockOrg,
  planLabel,
  planLimitsData,
  planPrice,
  remainingCents,
  streamingNote,
  unusedPayments,
  usageMonth,
} from "./org-plan";
import { autoRenewStopReason, isAutoRenewEnabled, isCardholderActive } from "./org-auto-renew";
import { customPlanRequestDetails, loadPlanBuilder, requestedLimits } from "./org-plan-options";
import { GB, orgStorageBytes, orgStreamingBytes, orgUploadMinutesThisMonth } from "./org-usage";

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;
const DAY_MS = 86_400_000;
/** Bunny list page size (the size the existing client already uses). */
const BUNNY_PAGE = 100;
const MAX_SYNC_PAGES = 500;
/** Delivered bytes per watched second when a video's size is unknown (~5 Mbps). */
const DEFAULT_BYTES_PER_SEC = 625_000;

/** Clears an open custom plan request, with the owner's picks. */
/** Admin → Organizations with this organization's Plan window open. */
const adminPlanHref = (orgId: string) => `/admin/organizations?plan=${orgId}`;
const CLOSE_REQUEST = { customPlanRequestedAt: null, customPlanRequestNote: null, customPlanRequestDetails: Prisma.DbNull, customPlanRequestRemindedAt: null };
/** Platform admins are reminded about an unanswered custom plan request this
 *  often (days), until someone approves or declines it. */
export const CUSTOM_PLAN_REMIND_DAYS = 3;
const aud = (cents: number) => `A$${(cents / 100).toFixed(2)}`;

const fmtDate = (d: Date) => formatPlanDate(d);

type OrgWithPlan = Organization & { plan: OrgPlan };
/** The limits an organization's current usage is checked against. */
type UsageLimits = Pick<OrgPlan, "seatLimit" | "courseLimit" | "courseMinutesLimit" | "staffLimit" | "storageGbLimit">;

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
    // The plan is saved; a failed notification must not turn that into an error
    // (the admin would retry and create a duplicate).
    if (plan.orgId && plan.active) await this.customPlanReady(plan.orgId, plan).catch(() => undefined);
    return toPlanDto(plan);
  }

  /** Saves the plan and re-applies its limits to every org on it, in one
   *  transaction holding the plan row lock (activations read it FOR SHARE). */
  async updatePlan(adminId: string, id: string, input: UpsertOrgPlanInput): Promise<OrgPlanDto> {
    if (!input.allowOverLimit) await this.assertPlanEditFitsOrgs(id, input);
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
    // Editing a plan never answers an open request: the request may ask for
    // something else. Creating a plan for the org, or assigning it, does.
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
   *  deals), or changes its paid-until date. Adds no paid value, but keeps what's
   *  left of the org's own payments so later refunds and upgrades still count
   *  it. Free and no-expiry periods can't hold value. */
  async assignPlan(adminId: string, orgId: string, input: AssignOrgPlanInput): Promise<void> {
    const plan = await this.prisma.orgPlan.findUnique({ where: { id: input.planId } });
    if (!plan) throw new NotFoundException("Plan not found");
    if (plan.orgId && plan.orgId !== orgId) throw new BadRequestException("That custom plan belongs to another organization");
    const end = plan.isFree || !input.periodEnd ? null : new Date(input.periodEnd);
    if (end && end <= new Date()) throw new BadRequestException("The paid-until date must be in the future");
    if (!input.allowOverLimit) {
      const current = await this.prisma.organization.findUnique({ where: { id: orgId } });
      if (!current) throw new NotFoundException("Organization not found");
      // Only a different plan changes the limits; a new paid-until date doesn't.
      const over = current.planId === plan.id ? [] : await this.overLimits(current, plan);
      if (over.length)
        throw new ConflictException({
          error: PLAN_OVER_LIMIT,
          message: `${current.name} already uses more than the ${planLabel(plan.name)} allows: ${over.join(", ")}. Nothing is deleted, but it can't add more until it's back under the limits.`,
        });
    }

    const emails = await this.prisma.$transaction(async (tx) => {
      if (!(await lockOrg(tx, orgId))) throw new NotFoundException("Organization not found");
      const now = new Date();
      const before = await tx.organization.findUniqueOrThrow({ where: { id: orgId } });
      const samePlan = before.planId === plan.id;
      const paidCents = end ? remainingCents(before, now) : 0;
      const org = await applyPlanKeepingValue(tx, before, plan, {
        interval: samePlan ? before.planInterval : null,
        start: end ? now : null,
        end,
        paidCents,
        orderId: samePlan ? before.planOrderId : null,
      }, now);
      // Putting the org on its own custom plan answers any open request.
      if (plan.orgId === orgId)
        await tx.organization.update({ where: { id: orgId }, data: CLOSE_REQUEST });
      await this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_PLAN_ASSIGNED", entity: "Organization", entityId: orgId, metadata: { planId: plan.id, periodEnd: end?.toISOString() ?? null, paidCentsKept: paidCents } }, tx);
      return this.notifyOwners(tx, org, {
        event: "ORG_PLAN_CHANGED",
        title: `${planLabel(plan.name)} active`,
        body: end ? `${org.name} is on the ${planLabel(plan.name)} until ${fmtDate(end)}.` : `${org.name} is now on the ${planLabel(plan.name)}.`,
      });
    });
    this.sendEmails(emails);
  }

  /** Refunds a subscription payment through its gateway and takes back the
   *  time it bought: its value comes off the end of the current period (Free
   *  if nothing is left). After a plan switch that value is what was carried
   *  over. A payment whose time is already used up is refunded without
   *  touching the plan. */
  async refundOrder(adminId: string, orderId: string, reason: string): Promise<{ ok: true }> {
    const order = await this.orders.findById(orderId);
    if (!order || order.purpose !== "ORG_SUBSCRIPTION") throw new NotFoundException("Subscription payment not found");
    if (order.status !== "PAID") throw new BadRequestException("Only paid subscription payments can be refunded");
    // Gateway first: if it fails nothing changes here and the admin can retry
    // (Stripe/PayPal refunds are keyed on the order, so a retry won't double-refund).
    await this.payments.refundGatewayPayment(order);
    await this.orders.reverseSubscription(order, { actorUserId: adminId, reason, how: "refunded" });
    return { ok: true };
  }

  // ── org billing page ────────────────────────────────────────────────────
  async billing(user: RequestUser, idOrSlug: string): Promise<OrgBillingDto> {
    const org = await this.findOrg(idOrSlug);
    if (user.role !== "ADMIN") await this.assertTeam(user, org.id);

    const [usage, plans, orders, autoRenewOn, autoRenewal] = await Promise.all([
      this.usage(org),
      this.prisma.orgPlan.findMany({
        // The org's own plan stays renewable after an admin hides it.
        where: {
          isFree: false,
          AND: [{ OR: [{ active: true }, { id: org.planId }] }, { OR: [{ orgId: null }, { orgId: org.id }] }],
        },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      }),
      this.prisma.order.findMany({
        where: { orgId: org.id, purpose: "ORG_SUBSCRIPTION" },
        orderBy: { createdAt: "desc" },
        take: 50,
        include: { orgPlan: { select: { name: true } } },
      }),
      isAutoRenewEnabled(this.prisma),
      this.prisma.orgAutoRenewal.findUnique({ where: { orgId: org.id }, include: { user: { select: { name: true } } } }),
    ]);
    // Same rule as the charge itself, so the page never promises a renewal
    // that won't happen.
    const renews =
      autoRenewal && !autoRenewStopReason(autoRenewal, org, await isCardholderActive(this.prisma, autoRenewal.userId, org.id));
    const now = new Date();
    const graceEnd = graceEndsAt(org.planPeriodEnd);
    const current = unusedPayments(org, orders.filter((o) => o.status === "PAID"), now);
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
      autoRenewAvailable: autoRenewOn,
      autoRenew: renews
        ? {
            amountCents: planPrice(org.plan, autoRenewal.interval)!,
            interval: autoRenewal.interval,
            nextChargeAt: org.planPeriodEnd!.toISOString(),
            cardLabel: autoRenewal.cardLabel,
            cardholderName: autoRenewal.user.name,
            paused: !autoRenewOn,
          }
        : null,
      requestedSeats: org.requestedSeats,
      builder: await loadPlanBuilder(this.prisma),
      customPlanRequest: org.customPlanRequestedAt
        ? {
            requestedAt: org.customPlanRequestedAt.toISOString(),
            note: org.customPlanRequestNote,
            details: org.customPlanRequestDetails
              ? requestedLimits(org.customPlanRequestDetails as unknown as CustomPlanRequestDetailsDto)
              : null,
          }
        : null,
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
          ...(user.role === "ADMIN" ? { current: current.has(o.id) } : {}),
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
    await this.assertTeam(user, org.id);
    if (isOrgAccessLocked(org)) throw new ForbiddenException("This organization's access is currently suspended");

    const plan = await this.prisma.orgPlan.findUnique({ where: { id: input.planId } });
    // Renewing the plan it's already on: allowed even if the plan was hidden, or
    // its limits now sit below the org's usage — refusing would drop it to Free.
    const renewal = plan?.id === org.planId;
    if (!plan || (!plan.active && !renewal) || plan.isFree || (plan.orgId !== null && plan.orgId !== org.id))
      throw new NotFoundException("Plan not found");
    const price = planPrice(plan, input.interval);
    if (!price || price < ORG_PLAN_MIN_PRICE_CENTS)
      throw new BadRequestException("This plan isn't available for that billing period");
    await this.assertGatewayEnabled(input.gateway);
    if (input.autoRenew && (input.gateway !== "STRIPE" || !(await isAutoRenewEnabled(this.prisma))))
      throw new BadRequestException("Automatic renewal isn't available for this payment method");
    if (input.expectedTotalCents !== price)
      throw new ConflictException("This plan's price has changed — please review it and try again");
    // A paid plan with no end date (an admin's deal): paying would give it one.
    if (!org.plan.isFree && !org.planPeriodEnd) {
      if (renewal) throw new ConflictException(`Your ${planLabel(org.plan.name)} has no end date, so there's nothing to renew`);
      if (!input.endNoExpiryPlan)
        throw new ConflictException(`Your ${planLabel(org.plan.name)} has no end date and buying another plan ends it — please review and confirm`);
    }
    // Renewing opens in the period's last 30 days: no accidental double
    // payment, no prepaying months ahead. Lapsed plans (grace) can always renew.
    if (renewal && org.planPeriodEnd && new Date() < renewOpensAt(org.planPeriodEnd))
      throw new ConflictException(
        `Your plan (${org.plan.name}) is paid until ${fmtDate(org.planPeriodEnd)}. You can renew from ${fmtDate(renewOpensAt(org.planPeriodEnd))}, ${ORG_PLAN_RENEW_WINDOW_DAYS} days before it ends.`,
      );

    const urls = this.returnUrls(org.slug);
    if (idempotencyKey) {
      const existing = await this.prisma.order.findUnique({
        where: { user_idempotency_key: { userId: user.id, idempotencyKey } },
      });
      if (existing) return this.replay(existing.id, org.id, plan.id, input, price, urls);
    }

    if (!renewal) await this.assertFitsPlan(org, plan);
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
          autoRenewRequested: !!input.autoRenew,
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
   *  orgs whose grace is over to Free. Each notice is recorded against the
   *  period end it was sent for, so a missed run is caught up by the next one
   *  and nothing is sent twice. One org failing never stops the others. */
  async sweep(now = new Date()): Promise<{ downgraded: number; failed: number }> {
    const paid = { plan: { isFree: false } } satisfies Prisma.OrganizationWhereInput;
    const graceStart = new Date(now.getTime() - ORG_PLAN_GRACE_DAYS * DAY_MS);
    const select = {
      id: true, planId: true, planPeriodEnd: true, planEndingNoticeFor: true, planEndedNoticeFor: true,
      autoRenewal: { select: { stopReason: true, remindedFor: true } },
    } as const;
    const [ending, ended, lapsed, free, autoRenewOn] = await Promise.all([
      this.prisma.organization.findMany({ where: { ...paid, planPeriodEnd: { gt: now, lt: new Date(now.getTime() + 4 * DAY_MS) } }, select }),
      this.prisma.organization.findMany({ where: { ...paid, planPeriodEnd: { gte: graceStart, lte: now } }, select }),
      this.prisma.organization.findMany({ where: { ...paid, planPeriodEnd: { lt: graceStart } }, select }),
      findFreePlan(this.prisma),
      isAutoRenewEnabled(this.prisma),
    ]);
    // Already told that the card will be charged (or is being retried): "renew
    // or lose your plan" would be wrong. Once auto-renew stops, these apply again.
    const renewsItself = (o: (typeof ending)[number]) =>
      autoRenewOn && !!o.autoRenewal && !o.autoRenewal.stopReason &&
      o.autoRenewal.remindedFor?.getTime() === o.planPeriodEnd!.getTime();
    const unsent = (field: "planEndingNoticeFor" | "planEndedNoticeFor") => (o: (typeof ending)[number]) =>
      o[field]?.getTime() !== o.planPeriodEnd!.getTime() && !renewsItself(o);

    let downgraded = 0;
    let failed = 0;
    /** Runs `act` on each org under its row lock, unless its plan moved on
     *  since the read above (a renewal or admin change wins). */
    const each = async (
      candidates: typeof ending,
      act: (tx: Prisma.TransactionClient, org: OrgWithPlan) => Promise<NotifyInput[]>,
    ) => {
      for (const candidate of candidates) {
        try {
          this.sendEmails(await this.prisma.$transaction(async (tx) => {
            if (!(await lockOrg(tx, candidate.id))) return [];
            const org = await tx.organization.findUniqueOrThrow({ where: { id: candidate.id }, include: { plan: true } });
            if (org.planId !== candidate.planId || org.planPeriodEnd?.getTime() !== candidate.planPeriodEnd?.getTime()) return [];
            return act(tx, org);
          }));
        } catch (err) {
          failed++;
          this.logger.error(`Org plan sweep failed for organization ${candidate.id}: ${(err as Error).message}`);
        }
      }
    };

    await each(ending.filter(unsent("planEndingNoticeFor")), async (tx, org) => {
      await tx.organization.update({ where: { id: org.id }, data: { planEndingNoticeFor: org.planPeriodEnd } });
      return this.notifyOwners(tx, org, {
        event: "ORG_PLAN_EXPIRING",
        title: "Your plan ends soon",
        body: `The ${planLabel(org.plan.name)} for ${org.name} ends on ${fmtDate(org.planPeriodEnd!)}. Renew to keep your limits.`,
      });
    });
    await each(ended.filter(unsent("planEndedNoticeFor")), async (tx, org) => {
      await tx.organization.update({ where: { id: org.id }, data: { planEndedNoticeFor: org.planPeriodEnd } });
      return this.notifyOwners(tx, org, {
        event: "ORG_PLAN_EXPIRING",
        title: "Your plan has ended",
        body: `The ${planLabel(org.plan.name)} for ${org.name} has ended. Renew by ${fmtDate(graceEndsAt(org.planPeriodEnd)!)} to keep your limits. Everything keeps working until then; after that you move to the Free plan.${streamingNote(free)}`,
      });
    });
    await each(lapsed, async (tx, org) => {
      const updated = await applyPlan(tx, org.id, free, NO_PERIOD);
      await this.audit.record({ actorUserId: null, action: "ORG_PLAN_EXPIRED", entity: "Organization", entityId: org.id, metadata: { from: org.planId } }, tx);
      const sent = await this.notifyOwners(tx, updated, {
        event: "ORG_PLAN_EXPIRED",
        title: "Moved to the Free plan",
        body: `The ${planLabel(org.plan.name)} for ${org.name} wasn't renewed, so it's now on the Free plan. Nothing is deleted: progress and certificates are kept. Learners and courses beyond the Free plan's limits are paused until you upgrade.${streamingNote(free)} Upgrade any time from Billing.`,
      });
      downgraded++;
      return sent;
    });
    return { downgraded, failed };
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
        // Unsent uploads have nothing to watch, and writing to them would make
        // an interrupted upload look active (updatedAt is its last activity).
        where: { orgId: { not: null }, status: { notIn: ["CREATED", "UPLOADING"] }, cloudflareUid: { in: items.map((v) => v.guid) } },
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
    const over = await this.overLimits(org, plan);
    if (over.length)
      throw new BadRequestException(`Your organization uses more than the ${planLabel(plan.name)} allows: ${over.join(", ")}. Remove some (or cancel pending invites on Members) first, or choose a larger plan.`);
  }

  /** What the org already uses beyond these limits, as readable items. Seats
   *  include invites not yet accepted: each holds a seat when it's sent, so on
   *  a smaller plan those people would be turned away when they try to join. */
  private async overLimits(org: Organization, limits: UsageLimits): Promise<string[]> {
    const [u, invites] = await Promise.all([
      this.usage(org),
      this.prisma.orgInvitation.count({
        where: { orgId: org.id, role: "MEMBER", claimedAt: null, declinedAt: null, expiresAt: { gt: new Date() } },
      }),
    ]);
    const seats = u.seats + invites;
    const learners = invites
      ? `${u.seats} learners and ${invites} pending ${invites === 1 ? "invite" : "invites"} (plan allows ${limits.seatLimit} seats)`
      : `${u.seats} learners (plan allows ${limits.seatLimit})`;
    return [
      seats > limits.seatLimit && learners,
      u.courses > limits.courseLimit && `${u.courses} courses (plan allows ${limits.courseLimit})`,
      u.courseMinutes > limits.courseMinutesLimit && `${u.courseMinutes} video minutes (plan allows ${limits.courseMinutesLimit})`,
      u.staff > limits.staffLimit && `${u.staff} team users (plan allows ${limits.staffLimit})`,
      limits.storageGbLimit !== null && u.storageBytes > limits.storageGbLimit * GB &&
        `${(u.storageBytes / GB).toFixed(1)} GB of video (plan allows ${limits.storageGbLimit} GB)`,
    ].filter((item): item is string => typeof item === "string");
  }

  /** Lowering a plan's limits re-applies them to every organization on it:
   *  refuse (PLAN_OVER_LIMIT) while any of them already uses more, so the
   *  admin can confirm. Only checked when a limit actually goes down. */
  private async assertPlanEditFitsOrgs(id: string, input: UpsertOrgPlanInput) {
    const before = await this.prisma.orgPlan.findUnique({ where: { id } });
    if (!before) return; // updatePlan answers 404
    const lower = (was: number | null, now: number | null) => now !== null && (was === null || now < was);
    const lowered =
      lower(before.seatLimit, input.seatLimit) ||
      lower(before.courseLimit, input.courseLimit) ||
      lower(before.courseMinutesLimit, input.courseMinutesLimit) ||
      lower(before.staffLimit, input.staffLimit) ||
      lower(before.storageGbLimit, input.storageGbLimit);
    if (!lowered) return;
    const orgs = await this.prisma.organization.findMany({ where: { planId: id }, orderBy: { name: "asc" } });
    const over: string[] = [];
    for (const org of orgs) {
      const items = await this.overLimits(org, input);
      if (items.length) over.push(`${org.name} (${items.join(", ")})`);
    }
    if (!over.length) return;
    const shown = over.slice(0, 5).join("; ");
    const more = over.length > 5 ? `; and ${over.length - 5} more` : "";
    throw new ConflictException({
      error: PLAN_OVER_LIMIT,
      message: `${over.length === 1 ? "1 organization" : `${over.length} organizations`} on this plan already use${over.length === 1 ? "s" : ""} more than the new limits: ${shown}${more}. Nothing is deleted, but they can't add more until they're back under the limits.`,
    });
  }

  /** Older unpaid checkouts for this org: complete the ones the provider says
   *  are paid, fail the rest. A FAILED order paid later is still honoured by
   *  the activator, but only as extra time — it can't switch plans. */
  async settleOlderCheckouts(orgId: string, { manualOnly = false } = {}) {
    const pending = await this.prisma.order.findMany({
      where: { orgId, purpose: "ORG_SUBSCRIPTION", status: "PENDING", ...(manualOnly ? { renewalFor: null } : {}) },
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
      order.autoRenewRequested !== !!input.autoRenew ||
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

  async findOrg(idOrSlug: string): Promise<OrgWithPlan> {
    const org = await this.prisma.organization.findFirst({
      where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
      include: { plan: true },
    });
    if (!org) throw new NotFoundException("Organization not found");
    return org;
  }

  /** The owner asks GRS Learning for a custom plan, optionally built from the
   *  admin's options (priced here, from the database). One open request at a
   *  time; it closes when an admin creates or assigns a custom plan, or declines. */
  async requestCustomPlan(user: RequestUser, idOrSlug: string, input: RequestCustomPlanInput): Promise<{ ok: true }> {
    const org = await this.findOrg(idOrSlug);
    await this.assertTeam(user, org.id);
    const note = input.note?.trim() || null;
    const details = input.selection ? await customPlanRequestDetails(this.prisma, input.selection) : null;
    // Conditional update so two clicks can't both succeed.
    const { count } = await this.prisma.organization.updateMany({
      where: { id: org.id, customPlanRequestedAt: null },
      data: {
        customPlanRequestedAt: new Date(),
        customPlanRequestNote: note,
        customPlanRequestDetails: details ? (details as unknown as Prisma.InputJsonValue) : Prisma.DbNull,
        customPlanRequestRemindedAt: null,
      },
    });
    if (!count) throw new ConflictException("A custom plan request is already open — we'll be in touch soon");
    void this.audit.record({ actorUserId: user.id, action: "ORG_CUSTOM_PLAN_REQUESTED", entity: "Organization", entityId: org.id, metadata: { note, details, requestedSeats: org.requestedSeats } });
    const picked = details
      ? ` ${describeCustomPlanRequest(details)}, estimated ${aud(details.monthlyPriceCents)}/month.`
      : org.requestedSeats ? ` Requested seats: ${org.requestedSeats}.` : "";
    void this.notifications
      .notifyAdmins({
        event: "ORG_CUSTOM_PLAN_REQUESTED",
        title: "Custom plan requested",
        body: `${org.name} requested a custom plan${note ? `: "${note}".` : "."}${picked}`,
        href: adminPlanHref(org.id),
      })
      .catch(() => undefined);
    return { ok: true };
  }

  /** The owner withdraws their own open request (e.g. they picked a standard
   *  plan instead). Admins are told so nobody builds a plan for it. */
  async cancelCustomPlanRequest(user: RequestUser, idOrSlug: string): Promise<{ ok: true }> {
    const org = await this.findOrg(idOrSlug);
    await this.assertTeam(user, org.id);
    const { count } = await this.prisma.organization.updateMany({
      where: { id: org.id, customPlanRequestedAt: { not: null } },
      data: CLOSE_REQUEST,
    });
    if (!count) throw new ConflictException("There's no open custom plan request to cancel");
    void this.audit.record({ actorUserId: user.id, action: "ORG_CUSTOM_PLAN_REQUEST_CANCELLED", entity: "Organization", entityId: org.id });
    void this.notifications
      .notifyAdmins({
        event: "ORG_CUSTOM_PLAN_REQUESTED",
        title: "Custom plan request withdrawn",
        body: `${org.name} withdrew its custom plan request. No action needed.`,
        href: adminPlanHref(org.id),
      })
      .catch(() => undefined);
    return { ok: true };
  }

  /** Daily: remind platform admins about custom plan requests nobody has
   *  answered for CUSTOM_PLAN_REMIND_DAYS, then again every that many days
   *  until one is approved or declined. Each org is claimed with a
   *  conditional update first, so a request is never reminded twice in a
   *  window even if the job runs more than once. */
  async remindOpenCustomPlanRequests(now = new Date()): Promise<{ reminded: number }> {
    const due = new Date(now.getTime() - CUSTOM_PLAN_REMIND_DAYS * DAY_MS);
    const waiting = { customPlanRequestedAt: { lte: due }, OR: [{ customPlanRequestRemindedAt: null }, { customPlanRequestRemindedAt: { lte: due } }] } satisfies Prisma.OrganizationWhereInput;
    const orgs = await this.prisma.organization.findMany({
      where: waiting,
      select: { id: true, name: true, customPlanRequestedAt: true },
    });
    let reminded = 0;
    for (const org of orgs) {
      const { count } = await this.prisma.organization.updateMany({
        where: { id: org.id, ...waiting },
        data: { customPlanRequestRemindedAt: now },
      });
      if (!count) continue;
      const days = Math.floor((now.getTime() - org.customPlanRequestedAt!.getTime()) / DAY_MS);
      await this.notifications
        .notifyAdmins({
          event: "ORG_CUSTOM_PLAN_REQUESTED",
          title: "Custom plan request waiting",
          body: `${org.name}'s custom plan request has been waiting ${days} days. Approve or decline it in Organizations → Plan.`,
          href: adminPlanHref(org.id),
        })
        .catch((err) => this.logger.error(`Custom plan reminder failed for ${org.id}: ${(err as Error).message}`));
      reminded++;
    }
    return { reminded };
  }

  /** Platform admin turns down an open request; the owner is told why. */
  async declineCustomPlanRequest(adminId: string, orgId: string, input: DeclineCustomPlanRequestInput): Promise<{ ok: true }> {
    const reason = input.reason?.trim() || null;
    const { count } = await this.prisma.organization.updateMany({
      where: { id: orgId, customPlanRequestedAt: { not: null } },
      data: CLOSE_REQUEST,
    });
    if (!count) throw new ConflictException("This organization has no open custom plan request");
    void this.audit.record({ actorUserId: adminId, action: "ADMIN_ORG_CUSTOM_PLAN_DECLINED", entity: "Organization", entityId: orgId, metadata: { reason } });
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, slug: true, name: true } });
    if (org) {
      const emails = await this.notifyOwners(this.prisma, org, {
        event: "ORG_CUSTOM_PLAN_READY",
        title: "Custom plan request update",
        body: `We couldn't set up the custom plan ${org.name} requested${reason ? `: ${reason}` : "."} You can choose a plan or send a new request from Billing.`,
      }).catch(() => [] as NotifyInput[]);
      this.sendEmails(emails, "ORG_CUSTOM_PLAN_DECLINED");
    }
    return { ok: true };
  }

  /** A custom plan now exists for the org: close its request and tell the owners. */
  private async customPlanReady(orgId: string, plan: OrgPlan) {
    const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { id: true, slug: true, name: true } });
    if (!org) return;
    await this.prisma.organization.update({ where: { id: orgId }, data: CLOSE_REQUEST });
    const emails = await this.notifyOwners(this.prisma, org, {
      event: "ORG_CUSTOM_PLAN_READY",
      title: "Your custom plan is ready",
      // Name first, so an org name ending in "." doesn't double the full stop.
      body: `${org.name} has a new custom plan, "${plan.name}". Open Billing to subscribe.`,
    });
    this.sendEmails(emails);
  }

  /** Billing is for the org's owner and team users, not learners. */
  async assertTeam(user: RequestUser, orgId: string) {
    if (!(await findOrgTeamMember(this.prisma, user.id, orgId)))
      throw new ForbiddenException("Only the organization's owner and team users can manage billing");
  }

  /** The organization's owners, plus one other person (`alsoUserId`) if given. */
  async notifyOwners(
    db: Db,
    org: Pick<Organization, "id" | "slug">,
    input: Omit<NotifyInput, "userId" | "href">,
    alsoUserId?: string,
  ): Promise<NotifyInput[]> {
    const owners = await db.orgMember.findMany({
      where: { orgId: org.id, role: "ADMIN", removedAt: null, userId: { not: null } },
      select: { userId: true },
    });
    const out: NotifyInput[] = [];
    for (const userId of new Set([...owners.map((o) => o.userId!), ...(alsoUserId ? [alsoUserId] : [])])) {
      const n: NotifyInput = { ...input, userId, href: `/org/${org.slug}/billing` };
      await this.notifications.notify(n, db);
      out.push(n);
    }
    return out;
  }

  sendEmails(inputs: NotifyInput[], template?: string) {
    for (const input of inputs) void this.notifications.notifyEmailAfterCommit(input, template).catch(() => undefined);
  }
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
  };
}
