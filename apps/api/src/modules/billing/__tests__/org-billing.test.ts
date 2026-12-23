import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { addInterval, nextPeriod } from "../org-plan";
import { OrgSubscriptionActivator } from "../org-subscription.activator";
import { OrgBillingService } from "../org-billing.service";

const DAY = 86_400_000;
const now = new Date("2026-06-15T00:00:00.000Z");
const order = (o: Partial<{ orgPlanId: string; planInterval: "MONTHLY" | "YEARLY"; totalCents: number }> = {}) => ({
  orgPlanId: "plan_std",
  planInterval: "MONTHLY" as const,
  totalCents: 9900,
  ...o,
});

describe("addInterval", () => {
  it("clamps to the month's last day", () => {
    expect(addInterval(new Date("2027-01-31T10:00:00Z"), "MONTHLY").toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addInterval(new Date("2026-06-15T00:00:00Z"), "YEARLY").toISOString()).toBe("2027-06-15T00:00:00.000Z");
  });
});

describe("nextPeriod", () => {
  const free = { planId: "plan_free", planPeriodStart: null, planPeriodEnd: null, planPaidCents: 0 };

  it("starts a fresh period from now with no carry-over from Free or admin-assigned periods", () => {
    const p = nextPeriod(free, order(), now);
    expect(p).toEqual({ start: now, end: addInterval(now, "MONTHLY"), paidCents: 9900 });
    // Admin-assigned open-ended / unpaid period: nothing to carry.
    const assigned = { planId: "plan_prem", planPeriodStart: now, planPeriodEnd: null, planPaidCents: 0 };
    expect(nextPeriod(assigned, order(), now).end).toEqual(addInterval(now, "MONTHLY"));
  });

  it("renewing the same plan continues from the current end — including during grace", () => {
    const end = new Date(now.getTime() + 10 * DAY);
    const active = { planId: "plan_std", planPeriodStart: new Date(end.getTime() - 30 * DAY), planPeriodEnd: end, planPaidCents: 9900 };
    expect(nextPeriod(active, order(), now).end).toEqual(addInterval(end, "MONTHLY"));

    const lapsed = new Date(now.getTime() - 3 * DAY); // inside the 7-day grace
    const inGrace = { ...active, planPeriodStart: new Date(lapsed.getTime() - 30 * DAY), planPeriodEnd: lapsed };
    const p = nextPeriod(inGrace, order(), now);
    expect(p.end).toEqual(addInterval(lapsed, "MONTHLY")); // grace days aren't free
    expect(p.paidCents).toBe(9900); // nothing left to carry once ended
  });

  it("switching plans converts unused paid value into extra time and conserves it", () => {
    const start = new Date(now.getTime() - 15 * DAY);
    const end = new Date(now.getTime() + 15 * DAY);
    const half = { planId: "plan_prem", planPeriodStart: start, planPeriodEnd: end, planPaidCents: 20000 };
    const p = nextPeriod(half, order({ totalCents: 10000 }), now);
    // Leftover = 10000c (half of 20000). Buying 10000c of Standard ⇒ ~2 periods.
    expect(p.paidCents).toBe(20000);
    const base = addInterval(now, "MONTHLY").getTime() - now.getTime();
    expect(p.end.getTime() - now.getTime()).toBe(base * 2);
  });

  it("never yields negative or NaN time", () => {
    const broken = { planId: "plan_prem", planPeriodStart: null, planPeriodEnd: new Date(now.getTime() + DAY), planPaidCents: 99999 };
    const p = nextPeriod(broken, order(), now);
    expect(Number.isFinite(p.end.getTime())).toBe(true);
    expect(p.end.getTime()).toBeGreaterThan(now.getTime());
  });
});

