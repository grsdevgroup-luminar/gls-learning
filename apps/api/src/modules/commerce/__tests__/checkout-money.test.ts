import { ConflictException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { regionalPriceCents } from "@grslearning/shared";
import type { UsersService } from "../../users/users.service";
import type { GeoIpService } from "../../geoip/geoip.service";
import type { PaymentsService } from "../../payment/payments.service";
import type { DeliveryPartnerService } from "../../delivery-partner/delivery-partner.service";
import type { CreditsService } from "../../credits/credits.service";
import type { PricingService } from "../pricing.service";
import type { CouponsService } from "../coupons.service";
import type { OrdersService } from "../orders.service";
import type { OrdersRepository } from "../orders.repository";
import type { CodeResolverService } from "../code-resolver.service";
import { CheckoutService } from "../checkout.service";

const AU = {
  code: "AU", country: "Australia", flag: "", currency: "AUD", symbol: "A$",
  locale: "en-AU", fxRate: 1, multiplier: 1, tierId: "t1",
};

function makeService(repoOverrides: Partial<OrdersRepository> = {}, balance = 0, multiplier = 1) {
  const region = { ...AU, multiplier };
  const repo = {
    findPublishedCoursesByIds: vi.fn().mockResolvedValue([{ id: "c1", title: "C1", basePriceCents: 5999 }]),
    findPublishedCourseOwnersByIds: vi.fn().mockResolvedValue([{ id: "c1", instructorId: "instr" }]),
    findPlatformSettings: vi.fn().mockResolvedValue(null),
    findOwnedEnrollments: vi.fn().mockResolvedValue([]),
    findPendingOrdersByUserAndCourseIds: vi.fn().mockResolvedValue([]),
    findPendingCreditHolds: vi.fn().mockResolvedValue([]),
    ...repoOverrides,
  } as unknown as OrdersRepository;
  const pricing = {
    resolveContext: vi.fn().mockResolvedValue({ country: "AU", source: "profile", region, display: null }),
    priceForCourse: (c: number) => regionalPriceCents(c, region),
  } as unknown as PricingService;
  const users = {
    hasDeliveryPartnerApplicantStatus: vi.fn().mockResolvedValue(false),
    hasPendingRoleApplication: vi.fn().mockResolvedValue(false),
  } as unknown as UsersService;
  const orders = { createPending: vi.fn().mockResolvedValue({ id: "new" }) } as unknown as OrdersService;
  const payments = {
    reconcilePendingPayment: vi.fn().mockResolvedValue({ status: "RESUME" }),
    startPayment: vi.fn().mockResolvedValue({ orderId: "new", gateway: "STRIPE", redirectUrl: "x" }),
  } as unknown as PaymentsService;
  const deliveryPartners = { createPendingReferral: vi.fn() } as unknown as DeliveryPartnerService;
  const credits = { getBalance: vi.fn().mockResolvedValue(balance) } as unknown as CreditsService;
  const service = new CheckoutService(
    repo, pricing, {} as CouponsService, orders, payments, deliveryPartners,
    users, { checkoutEnabled: false } as GeoIpService, credits, {} as CodeResolverService,
  );
  return { service, orders, repo };
}

describe("CheckoutService money guards", () => {
  it("quotes in AUD at the server-resolved region", async () => {
    const { service } = makeService();
    const q = await service.quote({ courseIds: ["c1"] }, undefined, null);
    expect(q).toMatchObject({ currency: "AUD", regionCode: "AU", totalCents: 5999 });
  });

  it("quotes exact cent-rounded regional discounts and premium prices", async () => {
    const discounted = makeService({}, 0, 0.5);
    expect(await discounted.service.quote({ courseIds: ["c1"] }, undefined, null))
      .toMatchObject({ currency: "AUD", totalCents: 3000 });
    const premium = makeService({}, 0, 1.5);
    expect(await premium.service.quote({ courseIds: ["c1"] }, undefined, null))
      .toMatchObject({ currency: "AUD", totalCents: 8999 });
  });

  it("excludes credit already held by other PENDING orders (legacy USD converted)", async () => {
    const { service } = makeService(
      {
        findPendingCreditHolds: vi.fn().mockResolvedValue([
          { creditAppliedCents: 1000, currency: "AUD" },
          { creditAppliedCents: 1000, currency: "USD" }, // 1512 AUD
        ]),
      },
      3000,
    );
    const q = await service.quote({ courseIds: ["c1"], applyCredit: true }, "u1", null);
    expect(q.availableCreditCents).toBe(488);
    expect(q.creditAppliedCents).toBe(488);
  });

  it("does not count the buyer's own resumable order for the quoted courses as a hold", async () => {
    const holds = vi.fn().mockResolvedValue([]);
    const { service } = makeService({ findPendingCreditHolds: holds }, 3000);
    await service.quote({ courseIds: ["c1"], applyCredit: true }, "u1", null);
    expect(holds).toHaveBeenCalledWith("u1", ["c1"]);
  });

  it("persists each order item's net price and original store-credit portion", async () => {
    const { service, orders } = makeService({}, 3000);
    await service.createSession("u1", {
      courseIds: ["c1"], gateway: "STRIPE", applyCredit: true,
      expectedTotalCents: 2999,
    }, null);
    expect(orders.createPending).toHaveBeenCalledWith(expect.objectContaining({
      subtotalCents: 5999, discountCents: 0, creditAppliedCents: 3000, totalCents: 2999,
      items: [{ courseId: "c1", title: "C1", priceCents: 5999,
        netPriceCents: 5999, creditPriceCents: 3000 }],
    }));
  });

  it("refuses to open a payment when the shown total no longer matches (409)", async () => {
    const { service, orders } = makeService();
    await expect(
      service.createSession("u1", { courseIds: ["c1"], gateway: "STRIPE", expectedTotalCents: 4999 }, null),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(orders.createPending).not.toHaveBeenCalled();
  });

  it("abandons a pending order whose total differs from the shown total instead of resuming it", async () => {
    const stale = { id: "old", gateway: "STRIPE", totalCents: 3000, currency: "AUD", items: [{ courseId: "c1" }] };
    const { service, orders, repo } = makeService({
      findPendingOrdersByUserAndCourseIds: vi.fn().mockResolvedValue([stale]),
      markFailedIfPending: vi.fn().mockResolvedValue({ count: 1 }),
    });
    await service.createSession("u1", { courseIds: ["c1"], gateway: "STRIPE", expectedTotalCents: 5999 }, null);
    expect(repo.markFailedIfPending).toHaveBeenCalledWith("old", "u1");
    expect(orders.createPending).toHaveBeenCalledWith(expect.objectContaining({ totalCents: 5999 }));
  });

  it("never resumes an org subscription order through course checkout", async () => {
    const sub = { id: "sub", userId: "u1", status: "PENDING", purpose: "ORG_SUBSCRIPTION", gateway: "STRIPE", items: [] };
    const { service } = makeService({ findById: vi.fn().mockResolvedValue(sub) });
    await expect(service.resumeSession("u1", "sub")).rejects.toBeInstanceOf(NotFoundException);
  });

  it("refuses an Idempotency-Key replay that resolves to an org subscription order", async () => {
    const sub = { id: "sub", userId: "u1", status: "PENDING", purpose: "ORG_SUBSCRIPTION", gateway: "STRIPE",
      totalCents: 5999, currency: "AUD", creditAppliedCents: 0, couponCode: null, campaignCode: null,
      items: [{ courseId: "c1" }] };
    const { service, orders } = makeService({ findOrderByIdempotencyKey: vi.fn().mockResolvedValue(sub) });
    await expect(
      service.createSession("u1", { courseIds: ["c1"], gateway: "STRIPE" }, null, "key-123456789"),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(orders.createPending).not.toHaveBeenCalled();
  });
});
