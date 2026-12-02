import { describe, expect, it } from "vitest";
import { allocateCents, netCoursePrices } from "../order-item-allocation";

describe("per-course checkout allocation", () => {
  it("allocates every cent deterministically, including rounding leftovers", () => {
    expect(allocateCents(99, [100, 100])).toEqual([50, 49]);
    expect(allocateCents(100, [100, 100])).toEqual([50, 50]);
    expect(allocateCents(0, [0, 0])).toEqual([0, 0]);
  });

  it("charges a course-scoped coupon only against its eligible course", () => {
    const lines = [
      { courseId: "discounted", priceCents: 1000 },
      { courseId: "other", priceCents: 2000 },
    ];
    const net = netCoursePrices(lines, 500, ["discounted"]);
    expect(net).toEqual([500, 2000]);
    expect(allocateCents(300, net)).toEqual([60, 240]);
    expect(net.reduce((sum, cents) => sum + cents, 0) - 300).toBe(2200);
  });

  it("never allocates more discount than an eligible course price", () => {
    expect(() => netCoursePrices([
      { courseId: "a", priceCents: 100 },
      { courseId: "b", priceCents: 1000 },
    ], 101, ["a"])).toThrow("Invalid order-item allocation");
  });
});