// ── activation ───────────────────────────────────────────────────────────
function makeActivator(org: Record<string, unknown>, plan: Record<string, unknown> = { id: "plan_std", name: "Standard", isFree: false, monthlyPriceCents: 9900, yearlyPriceCents: null, seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50, streamingGbMonthly: 300, uploadMinutesMonthly: 300, customCertificates: true }) {
  const tx = {
    order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    organization: { findUniqueOrThrow: vi.fn().mockResolvedValue(org), update: vi.fn().mockResolvedValue(org) },
    orgPlan: { findUniqueOrThrow: vi.fn().mockResolvedValue(plan) },
    orgMember: { findMany: vi.fn().mockResolvedValue([{ userId: "owner_1" }]) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
  };
  const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const notifications = { notify: vi.fn(), notifyAdmins: vi.fn(), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
  const audit = { record: vi.fn() };
  return { activator: new OrgSubscriptionActivator(prisma as never, notifications as never, audit as never), tx, notifications, audit };
}
const paidOrder = (o: Record<string, unknown> = {}) => ({
  id: "ord_1", userId: "owner_1", orgId: "org_1", orgPlanId: "plan_std", planInterval: "MONTHLY",
  totalCents: 9900, createdAt: new Date(), items: [], ...o,
}) as never;
const freeOrg = {
  id: "org_1", slug: "acme", name: "Acme", planId: "plan_free", planInterval: null, planPeriodStart: null,
  planPeriodEnd: null, planPaidCents: 0, planChangedAt: new Date(Date.now() - DAY),
  plan: { id: "plan_free", name: "Free", isFree: true, monthlyPriceCents: 0, yearlyPriceCents: null },
};

describe("OrgSubscriptionActivator", () => {
  it("applies the paid plan's limits and period exactly once", async () => {
    const { activator, tx } = makeActivator(freeOrg);
    await activator.activate(paidOrder());
    expect(tx.order.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "ord_1", status: { in: ["PENDING", "FAILED"] } } }));
    expect(tx.organization.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ planId: "plan_std", seatCount: 50, planPaidCents: 9900, planOrderId: "ord_1" }),
    }));
  });

  it("does nothing when another path already claimed the payment", async () => {
    const { activator, tx } = makeActivator(freeOrg);
    tx.order.updateMany.mockResolvedValue({ count: 0 });
    await activator.activate(paidOrder());
    expect(tx.organization.update).not.toHaveBeenCalled();
  });

  it("never switches plans for a checkout created before the plan last changed", async () => {
    // Org moved to Premium after this Standard checkout was opened.
    const premiumOrg = {
      ...freeOrg, planId: "plan_prem", planInterval: "MONTHLY", planPeriodStart: new Date(Date.now() - DAY),
      planPeriodEnd: new Date(Date.now() + 29 * DAY), planPaidCents: 24900, planChangedAt: new Date(),
      plan: { id: "plan_prem", name: "Premium", isFree: false, monthlyPriceCents: 24900, yearlyPriceCents: null },
    };
    const { activator, tx } = makeActivator(premiumOrg);
    await activator.activate(paidOrder({ createdAt: new Date(Date.now() - 60_000) }));
    const data = tx.organization.update.mock.calls[0][0].data;
    expect(data.planId).toBeUndefined(); // stays on Premium
    expect(data.planPeriodEnd.getTime()).toBeGreaterThan(premiumOrg.planPeriodEnd.getTime()); // money → extra time
  });

  it("flags a stale payment for review when the org is on Free", async () => {
    const { activator, tx, notifications, audit } = makeActivator({ ...freeOrg, planChangedAt: new Date() });
    await activator.activate(paidOrder({ createdAt: new Date(Date.now() - 60_000) }));
    expect(tx.organization.update).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: "ORG_SUBSCRIPTION_NEEDS_REVIEW" }), tx);
    expect(notifications.notifyAdmins).toHaveBeenCalled();
  });
});

// ── checkout ─────────────────────────────────────────────────────────────
const owner = { id: "owner_1", email: "o@acme.io", role: "ORG_ADMIN" as const };
const stdPlan = { id: "plan_std", active: true, isFree: false, orgId: null, monthlyPriceCents: 9900, yearlyPriceCents: 99000, seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50, name: "Standard" };

function makeBilling({ plan = stdPlan as Record<string, unknown> | null, member = { id: "m" } as unknown, usedSeats = 3 } = {}) {
  const org = { ...freeOrg, status: "ACTIVE", accessLocksAt: null, usedSeats, streamingBytesMonth: 0n, streamingMonth: null };
  const prisma = {
    organization: { findFirst: vi.fn().mockResolvedValue(org) },
    orgMember: { findFirst: vi.fn().mockResolvedValue(member), count: vi.fn().mockResolvedValue(0) },
    orgInvitation: { count: vi.fn().mockResolvedValue(0) },
    orgPlan: { findUnique: vi.fn().mockResolvedValue(plan) },
    platformSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    order: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({ id: "ord_new" }),
      updateMany: vi.fn(),
    },
    upload: { aggregate: vi.fn().mockResolvedValue({ _sum: { durationSec: 0 } }) },
    $queryRaw: vi.fn().mockResolvedValue([{ orgId: "org_1", courses: 1, publishedCourses: 0, seconds: 60, bytes: 0n }]),
  };
  const payments = { startPayment: vi.fn().mockResolvedValue({ orderId: "ord_new", gateway: "STRIPE", redirectUrl: "https://pay" }), reconcilePendingPayment: vi.fn() };
  const orders = { findById: vi.fn().mockResolvedValue({ id: "ord_new", items: [] }), fulfill: vi.fn() };
  const config = { get: vi.fn().mockReturnValue("https://app.example") };
  const service = new OrgBillingService(prisma as never, config as never, payments as never, orders as never, {} as never, { record: vi.fn() } as never, {} as never);
  return { service, prisma, payments };
}
const body = { planId: "plan_std", interval: "MONTHLY" as const, gateway: "STRIPE" as const, expectedTotalCents: 9900 };

