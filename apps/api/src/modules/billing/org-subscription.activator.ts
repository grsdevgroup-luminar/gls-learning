import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import { AuditService } from "../../common/audit/audit.service";
import { NotificationsService, type NotifyInput } from "../notifications/notifications.service";
import type { OrderRow } from "../commerce/orders.repository";
import type { Db } from "../../common/types";
import { applyPlan, graceEndsAt, lockOrg, nextPeriod, planPrice } from "./org-plan";

/** A checkout older than this is stale even if nothing changed since — its
 *  price may be out of date. Longer than gateway sessions (~24h) plus their
 *  webhook retry windows, so a slow but genuine confirmation still applies. */
const ORDER_FRESH_MS = 4 * 24 * 60 * 60 * 1000;

const fmtDate = (d: Date) => d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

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
      const claim = await tx.order.updateMany({
        where: { id: order.id, status: { in: ["PENDING", "FAILED"] } },
        data: { status: "PAID", paidAt: new Date(), providerPaymentId },
      });
      if (claim.count === 0) return;

      const review = (why: string) => this.needsReview(tx, order, why);
      if (!order.orgId || !order.orgPlanId || !order.planInterval) return review("the order is missing its organization or plan");
      if (!(await lockOrg(tx, order.orgId))) return review("the organization no longer exists");

      const org = await tx.organization.findUniqueOrThrow({ where: { id: order.orgId }, include: { plan: true } });
      // FOR SHARE: an admin plan edit (which locks the plan FOR UPDATE and
      // then re-applies its limits) can't interleave with this activation.
      await tx.$queryRaw`SELECT "id" FROM "OrgPlan" WHERE "id" = ${order.orgPlanId} FOR SHARE`;
      const plan = await tx.orgPlan.findUniqueOrThrow({ where: { id: order.orgPlanId } });
      const now = new Date();

      const stale =
        (org.planChangedAt !== null && order.createdAt < org.planChangedAt) ||
        now.getTime() - order.createdAt.getTime() > ORDER_FRESH_MS;

      let title: string;
      let body: string;
      if (!stale) {
        const period = nextPeriod(org, { orgPlanId: plan.id, planInterval: order.planInterval, totalCents: order.totalCents }, now);
        await applyPlan(tx, org.id, plan, { interval: order.planInterval, ...period, orderId: order.id }, now, org.planId !== plan.id);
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
      const owners = await tx.orgMember.findMany({
        where: { orgId: org.id, role: "ADMIN", removedAt: null, userId: { not: null } },
        select: { userId: true },
      });
      for (const { userId } of owners) {
        const input: NotifyInput = { userId: userId!, event: "ORG_PLAN_CHANGED", title, body, href: `/org/${org.slug}/billing` };
        await this.notifications.notify(input, tx);
        emails.push(input);
      }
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
