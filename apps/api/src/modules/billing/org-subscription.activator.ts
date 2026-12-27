import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../common/audit/audit.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import type { OrderRow } from "../commerce/orders.repository";
import type { Db } from "../../common/types";
import { NO_PERIOD, applyPlan, applyPlanKeepingValue, findFreePlan, graceEndsAt, lockOrg, nextPeriod, planPrice, streamingNote, unusedPayments } from "./org-plan";

/** A checkout older than this is stale even if nothing changed since — its
 *  price may be out of date. Longer than gateway sessions (~24h) plus their
 *  webhook retry windows, so a slow but genuine confirmation still applies. */
const ORDER_FRESH_MS = 4 * 24 * 60 * 60 * 1000;

const fmtDate = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Why a paid subscription order's money went back. */
export interface SubscriptionReversal {
  /** The admin who refunded it; null when the payment provider reported it. */
  actorUserId: string | null;
  reason: string;
  /** Completes "A payment was …". */
  how: "refunded" | "reversed after a payment dispute";
}

/**
 * Turns a PAID org-subscription order into plan time. Lives in the commerce
 * module so OrdersService.fulfill — the funnel every payment confirmation
 * (webhook, settle, reconcile, dev-simulate) already goes through — can hand
 * these orders here instead of to course fulfilment (which would refund an
 * order with no items as store credit).
 *
 * The provider amount was already checked against order.totalCents. Exactly
 * once: the claim is an atomic PENDING|FAILED → PAID update, and the org row
 * is locked so concurrent activations / the expiry sweep serialise.
 */
