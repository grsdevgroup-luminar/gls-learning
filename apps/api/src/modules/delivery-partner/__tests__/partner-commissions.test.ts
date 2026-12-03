import { describe, expect, it } from "vitest";
import { PARTNER_COMMISSION_STATUSES } from "@grslearning/shared";
import {
  campaignPerformance,
  commissionStatus,
  commissionsWhere,
  monthlyCommissions,
  sumCommissions,
  toCommissionDto,
  type CommissionRow,
} from "../partner-commissions";

function row(
  overrides: Partial<Omit<CommissionRow, "order">> = {},
  order: Partial<CommissionRow["order"]> = {},
): CommissionRow {
  return {
    id: "ref_1",
    orderId: "order_1",
    commissionCents: 100,
    commissionPercent: 10,
    reversedCents: 0,
    reversedAt: null,
    status: "CONFIRMED",
    createdAt: new Date("2026-11-10T00:00:00Z"),
    ...overrides,
    order: {
      status: "PAID",
      currency: "AUD",
      totalCents: 1000,
      refundedCents: 0,
      paidAt: new Date("2026-11-10T00:05:00Z"),
      campaignId: "camp_1",
      campaignCode: "SPRING10",
      user: { name: "Sam Student" },
      items: [{ titleSnapshot: "Course A" }, { titleSnapshot: "Course B" }],
      ...order,
    },
  } as CommissionRow;
}

describe("commissionStatus", () => {
  it.each([
    ["PENDING", "PENDING", 0, "PENDING"],
    ["PENDING", "PAID", 0, "PENDING"], // paid, confirmation outstanding
    ["PENDING", "FAILED", 0, "NOT_EARNED"], // abandoned checkout
    ["PENDING", "REFUNDED", 0, "NOT_EARNED"], // duplicate payment
    ["CONFIRMED", "PAID", 0, "EARNED"],
    ["CONFIRMED", "PARTIALLY_REFUNDED", 40, "EARNED"],
    ["PAID", "PAID", 0, "PAID_OUT"],
    ["REVERSED", "REFUNDED", 100, "REVERSED"],
    ["REVERSED", "REFUNDED", 0, "NOT_EARNED"], // closed before it was ever earned
  ] as const)("referral %s + order %s (reversed %i) → %s", (status, orderStatus, reversedCents, expected) => {
    expect(commissionStatus(row({ status, reversedCents }, { status: orderStatus }))).toBe(expected);
  });
});

describe("statusWhere is the inverse of commissionStatus", () => {
  // Every (referral, order) combination lands in exactly one status filter.
  const referralStatuses = ["PENDING", "CONFIRMED", "PAID", "REVERSED"] as const;
  const orderStatuses = ["PENDING", "PAID", "PARTIALLY_REFUNDED", "REFUNDED", "FAILED"] as const;
  const matches = (where: Record<string, unknown>, r: CommissionRow): boolean => {
    for (const [key, cond] of Object.entries(where)) {
      if (key === "partnerId") continue;
      if (key === "AND") return (cond as Record<string, unknown>[]).every((w) => matches(w, r));
      if (key === "OR") { if (!(cond as Record<string, unknown>[]).some((w) => matches(w, r))) return false; continue; }
      if (key === "order") { if (!matches(cond as Record<string, unknown>, r.order as never)) return false; continue; }
      const value = (r as unknown as Record<string, unknown>)[key];
      if (typeof cond === "object" && cond !== null) {
        const c = cond as { in?: unknown[]; notIn?: unknown[]; gt?: number };
        if (c.in && !c.in.includes(value)) return false;
        if (c.notIn && c.notIn.includes(value)) return false;
        if (c.gt !== undefined && !((value as number) > c.gt)) return false;
      } else if (value !== cond) return false;
    }
    return true;
  };

  for (const rs of referralStatuses) {
    for (const os of orderStatuses) {
      for (const reversed of [0, 50]) {
        it(`${rs}/${os}/${reversed}`, () => {
          const r = row({ status: rs, reversedCents: reversed }, { status: os });
          const hits = PARTNER_COMMISSION_STATUSES.filter((s) => matches(commissionsWhere("p", { status: s }), r));
          expect(hits).toEqual([commissionStatus(r)]);
        });
      }
    }
  }
});

describe("toCommissionDto", () => {
  it("lists every course and the recorded rate", () => {
    expect(toCommissionDto(row())).toMatchObject({
      courseTitles: ["Course A", "Course B"],
      campaignCode: "SPRING10",
      ratePercent: 10,
      rateIsDerived: false,
      netCents: 100,
    });
  });

  it("derives the rate for rows created before it was recorded", () => {
    expect(toCommissionDto(row({ commissionPercent: null, commissionCents: 75 }))).toMatchObject({
      ratePercent: 7.5,
      rateIsDerived: true,
    });
  });

  it("nets out refunds and shows nothing earned for pending or unearned rows", () => {
    expect(toCommissionDto(row({ reversedCents: 40 })).netCents).toBe(60);
    expect(toCommissionDto(row({ status: "PENDING" }, { status: "PENDING" })).netCents).toBe(0);
    expect(toCommissionDto(row({ status: "PENDING" }, { status: "FAILED" })).netCents).toBe(0);
  });
});

describe("totals", () => {
  it("net equals what confirmations minus refund reversals added to the balance", () => {
    const rows = [
      row(), // +100
      row({ id: "r2", status: "PAID" }), // +100 (paid out still counts as earned)
      row({ id: "r3", reversedCents: 40 }), // +100 −40
      row({ id: "r4", status: "REVERSED", reversedCents: 100 }), // +100 −100
      row({ id: "r5", status: "PENDING" }, { status: "PENDING" }), // pending, not earned
      row({ id: "r6", status: "PENDING" }, { status: "FAILED" }), // abandoned
      row({ id: "r7", status: "REVERSED", reversedCents: 0 }, { status: "REFUNDED" }), // closed unearned
    ];
    expect(sumCommissions(rows)).toEqual({
      count: 7,
      earnedCents: 400,
      reversedCents: 140,
      netCents: 260,
      pendingCents: 100,
    });
  });

  it("buckets earned commission by month, newest first", () => {
    const months = monthlyCommissions(
      [row(), row({ id: "r2", createdAt: new Date("2026-10-31T23:00:00Z") }), row({ id: "r3", status: "PENDING" }, { status: "PENDING" })],
      new Date("2026-12-03T00:00:00Z"),
      3,
    );
    expect(months.map((m) => [m.month, m.salesCount, m.netCents])).toEqual([
      ["2026-12", 0, 0],
      ["2026-11", 1, 100],
      ["2026-10", 1, 100],
    ]);
  });

  it("summarises each campaign, including ones without sales", () => {
    const campaigns = [
      { id: "camp_1", code: "SPRING10", discountPercent: 10, startDate: new Date("2026-09-01"), endDate: new Date("2026-12-31"), active: true },
      { id: "camp_2", code: "EMPTY", discountPercent: 5, startDate: new Date("2026-08-01"), endDate: new Date("2026-08-31"), active: false },
    ];
    const result = campaignPerformance(campaigns, [
      row(),
      row({ id: "r2", reversedCents: 40 }, { refundedCents: 400 }),
      row({ id: "r3", status: "PENDING" }, { status: "PENDING" }),
    ]);
    expect(result[0]).toMatchObject({ code: "SPRING10", sales: 2, revenueCents: 1600, commissionCents: 160, reversedCents: 40, pendingCount: 1 });
    expect(result[1]).toMatchObject({ code: "EMPTY", sales: 0, commissionCents: 0 });
  });
});
