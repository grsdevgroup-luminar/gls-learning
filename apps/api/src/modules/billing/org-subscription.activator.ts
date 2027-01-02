import { Injectable, Logger } from "@nestjs/common";
import { formatPlanDate } from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../common/audit/audit.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import type { OrderRow } from "../commerce/orders.repository";
import type { Db } from "../../common/types";
import type { SavedCard } from "../payment/interfaces/payment-gateway.interface";
import { autoRenewStopReason, isAutoRenewEnabled, isCardholderActive } from "./org-auto-renew";
import { NO_PERIOD, applyPlan, applyPlanKeepingValue, findFreePlan, graceEndsAt, lockOrg, nextPeriod, planLabel, planPrice, streamingNote, unusedPayments } from "./org-plan";

/** A checkout older than this is stale even if nothing changed since — its
 *  price may be out of date. Longer than gateway sessions (~24h) plus their
 *  webhook retry windows, so a slow but genuine confirmation still applies. */
const ORDER_FRESH_MS = 4 * 24 * 60 * 60 * 1000;

/** Admin alerts about a payment that needs a person get their own email
 *  template; in-app they share the ORG_PLAN_CHANGED event. */
const PAYMENT_ALERT_TEMPLATE = "ORG_PAYMENT_ALERT";

const fmtDate = (d: Date) => formatPlanDate(d);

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
    const adminEmails: NotifyInput[] = [];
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

      const review = async (why: string) => {
        adminEmails.push(...(await this.needsReview(tx, order, why)));
      };
      if (!order.orgId || !order.orgPlanId || !order.planInterval) return review("the order is missing its organization or plan");
      if (!orgExists) return review("the organization no longer exists");

      const org = await tx.organization.findUniqueOrThrow({ where: { id: order.orgId }, include: { plan: true } });
      // FOR SHARE: an admin plan edit (which locks the plan FOR UPDATE and
      // then re-applies its limits) can't interleave with this activation.
      await tx.$queryRaw`SELECT "id" FROM "OrgPlan" WHERE "id" = ${order.orgPlanId} FOR SHARE`;
      const plan = await tx.orgPlan.findUniqueOrThrow({ where: { id: order.orgPlanId } });

      const stale =
        (org.planChangedAt !== null && order.createdAt < org.planChangedAt) ||
        // An automatic renewal is retried for days at the price it was opened
        // at, which the cardholder agreed to, so its age says nothing.
        (!order.renewalFor && now.getTime() - order.createdAt.getTime() > ORDER_FRESH_MS);

      // An admin made this plan open-ended after the checkout opened. Applying
      // the payment would only give it an end date.
      if (org.planId === plan.id && !plan.isFree && !org.planPeriodEnd)
        return review(`the organization is already on ${plan.name} with no end date`);

      let title: string;
      let body: string;
      if (!stale) {
        const period = nextPeriod(org, { orgPlanId: plan.id, planInterval: order.planInterval, totalCents: order.totalCents }, now);
        await applyPlanKeepingValue(tx, org, plan, { interval: order.planInterval, ...period, orderId: order.id }, now);
        title = org.planId === plan.id ? `${planLabel(plan.name)} renewed` : `${planLabel(plan.name)} active`;
        body = `${org.name} is on the ${planLabel(plan.name)} until ${fmtDate(period.end)}.`;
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
        title = `${planLabel(current.name)} extended`;
        body = `A payment for an earlier checkout was added to the ${planLabel(current.name)} for ${org.name}, which now runs until ${fmtDate(newEnd)}.`;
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
    this.emailAdmins(adminEmails);
  }

  /**
   * Turns on automatic renewal after a checkout with the box ticked: records
   * what the cardholder agreed to. Only when this payment really is what the
   * organization's plan runs on now. Returns the saved cards that are no longer
   * needed (this one if refused, or the one it replaces) to remove at Stripe.
   */
  async startAutoRenew(order: OrderRow, card: SavedCard): Promise<string[]> {
    const { orgId, orgPlanId, planInterval } = order;
    if (!orgId || !orgPlanId || !planInterval) return [card.paymentMethodId];
    const { unused, emails } = await this.prisma.$transaction(async (tx) => {
      const none: NotifyInput[] = [];
      await lockOrg(tx, orgId);
      const { count } = await tx.order.updateMany({
        where: { id: order.id, autoRenewRequested: true },
        data: { autoRenewRequested: false },
      });
      // Already handled by the other confirmation path, which may be using
      // this very card: leave it alone.
      if (!count) return { unused: [], emails: none };

      const org = await tx.organization.findUnique({ where: { id: orgId }, include: { plan: true } });
      const paid = await tx.order.findUnique({ where: { id: order.id }, select: { status: true } });
      const terms = { planId: orgPlanId, interval: planInterval, maxCents: order.totalCents, consentAt: new Date(), stopReason: null };
      const ok =
        org?.planOrderId === order.id &&
        paid?.status === "PAID" &&
        (await isAutoRenewEnabled(tx)) &&
        !autoRenewStopReason(terms, org, await isCardholderActive(tx, order.userId, orgId));
      if (!ok) return { unused: [card.paymentMethodId], emails: none };

      const replaced = await tx.orgAutoRenewal.findUnique({ where: { orgId }, select: { stripePaymentMethodId: true } });
      const data = {
        ...terms,
        userId: order.userId,
        stripeCustomerId: card.customerId,
        stripePaymentMethodId: card.paymentMethodId,
        cardLabel: card.label,
        remindedFor: null,
        remindedAt: null,
      };
      await tx.orgAutoRenewal.upsert({ where: { orgId }, create: { orgId, ...data }, update: data });
      await this.audit.record({
        actorUserId: order.userId,
        action: "ORG_AUTO_RENEW_ON",
        entity: "Organization",
        entityId: orgId,
        affectedUserId: order.userId,
        metadata: { orderId: order.id, planId: orgPlanId, interval: planInterval, maxCents: order.totalCents },
      }, tx);
      const emails = await this.notifyOwners(tx, org, {
        event: "ORG_PLAN_CHANGED",
        title: "Automatic renewal is on",
        body: `The ${planLabel(org.plan.name)} for ${org.name} will renew automatically every ${planInterval === "YEARLY" ? "year" : "month"} with the card ${card.label}, for at most A$${(order.totalCents / 100).toFixed(2)}. The next payment is on ${fmtDate(org.planPeriodEnd!)}, and we'll email you before it. You can turn this off any time in Billing.`,
      }, order.userId);
      const old = replaced?.stripePaymentMethodId;
      return { unused: old && old !== card.paymentMethodId ? [old] : [], emails };
    });
    for (const input of emails) void this.notifications.notifyEmailAfterCommit(input, "ORG_AUTO_RENEW").catch(() => undefined);
    return unused;
  }

  /** Money going back is a sign something is wrong: stop charging the card.
   *  The hourly run then removes it at Stripe. */
  private async stopAutoRenew(tx: Db, orgId: string, slug: string, name: string): Promise<NotifyInput[]> {
    const { count } = await tx.orgAutoRenewal.updateMany({ where: { orgId, stopReason: null }, data: { stopReason: "PAYMENT_REVERSED" } });
    if (!count) return [];
    await this.audit.record({ actorUserId: null, action: "ORG_AUTO_RENEW_OFF", entity: "Organization", entityId: orgId, metadata: { reason: "PAYMENT_REVERSED" } }, tx);
    return this.notifyOwners(tx, { id: orgId, slug }, {
      event: "ORG_PLAN_CHANGED",
      title: "Automatic renewal is off",
      body: `Automatic renewal for ${name} is off because a plan payment was refunded or disputed. You can turn it on again the next time you pay by card.`,
    });
  }

  /**
   * The money of a paid order went back (admin refund, or a full refund / lost
   * dispute reported by the provider): takes back the time it bought. Its value
   * comes off the end of the current period (Free if nothing is left); after a
   * plan switch that value is what was carried over. A payment whose time is
   * already used up changes nothing on the plan. Safe to call twice.
   */
  async reverse(order: OrderRow, { actorUserId, reason, how }: SubscriptionReversal): Promise<void> {
    const adminEmails: NotifyInput[] = [];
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
      const stopped = await this.stopAutoRenew(tx, org.id, org.slug, org.name);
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
          outcome = `The ${planLabel(org.plan.name)} now ends on ${fmtDate(newEnd)}.`;
          sent = await this.notifyOwners(tx, org, {
            event: "ORG_PLAN_CHANGED",
            title: how === "refunded" ? "Subscription payment refunded" : "Subscription payment reversed",
            body: `A payment was ${how}, so the ${planLabel(org.plan.name)} for ${org.name} now ends on ${fmtDate(newEnd)}.`,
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
        adminEmails.push(...(await this.notifications.notifyAdmins({
          event: "ORG_PLAN_CHANGED",
          title: "Subscription payment taken back",
          body: `${org.name}'s payment of A$${(order.totalCents / 100).toFixed(2)} was ${how} at ${order.gateway}. ${outcome}`,
          href: "/admin/organizations",
        }, tx)) ?? []);
      return [...sent, ...stopped];
    });
    for (const input of emails) void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
    this.emailAdmins(adminEmails);
  }

  /** The provider reported something about a payment that needs a person: an
   *  open dispute, a partial refund, or an amount we couldn't read. */
  async flagForReview(order: OrderRow, what: string): Promise<void> {
    let emails: NotifyInput[] = [];
    const adminEmails = await this.prisma.$transaction(async (tx) => {
      const org = order.orgId ? await tx.organization.findUnique({ where: { id: order.orgId }, select: { id: true, slug: true, name: true } }) : null;
      if (org) emails = await this.stopAutoRenew(tx, org.id, org.slug, org.name);
      await this.audit.record({
        actorUserId: null,
        action: "ORG_SUBSCRIPTION_NEEDS_REVIEW",
        entity: "Order",
        entityId: order.id,
        affectedUserId: order.userId,
        metadata: { orgId: order.orgId, why: what },
      }, tx);
      return this.notifications.notifyAdmins({
        event: "ORG_PLAN_CHANGED",
        title: "Subscription payment needs review",
        body: `${org?.name ?? "An organization"}'s payment of A$${(order.totalCents / 100).toFixed(2)} (order ${order.id}): ${what} The plan hasn't been changed.`,
        href: "/admin/organizations",
      }, tx);
    });
    for (const input of emails) void this.notifications.notifyEmailAfterCommit(input).catch(() => undefined);
    this.emailAdmins(adminEmails);
  }

  /** Emails the admin alerts written in a transaction, once it has committed.
   *  Money needing a person shouldn't wait on an unread bell notification. */
  private emailAdmins(inputs: NotifyInput[] | undefined) {
    for (const input of inputs ?? [])
      void this.notifications.notifyEmailAfterCommit(input, PAYMENT_ALERT_TEMPLATE).catch(() => undefined);
  }

  /** The organization's owners, plus one other person (`alsoUserId`) if given. */
  private async notifyOwners(tx: Db, org: { id: string; slug: string }, input: Omit<NotifyInput, "userId" | "href">, alsoUserId?: string): Promise<NotifyInput[]> {
    const owners = await tx.orgMember.findMany({
      where: { orgId: org.id, role: "ADMIN", removedAt: null, userId: { not: null } },
      select: { userId: true },
    });
    const out: NotifyInput[] = [];
    for (const userId of new Set([...owners.map((o) => o.userId!), ...(alsoUserId ? [alsoUserId] : [])])) {
      const n: NotifyInput = { ...input, userId, href: `/org/${org.slug}/billing` };
      await this.notifications.notify(n, tx);
      out.push(n);
    }
    return out;
  }

  /** The money is in but no plan change is safe: keep the order PAID, tell
   *  platform admins to refund or apply it by hand. */
  private async needsReview(tx: Db, order: OrderRow, why: string): Promise<NotifyInput[]> {
    this.logger.error(`Org subscription order ${order.id} paid but not applied: ${why}`);
    await this.audit.record({
      actorUserId: null,
      action: "ORG_SUBSCRIPTION_NEEDS_REVIEW",
      entity: "Order",
      entityId: order.id,
      affectedUserId: order.userId,
      metadata: { orgId: order.orgId, planId: order.orgPlanId, why },
    }, tx);
    return (
      (await this.notifications.notifyAdmins({
        event: "ORG_PLAN_CHANGED",
        title: "Subscription payment needs review",
        body: `Order ${order.id} (A$${(order.totalCents / 100).toFixed(2)}) was paid but not applied because ${why}. Refund it or assign the plan manually.`,
        href: "/admin/organizations",
      }, tx)) ?? []
    );
  }
}
