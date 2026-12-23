import { BadRequestException, ConflictException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { AdminRepository } from "../admin.repository";
import type { CreditsService } from "../../credits/credits.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { OrganizationsService } from "../../organizations/organizations.service";
import type { DeliveryPartnerService } from "../../delivery-partner/delivery-partner.service";
import { AdminService } from "../admin.service";

const orderId = "order_1";
const partnerId = "partner_1";
const adminUserId = "admin_1";

/** A single-item, $10 order — matches the shape `loadRefundableOrder` /
 *  `buildRefundPlan` / `toOrderDto` all read from. */
function makeOrder(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: orderId,
    userId: "student_1",
    status: "PAID",
    gateway: "stripe",
    subtotalCents: 1000,
    discountCents: 0,
    creditAppliedCents: 0,
    totalCents: 1000,
    currency: "USD",
    couponCode: null,
    refundedCents: 0,
    refundVersion: 0,
    createdAt: new Date(),
    items: [
      {
        id: "item_1",
        courseId: "course_1",
        titleSnapshot: "Course",
        priceCents: 1000,
        creditRestoredCents: 0,
        refundedCents: 0,
      },
    ],
    ...overrides,
  };
}

function makeService(
  repoOverrides: Partial<AdminRepository>,
  credits = { grantRefund: vi.fn().mockResolvedValue(undefined) } as unknown as CreditsService,
) {
  const baseRepo: Partial<AdminRepository> = {
    runTransaction: vi.fn((fn: (tx: never) => unknown) => fn({} as never)) as AdminRepository["runTransaction"],
    incrementOrderItemRefunded: vi.fn().mockResolvedValue(undefined),
    decrementCourseOnRefund: vi.fn().mockResolvedValue({ instructorId: "instr_1" }),
    decrementInstructorOnRefund: vi.fn().mockResolvedValue(undefined),
    updateOrderRefundState: vi.fn().mockResolvedValue({ count: 1 }),
    decrementStudentTotalSpent: vi.fn().mockResolvedValue(undefined),
    deleteEnrollmentsForRefund: vi.fn().mockResolvedValue(undefined),
    findReferralForOrder: vi.fn().mockResolvedValue(null),
    reverseReferralEarnings: vi.fn().mockResolvedValue(undefined),
    updateReferralReversal: vi.fn().mockResolvedValue(undefined),
    findOrderWithItemsOrThrow: vi.fn().mockResolvedValue(makeOrder()),
    ...repoOverrides,
  };
  const repo = baseRepo as unknown as AdminRepository;
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;
  const organizations = {} as OrganizationsService;
  const deliveryPartners = {} as DeliveryPartnerService;
  return new AdminService(repo, credits, notifications, organizations, deliveryPartners);
}

