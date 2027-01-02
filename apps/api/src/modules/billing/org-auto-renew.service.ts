import { Injectable, Logger } from "@nestjs/common";
import type { OrgAutoRenewal, OrgPlan, Organization, Prisma } from "@prisma/client";
import { BASE_CURRENCY, ORG_AUTO_RENEW_NOTICE_DAYS, formatPlanDate } from "@grslearning/shared";
import type { RequestUser } from "../../common/decorators/decorators";
import { AuditService } from "../../common/audit/audit.service";
import { PrismaService } from "../../prisma/prisma.service";
import { OrdersService } from "../commerce/orders.service";
import type { NotifyInput } from "../notifications/notifications.service";
import { PaymentsService } from "../payment/payments.service";
import {
  autoRenewStopReason,
  isAutoRenewEnabled,
  isCardholderActive,
  type AutoRenewStopReason,
} from "./org-auto-renew";
import { OrgBillingService } from "./org-billing.service";
import { graceEndsAt, lockOrg, planLabel, planPrice } from "./org-plan";

const DAY_MS = 86_400_000;
/** Days after the period ends that the card is tried, all inside the 7-day
 *  grace period, so a failing card never costs the organization more time
 *  than not renewing would. */
const ATTEMPT_DAYS = [0, 3, 5];
/** Nobody is charged sooner than this after their notice, even if the notice
 *  was late (e.g. an admin moved the paid-until date). */
const MIN_NOTICE_MS = DAY_MS;
/** Its own email template; in-app these share the plan events. */
const TEMPLATE = "ORG_AUTO_RENEW";

type OrgWithPlan = Organization & { plan: OrgPlan };
type Consent = OrgAutoRenewal & { org: OrgWithPlan };

const aud = (cents: number) => `A$${(cents / 100).toFixed(2)}`;

/** Completes "Automatic renewal for Acme is off …". */
const STOP_COPY: Record<AutoRenewStopReason, string> = {
  TURNED_OFF: "as requested, and the saved card was removed",
  PLAN_CHANGED: "because the plan changed",
  PRICE_INCREASED: "because the plan's price went up, and we never charge more than you agreed to",
  ORG_SUSPENDED: "because the organization is suspended",
  CARDHOLDER_LEFT: "because the cardholder is no longer on the organization's team",
  PAYMENT_REVERSED: "because a plan payment was refunded or disputed",
  NEEDS_APPROVAL: "because the bank wants the cardholder to approve the payment. Nothing was charged",
  DECLINED: "because the saved card was declined. Nothing was charged",
};

/**
 * Renews organization plans with a card saved at Stripe. Each period gets one
 * Order (unique in the database) and that order one Stripe payment, which can
 * only succeed once, so neither an overlapping run nor a lost reply can charge
 * twice. Paid orders go through OrdersService.fulfill like every other payment.
 */
@Injectable()
export class OrgAutoRenewService {
  private readonly logger = new Logger(OrgAutoRenewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
    private readonly audit: AuditService,
    private readonly billing: OrgBillingService,
  ) {}

  /** Hourly. One organization failing never stops the others.
   *  ponytail: reads every consent each run; page it if there are ever thousands. */
  async run(now = new Date()): Promise<{ checked: number; charged: number; failed: number }> {
    const consents = await this.prisma.orgAutoRenewal.findMany({ include: { org: { include: { plan: true } } } });
    let charged = 0;
    let failed = 0;
    for (const consent of consents) {
      try {
        if (await this.renewOne(consent, now)) charged++;
      } catch (err) {
        failed++;
        this.logger.error(`Automatic renewal failed for organization ${consent.orgId}: ${(err as Error).message}`);
      }
    }
    return { checked: consents.length, charged, failed };
  }

  /** Any team user can turn it off, whoever's card it is. */
  async turnOff(user: RequestUser, idOrSlug: string): Promise<{ ok: true }> {
    const org = await this.billing.findOrg(idOrSlug);
    await this.billing.assertTeam(user, org.id);
    await this.stop(org.id, "TURNED_OFF", user.id);
    return { ok: true };
  }

  /** True when the plan was renewed now. */
  private async renewOne(consent: Consent, now: Date): Promise<boolean> {
    const { org } = consent;
    if (consent.stopReason) {
      await this.cleanUp(consent);
      return false;
    }
    // An earlier charge without a clear answer comes first: until it's known,
    // nothing else may be charged, reminded or cancelled.
    const open = await this.prisma.order.findFirst({
      where: { orgId: org.id, renewalFor: { not: null }, status: "PENDING", providerRef: { not: null } },
      select: { id: true },
    });
    if (open) {
      const { status } = await this.payments.checkRenewal((await this.orders.findById(open.id))!);
      if (status === "PAID") return true;
      if (status === "UNKNOWN" || status === "PROCESSING") return false;
    }

    const reason = autoRenewStopReason(consent, org, await isCardholderActive(this.prisma, consent.userId, org.id));
    if (reason) {
      await this.stop(org.id, reason, null);
      return false;
    }
    if (!(await isAutoRenewEnabled(this.prisma))) return false;

    const end = org.planPeriodEnd!;
    if (consent.remindedFor?.getTime() !== end.getTime()) {
      if (now.getTime() >= end.getTime() - ORG_AUTO_RENEW_NOTICE_DAYS * DAY_MS) await this.remind(consent, now);
      return false;
    }
    if (now < end || now >= graceEndsAt(end)!) return false;
    if (!consent.remindedAt || now.getTime() - consent.remindedAt.getTime() < MIN_NOTICE_MS) return false;
    return this.charge(consent, end, now);
  }

