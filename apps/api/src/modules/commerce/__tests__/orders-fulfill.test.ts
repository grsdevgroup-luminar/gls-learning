import { describe, expect, it, vi } from "vitest";
import type { PrismaService } from "../../../prisma/prisma.service";
import type { EnrollmentService } from "../../enrollment/enrollment.service";
import type { DeliveryPartnerService } from "../../delivery-partner/delivery-partner.service";
import type { EmailService } from "../../email/email.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { CreditsService } from "../../credits/credits.service";
import type { CartService } from "../cart.service";
import type { OrdersRepository } from "../orders.repository";
import { OrdersService } from "../orders.service";

function makeOrder(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "order_1",
    userId: "student_1",
    status: "PENDING",
    gateway: "STRIPE",
    subtotalCents: 1000,
    discountCents: 0,
    creditAppliedCents: 0,
    totalCents: 1000,
    currency: "AUD",
    couponCode: null,
    campaignCode: null,
    refundedCents: 0,
    providerPaymentId: null,
    createdAt: new Date(),
    paidAt: null,
    items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course", priceCents: 1000, refundedCents: 0 }],
    ...overrides,
  };
}

function makeService(order: ReturnType<typeof makeOrder>, repoOverrides: Partial<OrdersRepository> = {}) {
  const repo = {
    findById: vi.fn().mockResolvedValue(order),
    findByIdWithUser: vi.fn().mockResolvedValue(null),
    claimForPayment: vi.fn().mockResolvedValue({ count: 1 }),
    findCoursesPaidElsewhere: vi.fn().mockResolvedValue(new Set()),
    updateOrder: vi.fn().mockResolvedValue(undefined),
    incrementCourseRevenue: vi.fn().mockResolvedValue({ instructorId: "instr_1" }),
    incrementInstructorEarnings: vi.fn().mockResolvedValue(undefined),
    incrementStudentTotalSpent: vi.fn().mockResolvedValue(undefined),
    ...repoOverrides,
  } as unknown as OrdersRepository;
  const prisma = { $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn({})) } as unknown as PrismaService;
  const enrollment = { enrollMany: vi.fn().mockResolvedValue(undefined) } as unknown as EnrollmentService;
  const deliveryPartners = {
    confirmReferralInTx: vi.fn().mockResolvedValue({ partnerUserId: "partner_user", commissionCents: 100 }),
    closeUnearnedReferral: vi.fn().mockResolvedValue(undefined),
    notifyReferralConfirmed: vi.fn(),
  } as unknown as DeliveryPartnerService;
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyAdmins: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;
  const credits = {
    getBalance: vi.fn().mockResolvedValue(5000),
    spendAtCheckout: vi.fn().mockResolvedValue(undefined),
    grantDuplicatePayment: vi.fn().mockResolvedValue(undefined),
  } as unknown as CreditsService;
  const cart = { resetOnFulfilled: vi.fn().mockResolvedValue(undefined) } as unknown as CartService;
  const service = new OrdersService(
    prisma, repo, enrollment, deliveryPartners, {} as EmailService, cart, notifications, credits,
    {} as never, // OrgSubscriptionActivator — course orders never reach it
  );
  return { service, repo, enrollment, deliveryPartners, credits };
}

