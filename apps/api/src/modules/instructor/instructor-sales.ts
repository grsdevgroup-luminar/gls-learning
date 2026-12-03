import { Prisma } from "@prisma/client";
import {
  toBaseCents,
  type InstructorCourseEarningsDto,
  type InstructorMonthlyEarningsDto,
  type InstructorSaleDto,
  type InstructorSalesTotalsDto,
} from "@grslearning/shared";

/** Order statuses that ever credited instructor earnings. */
const SALE_STATUSES = ["PAID", "PARTIALLY_REFUNDED", "REFUNDED"] as const;

/** Fields needed to rebuild one sale's earnings. */
export const saleSelect = {
  id: true,
  courseId: true,
  titleSnapshot: true,
  priceCents: true,
  netPriceCents: true,
  creditPriceCents: true,
  refundedCents: true,
  creditRestoredCents: true,
  order: {
    select: {
      id: true,
      status: true,
      currency: true,
      discountCents: true,
      creditAppliedCents: true,
      couponCode: true,
      campaignCode: true,
      paidAt: true,
      createdAt: true,
      user: { select: { name: true } },
      _count: { select: { items: true } },
    },
  },
} satisfies Prisma.OrderItemSelect;

export type SaleRow = Prisma.OrderItemGetPayload<{ select: typeof saleSelect }>;

/** Start (inclusive) and end (exclusive) of a "YYYY-MM" month, in UTC. */
export function monthRange(month: string): { gte: Date; lt: Date } {
  const [y, m] = month.split("-").map(Number);
  return { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) };
}

/** Course sales owned by `instructorId`. Excludes duplicate payments, which
 *  orders.service marks REFUNDED and returns as credit without fulfilling, so
 *  they never credited earnings: a genuinely refunded order always has at
 *  least one item with cash refunded or credit restored. */
export function salesWhere(
  instructorId: string,
  filter: { courseId?: string; paidAt?: { gte: Date; lt?: Date } } = {},
): Prisma.OrderItemWhereInput {
  return {
    course: { instructorId },
    ...(filter.courseId ? { courseId: filter.courseId } : {}),
    order: {
      status: { in: [...SALE_STATUSES] },
      ...(filter.paidAt ? { paidAt: filter.paidAt } : {}),
      NOT: {
        status: "REFUNDED",
        items: {
          none: { OR: [{ refundedCents: { gt: 0 } }, { creditRestoredCents: { gt: 0 } }] },
        },
      },
    },
  };
}

/**
 * Earnings credited and reversed for one sale, in AUD cents. Mirrors
 * OrdersService.fulfill (credits `netPriceCents ?? priceCents`) and
 * AdminService.buildRefundPlan (cumulative earningsReversalCents), so the
 * net of every sale sums to the instructor's lifetime earnings.
 */
export function saleEarnings(row: SaleRow): { earnedCents: number; refundedCents: number } {
  const { order } = row;
  const earned = row.netPriceCents ?? row.priceCents;

  let reversed: number;
  if (row.netPriceCents !== null) {
    reversed = row.refundedCents + row.creditRestoredCents;
  } else {
    // Legacy item: fulfillment credited the pre-discount price, and refunds
    // reversed it in proportion to the cash refunded.
    const single = order._count.items === 1;
    const netPrice = single ? row.priceCents - order.discountCents : row.priceCents;
    const credit = row.creditPriceCents ?? (single ? order.creditAppliedCents : 0);
    const cashPrice = netPrice - credit;
    reversed = cashPrice === 0
      ? row.creditRestoredCents
      : Math.round((row.priceCents * row.refundedCents) / cashPrice);
  }

  return {
    earnedCents: toBaseCents(earned, order.currency),
    refundedCents: toBaseCents(reversed, order.currency),
  };
}

export function toSaleDto(row: SaleRow): InstructorSaleDto {
  const { order } = row;
  const { earnedCents, refundedCents } = saleEarnings(row);
  const netCents = earnedCents - refundedCents;
  const status = refundedCents === 0
    ? "PAID"
    : netCents <= 0 ? "REFUNDED" : "PARTIALLY_REFUNDED";
  return {
    id: row.id,
    orderId: order.id,
    date: (order.paidAt ?? order.createdAt).toISOString(),
    courseId: row.courseId,
    courseTitle: row.titleSnapshot,
    studentName: order.user.name,
    channel: order.campaignCode ? "PARTNER" : order.couponCode ? "COUPON" : "DIRECT",
    code: order.campaignCode ?? order.couponCode,
    listPriceCents: toBaseCents(row.priceCents, order.currency),
    earnedCents,
    refundedCents,
    netCents,
    status,
  };
}

export function emptyTotals(): InstructorSalesTotalsDto {
  return { salesCount: 0, earnedCents: 0, refundedCents: 0, netCents: 0 };
}

function addTo(totals: InstructorSalesTotalsDto, row: SaleRow): void {
  const { earnedCents, refundedCents } = saleEarnings(row);
  totals.salesCount += 1;
  totals.earnedCents += earnedCents;
  totals.refundedCents += refundedCents;
  totals.netCents += earnedCents - refundedCents;
}

export function sumSales(rows: SaleRow[]): InstructorSalesTotalsDto {
  const totals = emptyTotals();
  for (const row of rows) addTo(totals, row);
  return totals;
}

/** The `count` UTC months ending with the month of `now`, newest first;
 *  months without sales are included as zeroes. */
export function monthlyBreakdown(
  rows: SaleRow[],
  now: Date,
  count: number,
): InstructorMonthlyEarningsDto[] {
  const months: InstructorMonthlyEarningsDto[] = [];
  const byMonth = new Map<string, InstructorMonthlyEarningsDto>();
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const month = d.toISOString().slice(0, 7);
    const entry = { month, ...emptyTotals() };
    months.push(entry);
    byMonth.set(month, entry);
  }
  for (const row of rows) {
    const month = (row.order.paidAt ?? row.order.createdAt).toISOString().slice(0, 7);
    const entry = byMonth.get(month);
    if (entry) addTo(entry, row);
  }
  return months;
}

/**
 * Per-course earnings from the sales in `rows`, highest net first. Every
 * course with a sale appears (whatever its status now), plus published,
 * unarchived courses with no sales yet — so the course nets always add up
 * to the period's total.
 */
export function courseBreakdown(
  rows: SaleRow[],
  courses: { id: string; title: string; status: string; archivedAt: Date | null }[],
): InstructorCourseEarningsDto[] {
  const byId = new Map<string, InstructorCourseEarningsDto>();
  const entryFor = (courseId: string, fallbackTitle: string) => {
    let entry = byId.get(courseId);
    if (!entry) {
      const course = courses.find((c) => c.id === courseId);
      entry = {
        courseId,
        title: course?.title ?? fallbackTitle,
        status: course?.status ?? "DRAFT",
        archived: course ? course.archivedAt !== null : true,
        ...emptyTotals(),
      };
      byId.set(courseId, entry);
    }
    return entry;
  };
  for (const row of rows) addTo(entryFor(row.courseId, row.titleSnapshot), row);
  for (const c of courses) {
    if (c.status === "PUBLISHED" && c.archivedAt === null) entryFor(c.id, c.title);
  }
  return [...byId.values()].sort(
    (a, b) => b.netCents - a.netCents || b.salesCount - a.salesCount || a.title.localeCompare(b.title),
  );
}