describe("OrgBillingService.checkout", () => {
  it("charges the plan's database price with server-built return URLs", async () => {
    const { service, prisma, payments } = makeBilling();
    await service.checkout(owner, "acme", body, "orgsub_abc");
    expect(prisma.order.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ purpose: "ORG_SUBSCRIPTION", orgId: "org_1", orgPlanId: "plan_std", totalCents: 9900, currency: "AUD" }),
    }));
    expect(payments.startPayment).toHaveBeenCalledWith(expect.anything(), "STRIPE", {
      successUrl: "https://app.example/org/acme/billing?order=ord_new",
      cancelUrl: "https://app.example/org/acme/billing?canceled=ord_new",
    });
  });

  it("refuses a stale price, another org's custom plan, the Free plan and team users", async () => {
    await expect(makeBilling().service.checkout(owner, "acme", { ...body, expectedTotalCents: 1 })).rejects.toThrow(ConflictException);
    await expect(makeBilling({ plan: { ...stdPlan, orgId: "other_org" } }).service.checkout(owner, "acme", body)).rejects.toThrow(NotFoundException);
    await expect(makeBilling({ plan: { ...stdPlan, isFree: true } }).service.checkout(owner, "acme", body)).rejects.toThrow(NotFoundException);
    await expect(makeBilling({ member: null }).service.checkout(owner, "acme", body)).rejects.toThrow(ForbiddenException);
    await expect(makeBilling().service.checkout({ ...owner, role: "ADMIN" }, "acme", body)).rejects.toThrow(ForbiddenException);
  });

  it("refuses a plan smaller than current usage", async () => {
    const { service, prisma } = makeBilling({ usedSeats: 80 });
    await expect(service.checkout(owner, "acme", body)).rejects.toThrow(BadRequestException);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it("won't replay an Idempotency-Key that was used for a different checkout", async () => {
    const { service, prisma } = makeBilling();
    prisma.order.findUnique.mockResolvedValue({ id: "ord_old" });
    const orders = (service as unknown as { orders: { findById: ReturnType<typeof vi.fn> } }).orders;
    orders.findById.mockResolvedValue({ id: "ord_old", purpose: "COURSE", items: [] });
    await expect(service.checkout(owner, "acme", body, "reused")).rejects.toThrow(ConflictException);
  });
});

describe("OrgBillingService.refundOrder", () => {
  function makeRefund(org: Record<string, unknown>, paid: Record<string, unknown>) {
    const tx = {
      order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue(org), update: vi.fn().mockResolvedValue(org) },
      orgPlan: { findFirst: vi.fn().mockResolvedValue({ id: "plan_free", isFree: true, seatLimit: 15, courseLimit: 3, courseMinutesLimit: 60, staffLimit: 5, storageGbLimit: 3, streamingGbMonthly: 20, uploadMinutesMonthly: 60, customCertificates: false }) },
      orgMember: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
    const payments = { refundGatewayPayment: vi.fn().mockResolvedValue(undefined) };
    const orders = { findById: vi.fn().mockResolvedValue({ id: "ord_a", purpose: "ORG_SUBSCRIPTION", status: "PAID", orgId: "org_1", userId: "u", totalCents: 9900, items: [], ...paid }) };
    const notifications = { notify: vi.fn(), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const service = new OrgBillingService(prisma as never, {} as never, payments as never, orders as never, notifications as never, { record: vi.fn() } as never, {} as never);
    return { service, tx, payments };
  }
  const t0 = Date.now();
  // Two paid months on Standard: [now-15d, now+45d] worth 19800c, both orders since the plan started.
  const twoMonths = {
    id: "org_1", slug: "acme", name: "Acme", planId: "plan_std", planOrderId: "ord_b",
    planChangedAt: new Date(t0 - 15 * DAY), planPeriodStart: new Date(t0 - 15 * DAY),
    planPeriodEnd: new Date(t0 + 45 * DAY), planPaidCents: 19800, plan: { name: "Standard", isFree: false },
  };

  it("takes back only the refunded payment's time, even when it isn't the latest", async () => {
    const { service, tx, payments } = makeRefund(twoMonths, { id: "ord_a", paidAt: new Date(t0 - 15 * DAY) });
    await service.refundOrder("admin", "ord_a", "duplicate");
    expect(payments.refundGatewayPayment).toHaveBeenCalled();
    const data = tx.organization.update.mock.calls[0][0].data;
    expect(data.planId).toBeUndefined(); // still on Standard
    expect(data.planPaidCents).toBe(9900);
    expect(Math.round((data.planPeriodEnd.getTime() - t0) / DAY)).toBe(15); // one month removed
  });

  it("moves the org to Free when the refund removes all remaining time", async () => {
    const oneMonth = { ...twoMonths, planPeriodEnd: new Date(t0 + 15 * DAY), planPaidCents: 9900, planOrderId: "ord_a" };
    const { service, tx } = makeRefund(oneMonth, { id: "ord_a", paidAt: new Date(t0 - 15 * DAY) });
    await service.refundOrder("admin", "ord_a", "requested");
    expect(tx.organization.update.mock.calls[0][0].data).toMatchObject({ planId: "plan_free", planPaidCents: 0 });
  });
});