describe("OrdersService.fulfill", () => {
  it("credits instructors the course amount after a coupon, including original store credit", async () => {
    const { service, repo } = makeService(makeOrder({
      subtotalCents: 1000,
      discountCents: 500,
      creditAppliedCents: 200,
      totalCents: 300,
      items: [{ id: "item_1", courseId: "course_1", titleSnapshot: "Course",
        priceCents: 1000, netPriceCents: 500, creditPriceCents: 200, refundedCents: 0 }],
    }));
    await service.fulfill("order_1", "pi_discounted");
    expect(repo.incrementCourseRevenue).toHaveBeenCalledWith("course_1", 500, expect.anything());
    expect(repo.incrementInstructorEarnings).toHaveBeenCalledWith("instr_1", 500, expect.anything());
    expect(repo.incrementStudentTotalSpent).toHaveBeenCalledWith("student_1", 300, expect.anything());
  });
  it("losing the atomic claim (concurrent caller won) runs no side effects", async () => {
    const { service, enrollment, deliveryPartners, repo } = makeService(makeOrder(), {
      claimForPayment: vi.fn().mockResolvedValue({ count: 0 }),
    });
    await service.fulfill("order_1", "pi_1");
    expect(enrollment.enrollMany).not.toHaveBeenCalled();
    expect(repo.incrementInstructorEarnings).not.toHaveBeenCalled();
    expect(deliveryPartners.confirmReferralInTx).not.toHaveBeenCalled();
    expect(deliveryPartners.notifyReferralConfirmed).not.toHaveBeenCalled();
  });

  it("is a no-op on a REFUNDED order (late duplicate webhook)", async () => {
    const { service, repo } = makeService(makeOrder({ status: "REFUNDED" }));
    await service.fulfill("order_1", "pi_1");
    expect(repo.claimForPayment).not.toHaveBeenCalled();
  });

  it("credits AUD balances for a late-paid legacy USD order", async () => {
    const { service, repo, credits } = makeService(
      makeOrder({ currency: "USD", status: "FAILED", creditAppliedCents: 200, totalCents: 800 }),
    );
    await service.fulfill("order_1", "pi_1");
    expect(repo.incrementInstructorEarnings).toHaveBeenCalledWith("instr_1", 1512, expect.anything());
    expect(repo.incrementStudentTotalSpent).toHaveBeenCalledWith("student_1", 1210, expect.anything());
    expect(credits.spendAtCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 302, currency: "AUD" }),
      expect.anything(),
    );
  });

  it("debits the full applied credit even when the balance was already spent elsewhere", async () => {
    const { service, credits } = makeService(
      makeOrder({ status: "FAILED", creditAppliedCents: 1000, totalCents: 0 }),
    );
    (credits.getBalance as ReturnType<typeof vi.fn>).mockResolvedValue(0);
    await service.fulfill("order_1", "pi_late");
    expect(credits.spendAtCheckout).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1000, currency: "AUD" }),
      expect.anything(),
    );
  });

  it("returns a duplicate payment as AUD store credit instead of re-fulfilling", async () => {
    const { service, repo, enrollment, credits, deliveryPartners } = makeService(
      makeOrder({ status: "FAILED" }),
      { findCoursesPaidElsewhere: vi.fn().mockResolvedValue(new Set(["course_1"])) },
    );
    await service.fulfill("order_1", "pi_late");
    expect(enrollment.enrollMany).not.toHaveBeenCalled();
    expect(repo.incrementInstructorEarnings).not.toHaveBeenCalled();
    expect(credits.grantDuplicatePayment).toHaveBeenCalledWith(
      expect.objectContaining({ amountCents: 1000, currency: "AUD", orderId: "order_1" }),
      expect.anything(),
    );
    expect(repo.updateOrder).toHaveBeenCalledWith(
      "order_1",
      { status: "REFUNDED", refundedCents: 1000 },
      expect.anything(),
    );
    expect(deliveryPartners.confirmReferralInTx).not.toHaveBeenCalled();
    // The partner commission on a duplicate payment can never be earned.
    expect(deliveryPartners.closeUnearnedReferral).toHaveBeenCalledWith("order_1", expect.anything());
  });

  it("confirms the partner commission inside the payment transaction, then notifies", async () => {
    const tx = { marker: "fulfil-tx" };
    const { service, deliveryPartners } = makeService(makeOrder());
    const prisma = (service as unknown as { prisma: { $transaction: ReturnType<typeof vi.fn> } }).prisma;
    prisma.$transaction.mockImplementation((fn: (t: unknown) => unknown) => fn(tx));
    await service.fulfill("order_1", "pi_1");
    expect(deliveryPartners.confirmReferralInTx).toHaveBeenCalledWith("order_1", tx);
    expect(deliveryPartners.notifyReferralConfirmed).toHaveBeenCalledWith({
      partnerUserId: "partner_user",
      commissionCents: 100,
    });
  });
});
