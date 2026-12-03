import { Prisma } from "@prisma/client";
import {
  toBaseCents,
  type MonthlyEarningsDto,
  type PartnerCampaignPerformanceDto,
  type PartnerCommissionDto,
  type PartnerCommissionStatus,
  type PartnerCommissionTotalsDto,
} from "@grslearning/shared";

/** Fields needed to describe one referred order. */
export const commissionSelect = {
  id: true,
  orderId: true,
  commissionCents: true,
  commissionPercent: true,
  reversedCents: true,
  reversedAt: true,
  status: true,
  createdAt: true,
  order: {
    select: {
      status: true,
      currency: true,
      totalCents: true,
      refundedCents: true,
      paidAt: true,
      campaignId: true,
      campaignCode: true,
      user: { select: { name: true } },
      items: { select: { titleSnapshot: true } },
    },
  },
} satisfies Prisma.DeliveryPartnerReferralSelect;

export type CommissionRow = Prisma.DeliveryPartnerReferralGetPayload<{ select: typeof commissionSelect }>;

/** Order statuses under which a still-PENDING referral can yet be earned:
 *  awaiting payment, or paid with confirmation still to run. */
const PENDING_ORDER_STATUSES = ["PENDING", "PAID", "PARTIALLY_REFUNDED"] as const;

/** Prisma filter for each partner-facing status — the inverse of `commissionStatus`. */
function statusWhere(status: PartnerCommissionStatus): Prisma.DeliveryPartnerReferralWhereInput {
  switch (status) {
    case "PENDING":
      return { status: "PENDING", order: { status: { in: [...PENDING_ORDER_STATUSES] } } };
    case "EARNED":
      return { status: "CONFIRMED" };
    case "PAID_OUT":
      return { status: "PAID" };
    case "REVERSED":
      return { status: "REVERSED", reversedCents: { gt: 0 } };
    case "NOT_EARNED":
      return {
        OR: [
          { status: "PENDING", order: { status: { notIn: [...PENDING_ORDER_STATUSES] } } },
          { status: "REVERSED", reversedCents: 0 },
        ],
      };
  }
}

/** Start (inclusive) and end (exclusive) of a "YYYY-MM" month, in UTC. */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const [y, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
}

export function commissionsWhere(
  partnerId: string,
  filter: { status?: PartnerCommissionStatus; campaignCode?: string; createdAt?: { gte: Date; lt?: Date } } = {},
): Prisma.DeliveryPartnerReferralWhereInput {
  return {
    partnerId,
    ...(filter.createdAt ? { createdAt: filter.createdAt } : {}),
    ...(filter.campaignCode
      ? { order: { campaignCode: { equals: filter.campaignCode, mode: "insensitive" } } }
      : {}),
    ...(filter.status ? { AND: [statusWhere(filter.status)] } : {}),
  };
}

export function commissionStatus(row: CommissionRow): PartnerCommissionStatus {
  switch (row.status) {
    case "CONFIRMED":
      return "EARNED";
    case "PAID":
      return "PAID_OUT";
    case "REVERSED":
      return row.reversedCents > 0 ? "REVERSED" : "NOT_EARNED";
    case "PENDING":
      return (PENDING_ORDER_STATUSES as readonly string[]).includes(row.order.status)
        ? "PENDING"
        : "NOT_EARNED";
  }
}

/** True once the commission was credited to the partner's balance. */
const wasEarned = (s: PartnerCommissionStatus) => s === "EARNED" || s === "PAID_OUT" || s === "REVERSED";

export function toCommissionDto(row: CommissionRow): PartnerCommissionDto {
  const status = commissionStatus(row);
  const orderTotalCents = toBaseCents(row.order.totalCents, row.order.currency);
  const derivedRate = orderTotalCents > 0
    ? Math.round((row.commissionCents / orderTotalCents) * 1000) / 10
    : null;
  return {
    id: row.id,
    orderId: row.orderId,
    date: row.createdAt.toISOString(),
    paidAt: row.order.paidAt?.toISOString() ?? null,
    studentName: row.order.user.name,
    courseTitles: row.order.items.map((i) => i.titleSnapshot),
    campaignCode: row.order.campaignCode,
    orderTotalCents,
    ratePercent: row.commissionPercent ?? derivedRate,
    rateIsDerived: row.commissionPercent === null && derivedRate !== null,
    commissionCents: row.commissionCents,
    reversedCents: row.reversedCents,
    reversedAt: row.reversedAt?.toISOString() ?? null,
    netCents: wasEarned(status) ? row.commissionCents - row.reversedCents : 0,
    status,
  };
}

export function sumCommissions(rows: CommissionRow[]): PartnerCommissionTotalsDto {
  const totals: PartnerCommissionTotalsDto = { count: 0, earnedCents: 0, reversedCents: 0, netCents: 0, pendingCents: 0 };
  for (const row of rows) {
    const status = commissionStatus(row);
    totals.count += 1;
    if (status === "PENDING") totals.pendingCents += row.commissionCents;
    if (!wasEarned(status)) continue;
    totals.earnedCents += row.commissionCents;
    totals.reversedCents += row.reversedCents;
    totals.netCents += row.commissionCents - row.reversedCents;
  }
  return totals;
}

/** Earned commissions per UTC month (by referral date) for the `count`
 *  months ending with `now`'s month, newest first; empty months included. */
export function monthlyCommissions(rows: CommissionRow[], now: Date, count: number): MonthlyEarningsDto[] {
  const months: MonthlyEarningsDto[] = [];
  const byMonth = new Map<string, MonthlyEarningsDto>();
  for (let i = 0; i < count; i++) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7);
    const entry = { month, salesCount: 0, earnedCents: 0, refundedCents: 0, netCents: 0 };
    months.push(entry);
    byMonth.set(month, entry);
  }
  for (const row of rows) {
    if (!wasEarned(commissionStatus(row))) continue;
    const entry = byMonth.get(row.createdAt.toISOString().slice(0, 7));
    if (!entry) continue;
    entry.salesCount += 1;
    entry.earnedCents += row.commissionCents;
    entry.refundedCents += row.reversedCents;
    entry.netCents += row.commissionCents - row.reversedCents;
  }
  return months;
}

/** Lifetime results per campaign, including campaigns with no sales yet. */
export function campaignPerformance(
  campaigns: { id: string; code: string; discountPercent: number; startDate: Date; endDate: Date; active: boolean }[],
  rows: CommissionRow[],
): PartnerCampaignPerformanceDto[] {
  const byId = new Map<string, PartnerCampaignPerformanceDto>(
    campaigns.map((c) => [c.id, {
      campaignId: c.id,
      code: c.code,
      discountPercent: c.discountPercent,
      startDate: c.startDate.toISOString(),
      endDate: c.endDate.toISOString(),
      active: c.active,
      sales: 0,
      revenueCents: 0,
      commissionCents: 0,
      reversedCents: 0,
      pendingCount: 0,
    }]),
  );
  for (const row of rows) {
    const entry = row.order.campaignId ? byId.get(row.order.campaignId) : undefined;
    if (!entry) continue;
    const status = commissionStatus(row);
    if (status === "PENDING") entry.pendingCount += 1;
    if (!wasEarned(status)) continue;
    entry.sales += 1;
    entry.revenueCents += toBaseCents(row.order.totalCents - row.order.refundedCents, row.order.currency);
    entry.commissionCents += row.commissionCents - row.reversedCents;
    entry.reversedCents += row.reversedCents;
  }
  return [...byId.values()].sort((a, b) => b.commissionCents - a.commissionCents || b.startDate.localeCompare(a.startDate));
}
