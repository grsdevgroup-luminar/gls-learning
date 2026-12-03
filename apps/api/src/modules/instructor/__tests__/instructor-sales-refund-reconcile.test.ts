import { describe, expect, it, vi } from "vitest";
import { toBaseCents } from "@grslearning/shared";
import type { AdminRepository } from "../../admin/admin.repository";
import type { CreditsService } from "../../credits/credits.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { OrganizationsService } from "../../organizations/organizations.service";
import type { DeliveryPartnerService } from "../../delivery-partner/delivery-partner.service";
import { AdminService } from "../../admin/admin.service";
import { courseBreakdown, saleEarnings, toSaleDto, type SaleRow } from "../instructor-sales";

/**
 * Drives the real AdminService refund flow against an in-memory order and
 * checks the sales-history numbers equal what refunds actually deducted from
 * the instructor's balance — sale by sale, after every refund step.
 */

interface Item {
  id: string;
  courseId: string;
  titleSnapshot: string;
  priceCents: number;
  netPriceCents: number | null;
  creditPriceCents: number | null;
  refundedCents: number;
  creditRestoredCents: number;
}

function setup(order: {
  currency?: string;
  discountCents?: number;
  creditAppliedCents?: number;
  totalCents: number;
  items: Omit<Item, "titleSnapshot" | "refundedCents" | "creditRestoredCents">[];
}) {
  const state = {
    id: "order_1",
    userId: "student_1",
    status: "PAID",
    gateway: "stripe",
    subtotalCents: order.items.reduce((s, i) => s + i.priceCents, 0),
    discountCents: order.discountCents ?? 0,
    creditAppliedCents: order.creditAppliedCents ?? 0,
    totalCents: order.totalCents,
    currency: order.currency ?? "AUD",
    couponCode: null,
    campaignCode: null,
    refundedCents: 0,
    refundVersion: 0,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    paidAt: new Date("2026-11-01T00:00:00Z"),
    items: order.items.map((i): Item => ({ ...i, titleSnapshot: i.id, refundedCents: 0, creditRestoredCents: 0 })),
  };
  /** AUD cents actually taken off the instructor's balance, per course. */
  const deducted = new Map<string, number>();
  /** AUD cents taken off each course's revenue counter by refunds. */
  const courseRevenueReversed = new Map<string, number>();

  const repo = {
    runTransaction: vi.fn((fn: (tx: never) => unknown) => fn({} as never)),
    findOrderWithItems: vi.fn(async () => structuredClone(state)),
    findOrderWithItemsOrThrow: vi.fn(async () => structuredClone(state)),
    updateOrderRefundState: vi.fn(async (_id: string, _r: number, _v: number, data: { status: string; refundedCents: number }) => {
      state.status = data.status;
      state.refundedCents = data.refundedCents;
      state.refundVersion += 1;
      return { count: 1 };
    }),
    incrementOrderItemRefunded: vi.fn(async (itemId: string, amount: number, credit: number) => {
      const item = state.items.find((i) => i.id === itemId)!;
      item.refundedCents += amount;
      item.creditRestoredCents += credit;
      return item;
    }),
    decrementCourseOnRefund: vi.fn(async (courseId: string, amount: number) => {
      courseRevenueReversed.set(courseId, (courseRevenueReversed.get(courseId) ?? 0) + amount);
      return { instructorId: `instr_${courseId}` };
    }),
    decrementInstructorOnRefund: vi.fn(async (instructorId: string, amount: number) => {
      const courseId = instructorId.replace("instr_", "");
      deducted.set(courseId, (deducted.get(courseId) ?? 0) + amount);
    }),
    decrementStudentTotalSpent: vi.fn(async () => undefined),
    deleteEnrollmentsForRefund: vi.fn(async () => undefined),
    findReferralForOrder: vi.fn(async () => null),
  } as unknown as AdminRepository;

  const service = new AdminService(
    repo,
    { grantRefund: vi.fn(async () => undefined) } as unknown as CreditsService,
    { notify: vi.fn(async () => undefined), notifyEmailAfterCommit: vi.fn(async () => undefined) } as unknown as NotificationsService,
    {} as OrganizationsService,
    {} as DeliveryPartnerService,
  );

  const refund = (items: { orderItemId: string; amountCents: number }[]) =>
    service.refundOrder("order_1", { comment: "test", items }, "admin_1");

  /** The row the sales-history query would load for this item right now. */
  const row = (itemId: string): SaleRow => {
    const item = state.items.find((i) => i.id === itemId)!;
    return {
      ...item,
      order: {
        id: state.id,
        status: state.status,
        currency: state.currency,
        discountCents: state.discountCents,
        creditAppliedCents: state.creditAppliedCents,
        couponCode: null,
        campaignCode: null,
        paidAt: state.paidAt,
        createdAt: state.createdAt,
        user: { name: "Student" },
        _count: { items: state.items.length },
      },
    } as unknown as SaleRow;
  };

  const expectReconciled = (itemId: string) => {
    const item = state.items.find((i) => i.id === itemId)!;
    expect(saleEarnings(row(itemId)).refundedCents).toBe(deducted.get(item.courseId) ?? 0);

    // "Earnings by course" moves with every refund and matches the course's
    // own revenue counter (credited at fulfilment, reduced by refunds).
    const courses = courseBreakdown(state.items.map((i) => row(i.id)), []);
    for (const i of state.items) {
      const entry = courses.find((c) => c.courseId === i.courseId)!;
      const fulfilled = toBaseCents(i.netPriceCents ?? i.priceCents, state.currency);
      expect(entry.refundedCents).toBe(courseRevenueReversed.get(i.courseId) ?? 0);
      expect(entry.netCents).toBe(fulfilled - (courseRevenueReversed.get(i.courseId) ?? 0));
    }
  };

  return { state, refund, row, expectReconciled };
}

