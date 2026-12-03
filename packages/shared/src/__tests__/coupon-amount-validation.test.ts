import { describe, expect, it } from "vitest";
import { upsertCouponSchema } from "../contracts/admin";
import { discountCents } from "../coupon";
import { CouponType, CouponScope } from "../enums";

const coupon = {
  code: "SAVE",
  type: "PERCENT" as const,
  value: 50,
  expiresAt: "2030-01-01T00:00:00.000Z",
};

describe("percentage coupon accounting", () => {
  it("rejects percentages outside 1–100 at the API contract", () => {
    expect(upsertCouponSchema.safeParse(coupon).success).toBe(true);
    expect(upsertCouponSchema.safeParse({ ...coupon, value: 0 }).success).toBe(false);
    expect(upsertCouponSchema.safeParse({ ...coupon, value: 150 }).success).toBe(false);
  });

  it("caps an older malformed coupon at its eligible subtotal", () => {
    expect(discountCents({
      type: CouponType.PERCENT,
      value: 150,
      scope: CouponScope.GLOBAL,
      courseId: null,
    } as Parameters<typeof discountCents>[0], 1000)).toBe(1000);
  });
});