@Injectable()
export class OrgSubscriptionActivator {
  private readonly logger = new Logger(OrgSubscriptionActivator.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async activate(order: OrderRow, providerPaymentId?: string): Promise<void> {
    const emails: NotifyInput[] = [];
    await this.prisma.$transaction(async (tx) => {
      // Lock before taking the time: paidAt and planChangedAt must be the same
      // instant, or this payment wouldn't count towards the plan it starts.
      const orgExists = !!order.orgId && (await lockOrg(tx, order.orgId));
      const now = new Date();
      const claim = await tx.order.updateMany({
        where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
        data: { status: "PAID", paidAt: now, providerPaymentId },
      });
      if (claim.count === 0) return;

      const review = (why: string) => this.needsReview(tx, order, why);
      if (!order.orgId || !order.orgPlanId || !order.planInterval) return review("the order is missing its organization or plan");
      if (!orgExists) return review("the organization no longer exists");

      const org = await tx.organization.findUniqueOrThrow({ where: { id: order.orgId }, include: { plan: true } });
      // FOR SHARE: an admin plan edit (which locks the plan FOR UPDATE and
      // then re-applies its limits) can't interleave with this activation.
      await tx.$queryRaw`SELECT "id" FROM "OrgPlan" WHERE "id" = ${order.orgPlanId} FOR SHARE`;
      const plan = await tx.orgPlan.findUniqueOrThrow({ where: { id: order.orgPlanId } });

      const stale =
        (org.planChangedAt !== null && order.createdAt < org.planChangedAt) ||
        now.getTime() - order.createdAt.getTime() > ORDER_FRESH_MS;

      // An admin made this plan open-ended after the checkout opened. Applying
      // the payment would only give it an end date.
      if (org.planId === plan.id && !plan.isFree && !org.planPeriodEnd)
        return review(`the organization is already on ${plan.name} with no end date`);

      let title: string;
      let body: string;
      if (!stale) {
        const period = nextPeriod(org, { orgPlanId: plan.id, planInterval: order.planInterval, totalCents: order.totalCents }, now);
        await applyPlanKeepingValue(tx, org, plan, { interval: order.planInterval, ...period, orderId: order.id }, now);
        title = org.planId === plan.id ? `${plan.name} plan renewed` : `${plan.name} plan active`;
        body = `${org.name} is on the ${plan.name} plan until ${fmtDate(period.end)}.`;
      } else {
        // Paid for a checkout the org has since moved past (a newer plan, an
        // admin-assigned deal, or an old price). Never switch plans on it:
        // turn the money into time on the current paid plan at today's price,
        // or leave it for an admin to refund.
        const current = org.plan;
        // Price and period length must come from the same interval.
        const interval = org.planInterval && planPrice(current, org.planInterval) ? org.planInterval : "MONTHLY";
        const price = current.isFree ? null : planPrice(current, interval);
        const end = org.planPeriodEnd;
        if (!price || !end || now >= graceEndsAt(end)!) {
          return review(`it was created before the organization's plan changed, and its current plan (${current.name}) can't absorb it`);
        }
        const intervalMs = (interval === "YEARLY" ? 365 : 30) * 86_400_000;
        const extraMs = Math.floor((order.totalCents / price) * intervalMs);
        const newEnd = new Date(end.getTime() + extraMs);
        await tx.organization.update({
          where: { id: org.id },
          data: { planPeriodEnd: newEnd, planPaidCents: { increment: order.totalCents } },
        });
        title = `${current.name} plan extended`;
        body = `A payment for an earlier checkout was added to ${org.name}'s ${current.name} plan, which now runs until ${fmtDate(newEnd)}.`;
      }

      await this.audit.record({
        actorUserId: null,
        action: "ORG_SUBSCRIPTION_PAID",
        entity: "Order",
        entityId: order.id,
        affectedUserId: order.userId,
        metadata: { orgId: org.id, planId: plan.id, interval: order.planInterval, totalCents: order.totalCents, stale },
      }, tx);
      emails.push(...(await this.notifyOwners(tx, org, { event: "ORG_PLAN_CHANGED", title, body })));
      await this.notifications.notifyAdmins({
        event: "ORG_PLAN_CHANGED",
        title: "Organization subscription paid",
        body: `${org.name} paid A$${(order.totalCents / 100).toFixed(2)} for ${plan.name} (${order.planInterval.toLowerCase()}).`,
        href: "/admin/organizations",
        skipEmail: true,
      }, tx);
    });
    for (const input of emails) void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
  }

  /**
   * The money of a paid order went back (admin refund, or a full refund / lost
   * dispute reported by the provider): takes back the time it bought. Its value
   * comes off the end of the current period (Free if nothing is left); after a
   * plan switch that value is what was carried over. A payment whose time is
   * already used up changes nothing on the plan. Safe to call twice.
   */
  async reverse(order: OrderRow, { actorUserId, reason, how }: SubscriptionReversal): Promise<void> {
    const emails = await this.prisma.$transaction(async (tx) => {
      // Org before order, the same lock order as an activation.
      const orgExists = !!order.orgId && (await lockOrg(tx, order.orgId));
      const payments = orgExists
        ? await tx.order.findMany({
            where: { orgId: order.orgId, purpose: "ORG_SUBSCRIPTION", status: "PAID" },
            select: { id: true, totalCents: true, paidAt: true, planCarriedCents: true },
          })
        : [];
      const { count } = await tx.order.updateMany({
        where: { id: order.id, status: "PAID" },
        data: { status: "REFUNDED", refundedCents: order.totalCents },
      });
      // The provider's own message can land before the admin's refund gets here;
      // still record who refunded it and why.
      if (count || actorUserId)
        await this.audit.record({
          actorUserId,
          action: actorUserId ? "ADMIN_ORG_SUBSCRIPTION_REFUNDED" : "ORG_SUBSCRIPTION_REVERSED",
          entity: "Order",
          entityId: order.id,
          affectedUserId: order.userId,
          metadata: { orgId: order.orgId, reason },
        }, tx);
      if (!count) return [];
      if (!order.orgId || !orgExists) return [];

      const org = await tx.organization.findUniqueOrThrow({ where: { id: order.orgId }, include: { plan: true } });
      const now = new Date();
      const { planPeriodStart: start, planPeriodEnd: end, planPaidCents: paid } = org;
      const value = unusedPayments(org, payments, now).get(order.id)?.value;
      let outcome = "Its time was already used up, so the plan didn't change.";
      let sent: NotifyInput[] = [];
      if (value && start && end) {
        // planPaidCents is the value of [start, end]; remove this order's share.
        const msPerCent = (end.getTime() - start.getTime()) / paid;
        const newEnd = new Date(end.getTime() - Math.ceil(value * msPerCent));
        if (newEnd > now) {
          await tx.organization.update({
            where: { id: org.id },
            data: { planPeriodEnd: newEnd, planPaidCents: Math.max(0, paid - value) },
          });
          outcome = `The ${org.plan.name} plan now ends on ${fmtDate(newEnd)}.`;
          sent = await this.notifyOwners(tx, org, {
            event: "ORG_PLAN_CHANGED",
            title: how === "refunded" ? "Subscription payment refunded" : "Subscription payment reversed",
            body: `A payment was ${how}, so ${org.name}'s ${org.plan.name} plan now ends on ${fmtDate(newEnd)}.`,
          });
        } else {
          const free = await findFreePlan(tx);
          await applyPlan(tx, org.id, free, NO_PERIOD);
          outcome = "The organization moved to the Free plan.";
          sent = await this.notifyOwners(tx, org, {
            event: "ORG_PLAN_EXPIRED",
            title: "Moved to the Free plan",
            body: `Your subscription payment was ${how}, so ${org.name} is now on the Free plan.${streamingNote(free)}`,
          });
        }
      }
      // An admin who refunded it already knows.
      if (!actorUserId)
        await this.notifications.notifyAdmins({
          event: "ORG_PLAN_CHANGED",
          title: "Subscription payment taken back",
          body: `${org.name}'s payment of A$${(order.totalCents / 100).toFixed(2)} was ${how} at ${order.gateway}. ${outcome}`,
          href: "/admin/organizations",
        }, tx);
      return sent;
    });
    for (const input of emails) void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
  }

  /** The provider reported something about a payment that needs a person: an
   *  open dispute, a partial refund, or an amount we couldn't read. */
  async flagForReview(order: OrderRow, what: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const org = order.orgId ? await tx.organization.findUnique({ where: { id: order.orgId }, select: { name: true } }) : null;
      await this.audit.record({
        actorUserId: null,
        action: "ORG_SUBSCRIPTION_NEEDS_REVIEW",
        entity: "Order",
        entityId: order.id,
        affectedUserId: order.userId,
        metadata: { orgId: order.orgId, why: what },
      }, tx);
      await this.notifications.notifyAdmins({
        event: "ORG_PLAN_CHANGED",
        title: "Subscription payment needs review",
        body: `${org?.name ?? "An organization"}'s payment of A$${(order.totalCents / 100).toFixed(2)} (order ${order.id}): ${what} The plan hasn't been changed.`,
        href: "/admin/organizations",
      }, tx);
    });
  }

  private async notifyOwners(tx: Db, org: { id: string; slug: string }, input: Omit<NotifyInput, "userId" | "href">): Promise<NotifyInput[]> {
    const owners = await tx.orgMember.findMany({
      where: { orgId: org.id, role: "ADMIN", removedAt: null, userId: { not: null } },
      select: { userId: true },
    });
    const out: NotifyInput[] = [];
    for (const { userId } of owners) {
      const n: NotifyInput = { ...input, userId: userId!, href: `/org/${org.slug}/billing` };
      await this.notifications.notify(n, tx);
      out.push(n);
    }
    return out;
  }

  /** The money is in but no plan change is safe: keep the order PAID, tell
   *  platform admins to refund or apply it by hand. */
  private async needsReview(tx: Db, order: OrderRow, why: string): Promise<void> {
    this.logger.error(`Org subscription order ${order.id} paid but not applied: ${why}`);
    await this.audit.record({
      actorUserId: null,
      action: "ORG_SUBSCRIPTION_NEEDS_REVIEW",
      entity: "Order",
      entityId: order.id,
      affectedUserId: order.userId,
      metadata: { orgId: order.orgId, planId: order.orgPlanId, why },
    }, tx);
    await this.notifications.notifyAdmins({
      event: "ORG_PLAN_CHANGED",
      title: "Subscription payment needs review",
      body: `Order ${order.id} (A$${(order.totalCents / 100).toFixed(2)}) was paid but not applied because ${why}. Refund it or assign the plan manually.`,
      href: "/admin/organizations",
    }, tx);
  }
}