describe("sales history reconciles with real refunds", () => {
  it("discounted course: partial then final refund", async () => {
    const t = setup({ totalCents: 800, discountCents: 200, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: 800, creditPriceCents: 0 },
    ] });
    await t.refund([{ orderItemId: "i1", amountCents: 300 }]);
    t.expectReconciled("i1");
    expect(toSaleDto(t.row("i1"))).toMatchObject({ status: "PARTIALLY_REFUNDED", earnedCents: 800, refundedCents: 300, netCents: 500 });

    await t.refund([{ orderItemId: "i1", amountCents: 500 }]);
    t.expectReconciled("i1");
    expect(toSaleDto(t.row("i1"))).toMatchObject({ status: "REFUNDED", netCents: 0 });
  });

  it("course paid partly with store credit: credit restored on the final refund", async () => {
    const t = setup({ totalCents: 700, creditAppliedCents: 300, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: 1000, creditPriceCents: 300 },
    ] });
    await t.refund([{ orderItemId: "i1", amountCents: 200 }]);
    t.expectReconciled("i1");
    await t.refund([{ orderItemId: "i1", amountCents: 500 }]);
    t.expectReconciled("i1");
    expect(toSaleDto(t.row("i1"))).toMatchObject({ status: "REFUNDED", refundedCents: 1000, netCents: 0 });
  });

  it("course paid entirely with store credit", async () => {
    const t = setup({ totalCents: 0, creditAppliedCents: 1000, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: 1000, creditPriceCents: 1000 },
    ] });
    await t.refund([{ orderItemId: "i1", amountCents: 0 }]);
    t.expectReconciled("i1");
    expect(toSaleDto(t.row("i1")).status).toBe("REFUNDED");
  });

  it("multi-course order: refunding one course leaves the other untouched", async () => {
    const t = setup({ totalCents: 1500, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: 1000, creditPriceCents: 0 },
      { id: "i2", courseId: "c2", priceCents: 500, netPriceCents: 500, creditPriceCents: 0 },
    ] });
    await t.refund([{ orderItemId: "i1", amountCents: 1000 }]);
    t.expectReconciled("i1");
    t.expectReconciled("i2");
    expect(toSaleDto(t.row("i1")).status).toBe("REFUNDED");
    expect(toSaleDto(t.row("i2"))).toMatchObject({ status: "PAID", netCents: 500 });
  });

  it("earnings by course drops for the refunded course only", async () => {
    const t = setup({ totalCents: 1500, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: 1000, creditPriceCents: 0 },
      { id: "i2", courseId: "c2", priceCents: 500, netPriceCents: 500, creditPriceCents: 0 },
    ] });
    const byCourse = () =>
      Object.fromEntries(courseBreakdown([t.row("i1"), t.row("i2")], []).map((c) => [c.courseId, c.netCents]));
    expect(byCourse()).toEqual({ c1: 1000, c2: 500 });
    await t.refund([{ orderItemId: "i1", amountCents: 400 }]);
    expect(byCourse()).toEqual({ c1: 600, c2: 500 });
    await t.refund([{ orderItemId: "i1", amountCents: 600 }]);
    expect(byCourse()).toEqual({ c1: 0, c2: 500 });
  });

  it("legacy discounted order (no recorded split): proportional reversal over several refunds", async () => {
    const t = setup({ totalCents: 700, discountCents: 300, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: null, creditPriceCents: null },
    ] });
    for (const amount of [233, 101, 366]) {
      await t.refund([{ orderItemId: "i1", amountCents: amount }]);
      t.expectReconciled("i1");
    }
    expect(toSaleDto(t.row("i1"))).toMatchObject({ status: "REFUNDED", earnedCents: 1000, netCents: 0 });
  });

  it("legacy USD order: single refund converts identically", async () => {
    const t = setup({ currency: "USD", totalCents: 1000, items: [
      { id: "i1", courseId: "c1", priceCents: 1000, netPriceCents: null, creditPriceCents: null },
    ] });
    await t.refund([{ orderItemId: "i1", amountCents: 1000 }]);
    t.expectReconciled("i1");
    expect(toSaleDto(t.row("i1")).netCents).toBe(0);
  });
});