  private async remind(consent: Consent, now: Date): Promise<void> {
    const { org } = consent;
    const end = org.planPeriodEnd!;
    const emails = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.orgAutoRenewal.updateMany({
        where: { id: consent.id, stopReason: null, OR: [{ remindedFor: null }, { remindedFor: { not: end } }] },
        data: { remindedFor: end, remindedAt: now },
      });
      if (!count) return [];
      const price = planPrice(org.plan, consent.interval)!;
      return this.notify(tx, org, consent.userId, {
        event: "ORG_PLAN_EXPIRING",
        title: "Your plan renews soon",
        body: `The ${planLabel(org.plan.name)} for ${org.name} renews automatically on ${formatPlanDate(end)}. We'll charge ${aud(price)} to the card ${consent.cardLabel}. To stop it, turn off automatic renewal in Billing before then.`,
      });
    });
    this.billing.sendEmails(emails, TEMPLATE);
  }

  private async charge(consent: Consent, end: Date, now: Date): Promise<boolean> {
    // Nothing due yet: leave alone anyone paying by hand between attempts.
    const tried = await this.prisma.order.findUnique({
      where: { org_renewal_period: { orgId: consent.orgId, renewalFor: end } },
      select: { renewalAttempts: true },
    });
    if (tried && now.getTime() < end.getTime() + (ATTEMPT_DAYS[tried.renewalAttempts] ?? 0) * DAY_MS) return false;

    // Close checkouts someone left open, so they can't also be paid. Throws
    // when one turns out to be paid: the next run sees the new period.
    await this.billing.settleOlderCheckouts(consent.orgId, { manualOnly: true });

    const claim = await this.claim(consent.id, consent.orgId, end, now);
    if (claim === "EXHAUSTED") await this.stop(consent.orgId, "DECLINED", null);
    if (typeof claim === "string") return false;

    const order = (await this.orders.findById(claim.orderId))!;
    const result = await this.payments.chargeRenewal(order, claim.card);
    if (result.status === "PAID") return true;
    if (result.status !== "DECLINED") return false; // unknown or settling: looked up next run

    void this.audit.record({
      actorUserId: null,
      action: "ORG_AUTO_RENEW_DECLINED",
      entity: "Order",
      entityId: order.id,
      affectedUserId: consent.userId,
      metadata: { orgId: consent.orgId, attempt: order.renewalAttempts, code: result.code },
    });
    const next = ATTEMPT_DAYS[order.renewalAttempts];
    if (result.final || next === undefined) {
      await this.stop(consent.orgId, result.code === "authentication_required" ? "NEEDS_APPROVAL" : "DECLINED", null);
      return false;
    }
    const retryAt = new Date(Math.max(now.getTime(), end.getTime() + next * DAY_MS));
    const { org } = consent;
    this.billing.sendEmails(
      await this.prisma.$transaction((tx) =>
        this.notify(tx, org, consent.userId, {
          event: "ORG_PLAN_EXPIRING",
          title: "We couldn't renew your plan",
          body: `The card ${consent.cardLabel} was declined for the ${planLabel(org.plan.name)} for ${org.name} (${aud(order.totalCents)}). Nothing was charged. We'll try again on ${formatPlanDate(retryAt)}, or you can renew now in Billing. Your limits stay until ${formatPlanDate(graceEndsAt(end)!)}.`,
        }),
      ),
      TEMPLATE,
    );
    return false;
  }

  /** Takes the next attempt for this period, if one is due. Everything that
   *  allows the charge is read again here under the organization's lock, so a
   *  change made since the run started (turned off, plan or price changed,
   *  renewed by hand) wins. */
  private claim(
    consentId: string,
    orgId: string,
    end: Date,
    now: Date,
  ): Promise<"SKIP" | "EXHAUSTED" | { orderId: string; card: { customerId: string; paymentMethodId: string } }> {
    return this.prisma.$transaction(async (tx) => {
      if (!(await lockOrg(tx, orgId))) return "SKIP";
      const consent = await tx.orgAutoRenewal.findUnique({ where: { id: consentId }, include: { org: { include: { plan: true } } } });
      if (!consent || consent.org.planPeriodEnd?.getTime() !== end.getTime()) return "SKIP";
      if (!(await isAutoRenewEnabled(tx))) return "SKIP";
      if (autoRenewStopReason(consent, consent.org, await isCardholderActive(tx, consent.userId, orgId))) return "SKIP";

      const existing = await tx.order.findUnique({ where: { org_renewal_period: { orgId, renewalFor: end } } });
      const attempts = existing?.renewalAttempts ?? 0;
      if (existing) {
        if (existing.status !== "PENDING" && existing.status !== "FAILED") return "SKIP";
        // Opened under an earlier consent: its terms aren't this one's.
        if (
          existing.userId !== consent.userId ||
          existing.orgPlanId !== consent.planId ||
          existing.planInterval !== consent.interval ||
          existing.totalCents > consent.maxCents
        )
          return "SKIP";
        if (attempts >= ATTEMPT_DAYS.length) return "EXHAUSTED";
      }
      if (now.getTime() < end.getTime() + ATTEMPT_DAYS[attempts] * DAY_MS) return "SKIP";

      const price = planPrice(consent.org.plan, consent.interval)!;
      const order = existing
        ? await tx.order.update({ where: { id: existing.id }, data: { status: "PENDING", renewalAttempts: attempts + 1 } })
        : await tx.order.create({
            data: {
              userId: consent.userId,
              purpose: "ORG_SUBSCRIPTION",
              orgId,
              orgPlanId: consent.planId,
              planInterval: consent.interval,
              gateway: "STRIPE",
              subtotalCents: price,
              totalCents: price,
              currency: BASE_CURRENCY,
              renewalFor: end,
              renewalAttempts: 1,
            },
          });
      await this.audit.record({
        actorUserId: null,
        action: "ORG_AUTO_RENEW_CHARGE",
        entity: "Order",
        entityId: order.id,
        affectedUserId: consent.userId,
        metadata: { orgId, attempt: order.renewalAttempts, totalCents: order.totalCents },
      }, tx);
      return { orderId: order.id, card: { customerId: consent.stripeCustomerId, paymentMethodId: consent.stripePaymentMethodId } };
    });
  }

  /** Ends the consent first (nothing can be charged after this commits), then
   *  removes the card at Stripe. */
  private async stop(orgId: string, reason: AutoRenewStopReason, actorUserId: string | null): Promise<void> {
    const emails = await this.prisma.$transaction(async (tx) => {
      await lockOrg(tx, orgId);
      const consent = await tx.orgAutoRenewal.findUnique({ where: { orgId }, include: { org: { include: { plan: true } } } });
      // A paid order still waiting for its card to be saved must not turn it back on.
      if (reason === "TURNED_OFF")
        await tx.order.updateMany({ where: { orgId, status: "PAID", autoRenewRequested: true }, data: { autoRenewRequested: false } });
      if (!consent || consent.stopReason) return [];
      await tx.orgAutoRenewal.update({ where: { id: consent.id }, data: { stopReason: reason } });
      await this.audit.record({
        actorUserId,
        action: "ORG_AUTO_RENEW_OFF",
        entity: "Organization",
        entityId: orgId,
        affectedUserId: consent.userId,
        metadata: { reason },
      }, tx);
      const { org } = consent;
      const until = org.planPeriodEnd && !org.plan.isFree
        ? ` The ${planLabel(org.plan.name)} ${org.planPeriodEnd > new Date() ? "runs until" : "ended on"} ${formatPlanDate(org.planPeriodEnd)}; renew it in Billing to keep your limits.`
        : "";
      return this.notify(tx, org, consent.userId, {
        event: "ORG_PLAN_CHANGED",
        title: "Automatic renewal is off",
        body: `Automatic renewal for ${org.name} is off ${STOP_COPY[reason]}.${until}`,
      });
    });
    this.billing.sendEmails(emails, TEMPLATE);
    const stopped = await this.prisma.orgAutoRenewal.findUnique({ where: { orgId } });
    if (stopped?.stopReason)
      await this.cleanUp(stopped).catch((err) =>
        this.logger.warn(`Removing the saved card for organization ${orgId} will be retried: ${(err as Error).message}`),
      );
  }

  /** Cancels an unfinished automatic payment and removes the card at Stripe,
   *  then deletes the consent. Runs again every hour until it works. */
  private async cleanUp(consent: OrgAutoRenewal): Promise<void> {
    const unfinished = await this.prisma.order.findMany({
      where: { orgId: consent.orgId, renewalFor: { not: null }, status: "PENDING" },
      select: { id: true },
    });
    for (const { id } of unfinished) {
      const order = (await this.orders.findById(id))!;
      const resolution = await this.payments.reconcilePendingPayment(order);
      if (resolution.status === "PAID") await this.orders.fulfill(order.id, resolution.providerPaymentId);
      else await this.prisma.order.updateMany({ where: { id, status: "PENDING" }, data: { status: "FAILED" } });
    }
    await this.payments.removeSavedCard(consent.stripePaymentMethodId);
    // Only this card's row: a new consent may have replaced it meanwhile.
    await this.prisma.orgAutoRenewal.deleteMany({
      where: { id: consent.id, stripePaymentMethodId: consent.stripePaymentMethodId, stopReason: { not: null } },
    });
  }

  /** The owners, and the cardholder when that's another team user. */
  private notify(
    tx: Prisma.TransactionClient,
    org: OrgWithPlan,
    cardholderId: string,
    input: Omit<NotifyInput, "userId" | "href">,
  ): Promise<NotifyInput[]> {
    return this.billing.notifyOwners(tx, org, input, cardholderId);
  }
}
