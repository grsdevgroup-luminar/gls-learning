import { Prisma, type BillingInterval, type OrgPlan } from "@prisma/client";
import { ORG_PLAN_GRACE_DAYS } from "@grslearning/shared";
import type { Db } from "../../common/types";

const DAY_MS = 86_400_000;
/** No carry-over may push a period further than this past its normal end. */
const MAX_CARRY_MS = 5 * 365 * DAY_MS;

/** The Organization columns a plan controls. Every existing guard (seats,
 *  course count, minutes, team users, branding, video storage/streaming)
 *  reads these columns, so applying a plan is the one write that changes
 *  what an org may do. */
export function planLimitsData(plan: OrgPlan) {
  return {
    seatCount: plan.seatLimit,
    courseLimit: plan.courseLimit,
    courseUploadEnabled: plan.courseLimit > 0,
    courseMinutesLimit: plan.courseMinutesLimit,
    staffLimit: plan.staffLimit,
    storageGbLimit: plan.storageGbLimit,
    streamingGbMonthly: plan.streamingGbMonthly,
    uploadMinutesMonthly: plan.uploadMinutesMonthly,
    customCertificatesEnabled: plan.customCertificates,
  } satisfies Prisma.OrganizationUncheckedUpdateInput;
}

/** `from` + 1 or 12 calendar months (UTC), clamped to the month's last day
 *  (31 Jan + 1 month = 28/29 Feb). */
export function addInterval(from: Date, interval: BillingInterval): Date {
  const months = interval === "YEARLY" ? 12 : 1;
  const d = new Date(from);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

export interface CurrentSubscription {
  planId: string | null;
  planPeriodStart: Date | null;
  planPeriodEnd: Date | null;
  planPaidCents: number;
}

/**
 * The period a paid subscription order buys.
 * - Unused paid time is never lost: its value (what was paid × fraction left)
 *   is kept. Same plan → the new period starts when the current one ends.
 *   Different plan → it starts now and the leftover value becomes extra time
 *   at the new plan's rate. Value is conserved, so switching back and forth
 *   can't create time.
 * - Grace days and admin-assigned (unpaid) periods carry no value.
 */
export function nextPeriod(
  current: CurrentSubscription,
  order: { orgPlanId: string; planInterval: BillingInterval; totalCents: number },
  now: Date,
): { start: Date; end: Date; paidCents: number } {
  const { planPeriodStart: start, planPeriodEnd: end } = current;
  const active = !!end && end > now;
  // Renewing the same plan during grace continues from the old end, so grace
  // days aren't free time.
  const renewable = !!end && now < graceEndsAt(end)!;
  const leftoverCents =
    active && start && current.planPaidCents > 0 && end.getTime() > start.getTime()
      ? Math.floor(
          (current.planPaidCents * (end.getTime() - now.getTime())) /
            (end.getTime() - start.getTime()),
        )
      : 0;
  const paidCents = leftoverCents + order.totalCents;

  if (renewable && current.planId === order.orgPlanId) {
    return { start: now, end: addInterval(end!, order.planInterval), paidCents };
  }
  const base = addInterval(now, order.planInterval);
  const periodMs = base.getTime() - now.getTime();
  const carryMs =
    leftoverCents > 0 && order.totalCents > 0
      ? Math.min(MAX_CARRY_MS, Math.floor((leftoverCents / order.totalCents) * periodMs))
      : 0;
  return { start: now, end: new Date(base.getTime() + carryMs), paidCents };
}

export function graceEndsAt(periodEnd: Date | null): Date | null {
  return periodEnd ? new Date(periodEnd.getTime() + ORG_PLAN_GRACE_DAYS * DAY_MS) : null;
}

/** "YYYY-MM" (UTC) — the streaming/upload allowance month. */
export function usageMonth(at: Date = new Date()): string {
  return at.toISOString().slice(0, 7);
}

export function monthStart(at: Date = new Date()): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

export const FREE_PLAN_WHERE = { isFree: true } as const;

export async function findFreePlan(db: Db): Promise<OrgPlan> {
  const plan = await db.orgPlan.findFirst({ where: FREE_PLAN_WHERE });
  // The migration seeds it and the admin API refuses to delete it.
  if (!plan) throw new Error("Free plan is missing — re-run migrations");
  return plan;
}

export interface PlanPeriod {
  interval: BillingInterval | null;
  start: Date | null;
  end: Date | null;
  paidCents: number;
  orderId: string | null;
}

/** The one write that puts an org on a plan: limits + period, together.
 *  `planChanged` false = a renewal of the same plan: planChangedAt stays, so
 *  every payment since the plan started counts as part of the current period
 *  (see OrgBillingService.refundOrder). */
export function applyPlan(db: Db, orgId: string, plan: OrgPlan, period: PlanPeriod, now = new Date(), planChanged = true) {
  return db.organization.update({
    where: { id: orgId },
    data: {
      ...planLimitsData(plan),
      planId: plan.id,
      planInterval: period.interval,
      planPeriodStart: period.start,
      planPeriodEnd: plan.isFree ? null : period.end,
      planPaidCents: plan.isFree ? 0 : period.paidCents,
      planOrderId: period.orderId,
      ...(planChanged ? { planChangedAt: now } : {}),
    },
  });
}

/** Free (or open-ended, unpaid) period. */
export const NO_PERIOD: PlanPeriod = { interval: null, start: null, end: null, paidCents: 0, orderId: null };

/** Price of one period, or null when the plan doesn't offer that interval. */
export function planPrice(plan: Pick<OrgPlan, "monthlyPriceCents" | "yearlyPriceCents">, interval: BillingInterval): number | null {
  const price = interval === "YEARLY" ? plan.yearlyPriceCents : plan.monthlyPriceCents;
  return price && price > 0 ? price : null;
}

/** Row lock so two activations / an activation and the sweep serialise. */
export async function lockOrg(db: Db, orgId: string): Promise<boolean> {
  const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "Organization" WHERE "id" = ${orgId} FOR UPDATE`);
  return rows.length > 0;
}