describe("AdminService refund → delivery-partner commission reversal", () => {
  it("partially reverses a CONFIRMED commission proportionally to the refund amount", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 0,
      status: "CONFIRMED",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    // Refund half the order ($5 of $10) — commission should reverse by 50%.
    await service.refundOrder(
      orderId,
      { comment: "duplicate charge", items: [{ orderItemId: "item_1", amountCents: 500 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).toHaveBeenCalledWith(partnerId, 50, false, expect.anything());
    expect(updateReferralReversal).toHaveBeenCalledWith("referral_1", 50, "CONFIRMED", expect.anything(), expect.any(Date));
  });

  it("fully reverses a CONFIRMED commission and flips it to REVERSED once the whole order is refunded", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 0,
      status: "CONFIRMED",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    await service.refundOrder(
      orderId,
      { comment: "full refund", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).toHaveBeenCalledWith(partnerId, 100, false, expect.anything());
    expect(updateReferralReversal).toHaveBeenCalledWith("referral_1", 100, "REVERSED", expect.anything(), expect.any(Date));
  });

  it("claws back a PAID commission from totalEarningsCents only, leaving paidEarningsCents untouched", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 0,
      status: "PAID",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    await service.refundOrder(
      orderId,
      { comment: "refund after payout", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId,
    );

    // wasPaidOut=true — the repository only decrements totalEarningsCents for
    // a PAID referral, never paidEarningsCents (see reverseReferralEarnings).
    expect(reverseReferralEarnings).toHaveBeenCalledWith(partnerId, 100, true, expect.anything());
    expect(updateReferralReversal).toHaveBeenCalledWith("referral_1", 100, "REVERSED", expect.anything(), expect.any(Date));
  });

  it("caps cumulative reversal at the original commission across repeated partial refunds", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    // 70 of the 100 cents already reversed by an earlier refund action.
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 70,
      status: "CONFIRMED",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    // This refund's proportional share would be 50, but only 30 remains.
    await service.refundOrder(
      orderId,
      { comment: "second partial refund", items: [{ orderItemId: "item_1", amountCents: 500 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).toHaveBeenCalledWith(partnerId, 30, false, expect.anything());
    expect(updateReferralReversal).toHaveBeenCalledWith("referral_1", 100, "REVERSED", expect.anything(), expect.any(Date));
  });

  it("closes out a still-PENDING referral with no earnings impact", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 0,
      status: "PENDING",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    await service.refundOrder(
      orderId,
      { comment: "refund before confirmation", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).not.toHaveBeenCalled();
    expect(updateReferralReversal).toHaveBeenCalledWith("referral_1", 0, "REVERSED", expect.anything());
  });

  it("is a no-op when the order was never attributed to a partner", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue(null);
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    await service.refundOrder(
      orderId,
      { comment: "no partner involved", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).not.toHaveBeenCalled();
    expect(updateReferralReversal).not.toHaveBeenCalled();
  });

  it("is a no-op when the commission is already fully reversed", async () => {
    const findOrderWithItems = vi.fn().mockResolvedValue(makeOrder());
    const findReferralForOrder = vi.fn().mockResolvedValue({
      id: "referral_1",
      partnerId,
      commissionCents: 100,
      reversedCents: 100,
      status: "REVERSED",
    });
    const reverseReferralEarnings = vi.fn().mockResolvedValue(undefined);
    const updateReferralReversal = vi.fn().mockResolvedValue(undefined);
    const service = makeService({
      findOrderWithItems,
      findReferralForOrder,
      reverseReferralEarnings,
      updateReferralReversal,
    });

    await service.refundOrder(
      orderId,
      { comment: "already reversed", items: [{ orderItemId: "item_1", amountCents: 200 }] },
      adminUserId,
    );

    expect(reverseReferralEarnings).not.toHaveBeenCalled();
    expect(updateReferralReversal).not.toHaveBeenCalled();
  });
});

describe("AdminService refund money rules", () => {
  it("refunds a legacy USD order as AUD credit and converts balance decrements", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const decrementInstructorOnRefund = vi.fn().mockResolvedValue(undefined);
    const decrementStudentTotalSpent = vi.fn().mockResolvedValue(undefined);
    const service = makeService(
      {
        findOrderWithItems: vi.fn().mockResolvedValue(makeOrder({ currency: "USD" })),
        findReferralForOrder: vi.fn().mockResolvedValue(null),
        decrementInstructorOnRefund,
        decrementStudentTotalSpent,
      },
      { grantRefund } as unknown as CreditsService,
    );

    await service.refundOrder(
      orderId,
      { comment: "legacy", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId,
    );

    // 1000 USD cents * 1.511942 = 1512 AUD cents
    expect(grantRefund).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1512, currency: "AUD" }),
      expect.anything(),
    );
    expect(decrementInstructorOnRefund).toHaveBeenCalledWith("instr_1", 1512, true, expect.anything());
    expect(decrementStudentTotalSpent).toHaveBeenCalledWith("student_1", 1512, expect.anything());
  });

  it("lets a credit-applied order be refunded up to its full paid total (no double subtraction)", async () => {
    // A$10 course, A$4 credit applied -> A$6 charged (totalCents is net of credit).
    const order = makeOrder({ currency: "AUD", creditAppliedCents: 400, totalCents: 600 });
    const updateOrderRefundState = vi.fn().mockResolvedValue({ count: 1 });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      findReferralForOrder: vi.fn().mockResolvedValue(null),
      updateOrderRefundState,
    });

    await service.refundOrder(
      orderId,
      { comment: "full", items: [{ orderItemId: "item_1", amountCents: 600 }] },
      adminUserId,
    );

    expect(updateOrderRefundState).toHaveBeenCalledWith(
      orderId,
      0,
      0,
      { status: "REFUNDED", refundedCents: 600 },
      expect.anything(),
    );
  });

  it("fully refunds a discounted course and revokes its access at its net price", async () => {
    const decrementInstructorOnRefund = vi.fn().mockResolvedValue(undefined);
    const deleteEnrollmentsForRefund = vi.fn().mockResolvedValue(undefined);
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const order = makeOrder({
      currency: "AUD", discountCents: 500, totalCents: 500,
      items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course",
        priceCents: 1000, netPriceCents: 500, creditPriceCents: 0, creditRestoredCents: 0, refundedCents: 0 }],
    });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      decrementInstructorOnRefund,
      deleteEnrollmentsForRefund,
    }, { grantRefund } as unknown as CreditsService);

    await service.refundOrder(orderId,
      { comment: "full refund", items: [{ orderItemId: "item_1", amountCents: 500 }] },
      adminUserId);
    expect(decrementInstructorOnRefund).toHaveBeenCalledWith("instr_1", 500, true, expect.anything());
    expect(deleteEnrollmentsForRefund).toHaveBeenCalledWith("student_1", ["course_1"], expect.anything());
    expect(grantRefund).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 500 }), expect.anything());
  });

  it("restores original credit as well as the cash paid on a full refund", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const decrementInstructorOnRefund = vi.fn().mockResolvedValue(undefined);
    const order = makeOrder({
      currency: "AUD", discountCents: 200, creditAppliedCents: 300, totalCents: 500,
      items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course",
        priceCents: 1000, netPriceCents: 800, creditPriceCents: 300, creditRestoredCents: 0, refundedCents: 0 }],
    });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      decrementInstructorOnRefund,
    }, { grantRefund } as unknown as CreditsService);

    await service.refundOrder(orderId,
      { comment: "full refund", items: [{ orderItemId: "item_1", amountCents: 500 }] },
      adminUserId);
    expect(grantRefund).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 800 }), expect.anything());
    expect(decrementInstructorOnRefund).toHaveBeenCalledWith("instr_1", 800, true, expect.anything());
  });

  it("refunds a credit-only course without inventing a cash refund", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const decrementInstructorOnRefund = vi.fn().mockResolvedValue(undefined);
    const decrementStudentTotalSpent = vi.fn().mockResolvedValue(undefined);
    const updateOrderRefundState = vi.fn().mockResolvedValue({ count: 1 });
    const order = makeOrder({
      currency: "AUD", creditAppliedCents: 1000, totalCents: 0,
      items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course",
        priceCents: 1000, netPriceCents: 1000, creditPriceCents: 1000,
        creditRestoredCents: 0, refundedCents: 0 }],
    });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      decrementInstructorOnRefund,
      decrementStudentTotalSpent,
      updateOrderRefundState,
    }, { grantRefund } as unknown as CreditsService);

    await service.refundOrder(orderId,
      { comment: "credit refund", items: [{ orderItemId: "item_1", amountCents: 0 }] },
      adminUserId);
    expect(grantRefund).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 1000 }), expect.anything());
    expect(decrementInstructorOnRefund).toHaveBeenCalledWith("instr_1", 1000, true, expect.anything());
    expect(decrementStudentTotalSpent).toHaveBeenCalledWith("student_1", 0, expect.anything());
    expect(updateOrderRefundState).toHaveBeenCalledWith(orderId, 0, 0,
      { status: "REFUNDED", refundedCents: 0 }, expect.anything());
  });

  it("restores original credit only on the final partial refund", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const decrementInstructorOnRefund = vi.fn().mockResolvedValue(undefined);
    const order = makeOrder({
      currency: "AUD", status: "PARTIALLY_REFUNDED", refundVersion: 1,
      discountCents: 200, creditAppliedCents: 300, totalCents: 500, refundedCents: 200,
      items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course",
        priceCents: 1000, netPriceCents: 800, creditPriceCents: 300,
        creditRestoredCents: 0, refundedCents: 200 }],
    });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      decrementInstructorOnRefund,
    }, { grantRefund } as unknown as CreditsService);
    await service.refundOrder(orderId,
      { comment: "final refund", items: [{ orderItemId: "item_1", amountCents: 300 }] },
      adminUserId);
    expect(grantRefund).toHaveBeenCalledWith(expect.objectContaining({ amountCents: 600 }), expect.anything());
    expect(decrementInstructorOnRefund).toHaveBeenCalledWith("instr_1", 600, true, expect.anything());
  });

  it("revokes a fully discounted companion course when the paid course is fully refunded", async () => {
    const deleteEnrollmentsForRefund = vi.fn().mockResolvedValue(undefined);
    const decrementCourseOnRefund = vi.fn().mockResolvedValue({ instructorId: "instr_1" });
    const order = makeOrder({
      currency: "AUD", subtotalCents: 2000, discountCents: 1000, totalCents: 1000,
      items: [
        { id: "item_1", courseId: "course_1", titleSnapshot: "Paid",
          priceCents: 1000, netPriceCents: 1000, creditPriceCents: 0, creditRestoredCents: 0, refundedCents: 0 },
        { id: "item_2", courseId: "course_2", titleSnapshot: "Free with coupon",
          priceCents: 1000, netPriceCents: 0, creditPriceCents: 0, creditRestoredCents: 0, refundedCents: 0 },
      ],
    });
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(order),
      deleteEnrollmentsForRefund,
      decrementCourseOnRefund,
    });

    await service.refundOrder(orderId,
      { comment: "refund both courses", items: [{ orderItemId: "item_1", amountCents: 1000 }] },
      adminUserId);
    expect(deleteEnrollmentsForRefund).toHaveBeenCalledWith("student_1",
      ["course_1", "course_2"], expect.anything());
    expect(decrementCourseOnRefund).toHaveBeenCalledWith("course_2", 0, true, expect.anything());
  });

  it("blocks ambiguous older discounted carts before changing money or access", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const order = makeOrder({
      currency: "AUD", subtotalCents: 2000, discountCents: 500, totalCents: 1500,
      items: [
        { id: "item_1", courseId: "course_1", titleSnapshot: "One",
          priceCents: 1000, netPriceCents: null, creditPriceCents: null, creditRestoredCents: 0, refundedCents: 0 },
        { id: "item_2", courseId: "course_2", titleSnapshot: "Two",
          priceCents: 1000, netPriceCents: null, creditPriceCents: null, creditRestoredCents: 0, refundedCents: 0 },
      ],
    });
    const service = makeService({ findOrderWithItems: vi.fn().mockResolvedValue(order) },
      { grantRefund } as unknown as CreditsService);
    await expect(service.refundOrder(orderId,
      { comment: "refund", items: [{ orderItemId: "item_1", amountCents: 750 }] },
      adminUserId)).rejects.toThrow("did not record how its discount or credit was split");
    expect(grantRefund).not.toHaveBeenCalled();
  });

  it("aborts with 409 when a concurrent refund changed refundedCents first", async () => {
    const grantRefund = vi.fn().mockResolvedValue(undefined);
    const service = makeService(
      {
        findOrderWithItems: vi.fn().mockResolvedValue(makeOrder({ currency: "AUD" })),
        updateOrderRefundState: vi.fn().mockResolvedValue({ count: 0 }),
      },
      { grantRefund } as unknown as CreditsService,
    );

    await expect(
      service.refundOrder(
        orderId,
        { comment: "race", items: [{ orderItemId: "item_1", amountCents: 500 }] },
        adminUserId,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(grantRefund).not.toHaveBeenCalled();
  });

  it("refuses to refund an unpaid order", async () => {
    const service = makeService({
      findOrderWithItems: vi.fn().mockResolvedValue(makeOrder({ status: "PENDING" })),
    });
    await expect(
      service.refundOrder(
        orderId,
        { comment: "x", items: [{ orderItemId: "item_1", amountCents: 500 }] },
        adminUserId,
      ),
    ).rejects.toThrow("Only paid orders can be refunded");
  });
});

describe("AdminService refund of org subscription orders", () => {
  it("refuses — they are refunded from organization billing, never as student credit", async () => {
    const grantRefund = vi.fn();
    const service = makeService(
      { findOrderWithItems: vi.fn().mockResolvedValue(makeOrder({ purpose: "ORG_SUBSCRIPTION", items: [] })) },
      { grantRefund } as unknown as CreditsService,
    );
    await expect(
      service.refundOrder(orderId, { items: [] } as never, adminUserId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(grantRefund).not.toHaveBeenCalled();
  });
});
