import { describe, expect, it } from "vitest";
import {
  courseBreakdown,
  monthRange,
  monthlyBreakdown,
  salesWhere,
  saleEarnings,
  sumSales,
  toSaleDto,
  type SaleRow,
} from "../instructor-sales";

function row(overrides: Partial<SaleRow> = {}, order: Partial<SaleRow["order"]> = {}): SaleRow {
  return {
    id: "item_1",
    courseId: "course_1",
    titleSnapshot: "Course",
    priceCents: 1000,
    netPriceCents: 1000,
    creditPriceCents: 0,
    refundedCents: 0,
    creditRestoredCents: 0,
    ...overrides,
    order: {
      id: "order_1",
      status: "PAID",
      currency: "AUD",
      discountCents: 0,
      creditAppliedCents: 0,
      couponCode: null,
      campaignCode: null,
      paidAt: new Date("2026-11-15T03:00:00Z"),
      createdAt: new Date("2026-11-15T02:59:00Z"),
      user: { name: "Sam Student" },
      _count: { items: 1 },
      ...order,
    },
  } as SaleRow;
}

describe("saleEarnings", () => {
  it("credits the discounted price, including store credit", () => {
    expect(saleEarnings(row({ netPriceCents: 800, creditPriceCents: 300 }))).toEqual({
      earnedCents: 800,
      refundedCents: 0,
    });
  });

  it("reverses cash refunded plus restored credit", () => {
    const r = row({ netPriceCents: 800, creditPriceCents: 300, refundedCents: 500, creditRestoredCents: 300 });
    expect(saleEarnings(r)).toEqual({ earnedCents: 800, refundedCents: 800 });
  });

  it("legacy item: credits pre-discount price and reverses proportionally", () => {
    // Single-course order, $10 list, $2 coupon, $8 cash. Refund $4 of $8.
    const r = row(
      { netPriceCents: null, creditPriceCents: null, refundedCents: 400 },
      { discountCents: 200 },
    );
    expect(saleEarnings(r)).toEqual({ earnedCents: 1000, refundedCents: 500 });
  });

  it("legacy item fully refunded reverses everything it credited", () => {
    const r = row(
      { netPriceCents: null, creditPriceCents: null, refundedCents: 800 },
      { discountCents: 200 },
    );
    const { earnedCents, refundedCents } = saleEarnings(r);
    expect(earnedCents - refundedCents).toBe(0);
  });

  it("converts legacy USD orders to AUD", () => {
    const { earnedCents } = saleEarnings(row({}, { currency: "USD" }));
    expect(earnedCents).toBeGreaterThan(1000);
  });
});

describe("toSaleDto", () => {
  it("labels partner campaigns ahead of coupons", () => {
    const dto = toSaleDto(row({}, { couponCode: "SAVE10", campaignCode: "PARTNER1" }));
    expect(dto).toMatchObject({ channel: "PARTNER", code: "PARTNER1", studentName: "Sam Student" });
  });

  it("derives refund status from the reversed amount", () => {
    expect(toSaleDto(row()).status).toBe("PAID");
    expect(toSaleDto(row({ refundedCents: 300 })).status).toBe("PARTIALLY_REFUNDED");
    expect(toSaleDto(row({ refundedCents: 1000 })).status).toBe("REFUNDED");
  });

  it("dates the sale by payment time", () => {
    expect(toSaleDto(row()).date).toBe("2026-11-15T03:00:00.000Z");
  });
});

describe("totals", () => {
  it("sums net earnings across sales", () => {
    const totals = sumSales([row(), row({ id: "item_2", refundedCents: 400 })]);
    expect(totals).toEqual({ salesCount: 2, earnedCents: 2000, refundedCents: 400, netCents: 1600 });
  });

  it("buckets by UTC month with empty months filled in", () => {
    const months = monthlyBreakdown(
      [row(), row({ id: "item_2" }, { paidAt: new Date("2026-10-01T00:00:00Z") })],
      new Date("2026-12-03T00:00:00Z"),
      3,
    );
    expect(months.map((m) => [m.month, m.netCents])).toEqual([
      ["2026-12", 0],
      ["2026-11", 1000],
      ["2026-10", 1000],
    ]);
  });

  it("monthRange covers the whole UTC month", () => {
    expect(monthRange("2026-12")).toEqual({
      gte: new Date("2026-12-01T00:00:00Z"),
      lt: new Date("2027-01-01T00:00:00Z"),
    });
  });
});

describe("salesWhere", () => {
  it("scopes to the instructor and excludes unfulfilled duplicate payments", () => {
    const where = salesWhere("instr_1", { courseId: "course_1" });
    expect(where).toMatchObject({
      course: { instructorId: "instr_1" },
      courseId: "course_1",
      order: { NOT: { status: "REFUNDED" } },
    });
  });
});

describe("courseBreakdown", () => {
  const courses = [
    { id: "course_1", title: "Live course", status: "PUBLISHED", archivedAt: null },
    { id: "course_2", title: "Unpublished now", status: "DRAFT", archivedAt: null },
    { id: "course_3", title: "New, no sales", status: "PUBLISHED", archivedAt: null },
    { id: "course_4", title: "Draft, no sales", status: "DRAFT", archivedAt: null },
  ];

  it("keeps courses that sold even if no longer published, so nets add up", () => {
    const rows = [
      row({ courseId: "course_1" }),
      row({ id: "i2", courseId: "course_1", refundedCents: 300 }),
      row({ id: "i3", courseId: "course_2", titleSnapshot: "Old title", priceCents: 500, netPriceCents: 500 }),
    ];
    const result = courseBreakdown(rows, courses);
    expect(result.map((c) => [c.courseId, c.salesCount, c.refundedCents, c.netCents])).toEqual([
      ["course_1", 2, 300, 1700],
      ["course_2", 1, 0, 500],
      ["course_3", 0, 0, 0],
    ]);
    expect(result.find((c) => c.courseId === "course_2")).toMatchObject({ title: "Unpublished now", status: "DRAFT" });
    expect(result.reduce((s, c) => s + c.netCents, 0)).toBe(sumSales(rows).netCents);
  });

  it("labels a course that no longer exists from its sale snapshot", () => {
    const [entry] = courseBreakdown([row({ courseId: "gone", titleSnapshot: "Deleted course" })], []);
    expect(entry).toMatchObject({ title: "Deleted course", archived: true });
  });
});
