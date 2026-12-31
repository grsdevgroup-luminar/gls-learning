import { Prisma, type BillingInterval, type OrgPlan, type Organization } from "@prisma/client";
import { ORG_PLAN_GRACE_DAYS, addInterval } from "@grslearning/shared";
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
  } satisfies Prisma.OrganizationUncheckedUpdateInput;
}

export { addInterval } from "@grslearning/shared";

export interface CurrentSubscription {
  planId: string | null;
  planPeriodStart: Date | null;
  planPeriodEnd: Date | null;
  planPaidCents: number;
}

/** What's left at `now` of the money paid for the current period. */
export function remainingCents({ planPeriodStart: start, planPeriodEnd: end, planPaidCents: paid }: Omit<CurrentSubscription, "planId">, now: Date): number {
  if (!start || !end || end <= now || paid <= 0 || end <= start) return 0;
  return Math.floor((paid * (end.getTime() - now.getTime())) / (end.getTime() - start.getTime()));
}

export interface PlanPayment {
  id: string;
  totalCents: number;
  paidAt: Date | null;
  planCarriedCents: number | null;
}

/**
 * The payments that still have unused time in the org's current period.
 * `value` is what the payment put into the current plan (its total, or what was
 * carried over when the org switched plans); `unused` is how much of that is
 * left. Older payments are used up first. `payments` = the org's PAID plan orders.
 */
export function unusedPayments(
  org: Omit<CurrentSubscription, "planId"> & { planOrderId: string | null; planChangedAt: Date | null },
  payments: PlanPayment[],
  now: Date,
): Map<string, { value: number; unused: number }> {
  const out = new Map<string, { value: number; unused: number }>();
  let left = remainingCents(org, now);
  const newestFirst = payments
    .filter((p) =>
      p.id === org.planOrderId ||
      (p.planCarriedCents ?? 0) > 0 ||
      (!!org.planChangedAt && !!p.paidAt && p.paidAt >= org.planChangedAt))
    .sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0));
  for (const p of newestFirst) {
    if (left <= 0) break;
    const value = p.planCarriedCents ?? p.totalCents;
    const unused = Math.min(value, left);
    if (unused > 0) out.set(p.id, { value, unused });
    left -= unused;
  }
  return out;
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
  const { planPeriodEnd: end } = current;
  // Renewing the same plan during grace continues from the old end, so grace
  // days aren't free time.
  const renewable = !!end && now < graceEndsAt(end)!;
  const leftoverCents = remainingCents(current, now);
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
 *  (see unusedPayments). Otherwise value carried into the old plan is cleared.
 *  Moving to a smaller streaming allowance starts it afresh, so what was
 *  streamed on the bigger plan can't pause the org's videos on the spot. */
export async function applyPlan(db: Db, orgId: string, plan: OrgPlan, period: PlanPeriod, now = new Date(), planChanged = true) {
  if (planChanged)
    await db.order.updateMany({ where: { orgId, planCarriedCents: { gt: 0 } }, data: { planCarriedCents: 0 } });
  if (plan.streamingGbMonthly !== null)
    await db.organization.updateMany({
      where: { id: orgId, OR: [{ streamingGbMonthly: null }, { streamingGbMonthly: { gt: plan.streamingGbMonthly } }] },
      data: { streamingBytesMonth: 0 },
    });
  // The status label follows the plan: Free is the trial, any other plan is
  // Active. A suspension is an admin decision and is never changed here.
  await db.organization.updateMany({
    where: { id: orgId, status: { not: "SUSPENDED" } },
    data: { status: plan.isFree ? "TRIAL" : "ACTIVE" },
  });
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

/** applyPlan for a period that keeps the unused paid value (`period.paidCents`
 *  includes it): on a plan switch, records how much of each earlier payment
 *  carried over so a refund can take exactly that back. */
export async function applyPlanKeepingValue(db: Db, org: Organization, plan: OrgPlan, period: PlanPeriod, now: Date) {
  const switched = org.planId !== plan.id;
  // Read before applyPlan clears what the old plan carried.
  const carried = switched && !plan.isFree && period.end && remainingCents(org, now) > 0
    ? unusedPayments(org, await db.order.findMany({
        where: { orgId: org.id, purpose: "ORG_SUBSCRIPTION", status: "PAID", ...(period.orderId ? { id: { not: period.orderId } } : {}) },
        select: { id: true, totalCents: true, paidAt: true, planCarriedCents: true },
      }), now)
    : [];
  const updated = await applyPlan(db, org.id, plan, period, now, switched);
  for (const [id, { unused }] of carried) await db.order.update({ where: { id }, data: { planCarriedCents: unused } });
  return updated;
}

/** A plan's name for messages: "Standard plan", but a name that already
 *  ends in "plan" (most custom plans) is left alone, so it never reads
 *  "Custom Plan plan". */
export function planLabel(name: string | null | undefined): string {
  const n = (name ?? "").trim();
  if (!n) return "plan";
  return /\bplan$/i.test(n) ? n : `${n} plan`;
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

/** Tells owners what a move to this plan means for their own videos. */
export function streamingNote(plan: Pick<OrgPlan, "name" | "streamingGbMonthly">): string {
  return plan.streamingGbMonthly === null
    ? ""
    : ` On the ${planLabel(plan.name)} your own course videos can stream ${plan.streamingGbMonthly} GB a month; once that's used they pause until the next month.`;
}
