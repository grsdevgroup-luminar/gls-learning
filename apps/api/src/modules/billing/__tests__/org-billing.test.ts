import { afterEach, describe, expect, it, vi } from "vitest";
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
function makeActivator(org: Record<string, unknown>, plan: Record<string, unknown> = { id: "plan_std", name: "Standard", isFree: false, monthlyPriceCents: 9900, yearlyPriceCents: null, seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50, streamingGbMonthly: 300, uploadMinutesMonthly: 300 }) {
  const tx = {
    order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    organization: { findUniqueOrThrow: vi.fn().mockResolvedValue(org), update: vi.fn().mockResolvedValue(org), updateMany: vi.fn() },
    orgPlan: { findUniqueOrThrow: vi.fn().mockResolvedValue(plan) },
    orgMember: { findMany: vi.fn().mockResolvedValue([{ userId: "owner_1" }]) },
    $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
  };
  const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
  const notifications = { notify: vi.fn(), notifyAdmins: vi.fn().mockResolvedValue([]), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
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

  it("never puts an end date on a plan an admin made no-expiry during the checkout", async () => {
    const deal = { ...freeOrg, planId: "plan_std", plan: { id: "plan_std", name: "Standard", isFree: false, monthlyPriceCents: 9900, yearlyPriceCents: null } };
    const { activator, tx, notifications } = makeActivator(deal);
    await activator.activate(paidOrder());
    expect(tx.organization.update).not.toHaveBeenCalled();
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: "Subscription payment needs review" }), tx);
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

  it("records automatic renewal only when asked, and only for card payments while it's switched on", async () => {
    const plain = makeBilling();
    await plain.service.checkout(owner, "acme", body);
    expect(plain.prisma.order.create.mock.calls[0][0].data.autoRenewRequested).toBe(false);
    const asked = makeBilling();
    await asked.service.checkout(owner, "acme", { ...body, autoRenew: true });
    expect(asked.prisma.order.create.mock.calls[0][0].data.autoRenewRequested).toBe(true);
    await expect(makeBilling().service.checkout(owner, "acme", { ...body, gateway: "PAYPAL", autoRenew: true })).rejects.toThrow(BadRequestException);
    const off = makeBilling();
    off.prisma.platformSettings.findUnique.mockResolvedValue({ stripeEnabled: true, orgAutoRenewEnabled: false });
    await expect(off.service.checkout(owner, "acme", { ...body, autoRenew: true })).rejects.toThrow(BadRequestException);
  });

  it("refuses a plan smaller than current usage", async () => {
    const { service, prisma } = makeBilling({ usedSeats: 80 });
    await expect(service.checkout(owner, "acme", body)).rejects.toThrow(BadRequestException);
    expect(prisma.order.create).not.toHaveBeenCalled();
  });

  it("lets an org renew its own plan when it's hidden or over its limits, but not buy a hidden one", async () => {
    const hidden = { ...stdPlan, active: false };
    const own = makeBilling({ plan: hidden, usedSeats: 80 });
    own.prisma.organization.findFirst.mockResolvedValue({ ...(await own.prisma.organization.findFirst()), planId: "plan_std" });
    await own.service.checkout(owner, "acme", body);
    expect(own.prisma.order.create).toHaveBeenCalled();
    await expect(makeBilling({ plan: hidden }).service.checkout(owner, "acme", body)).rejects.toThrow(NotFoundException);
  });

  it("opens renewal only in the last 30 days of a paid period; a lapsed plan can always renew", async () => {
    const renewing = async (daysLeft: number) => {
      const w = makeBilling();
      const org = await w.prisma.organization.findFirst();
      w.prisma.organization.findFirst.mockResolvedValue({ ...org, planId: "plan_std", planPeriodEnd: new Date(Date.now() + daysLeft * 86_400_000), plan: { ...org.plan, id: "plan_std", name: "Standard", isFree: false } });
      return w;
    };
    const early = await renewing(31);
    await expect(early.service.checkout(owner, "acme", body)).rejects.toThrow("You can renew from");
    expect(early.prisma.order.create).not.toHaveBeenCalled();
    for (const days of [29, -2]) {
      const w = await renewing(days);
      await w.service.checkout(owner, "acme", body);
      expect(w.prisma.order.create).toHaveBeenCalled();
    }
  });

  it("protects a no-expiry plan: no renewal, and switching needs confirmation", async () => {
    const onDeal = async (planId: string) => {
      const w = makeBilling();
      w.prisma.organization.findFirst.mockResolvedValue({ ...(await w.prisma.organization.findFirst()), planId, planPeriodEnd: null, plan: { id: planId, name: "Deal", isFree: false } });
      return w;
    };
    await expect((await onDeal("plan_std")).service.checkout(owner, "acme", { ...body, endNoExpiryPlan: true })).rejects.toThrow("nothing to renew");
    const w = await onDeal("plan_deal");
    await expect(w.service.checkout(owner, "acme", body)).rejects.toThrow("review and confirm");
    expect(w.prisma.order.create).not.toHaveBeenCalled();
    await w.service.checkout(owner, "acme", { ...body, endNoExpiryPlan: true });
    expect(w.prisma.order.create).toHaveBeenCalled();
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
      order: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findMany: vi.fn().mockResolvedValue([
          { id: "ord_b", totalCents: 9900, paidAt: new Date(t0 - DAY), planCarriedCents: null },
          { id: "ord_a", totalCents: 9900, planCarriedCents: null, ...paid },
        ].filter((o) => o.id === "ord_a" || org.planOrderId === "ord_b")),
      },
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue(org), update: vi.fn().mockResolvedValue(org), updateMany: vi.fn() },
      orgPlan: { findFirst: vi.fn().mockResolvedValue({ id: "plan_free", isFree: true, seatLimit: 15, courseLimit: 3, courseMinutesLimit: 60, staffLimit: 5, storageGbLimit: 3, streamingGbMonthly: 20, uploadMinutesMonthly: 60 }) },
      orgMember: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
      orgAutoRenewal: { updateMany: async () => ({ count: 0 }) },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
    const payments = { refundGatewayPayment: vi.fn().mockResolvedValue(undefined) };
    const orders = { findById: vi.fn().mockResolvedValue({ id: "ord_a", purpose: "ORG_SUBSCRIPTION", status: "PAID", orgId: "org_1", userId: "u", totalCents: 9900, items: [], ...paid }) };
    const notifications = { notify: vi.fn(), notifyAdmins: vi.fn().mockResolvedValue([]), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const activator = new OrgSubscriptionActivator(prisma as never, notifications as never, { record: vi.fn() } as never);
    const service = new OrgBillingService(prisma as never, {} as never, payments as never, { ...orders, reverseSubscription: activator.reverse.bind(activator) } as never, notifications as never, { record: vi.fn() } as never, {} as never);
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

// Real activation + refund code over one in-memory org, so what one writes the other reads.
describe("pay, renew or switch, then refund", () => {
  const limits = { seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50, streamingGbMonthly: 300, uploadMinutesMonthly: 300 };
  const plans: Record<string, Record<string, unknown>> = {
    free: { id: "free", name: "Free", isFree: true, monthlyPriceCents: 0, yearlyPriceCents: null, ...limits, streamingGbMonthly: 20 },
    std: { id: "std", name: "Standard", isFree: false, monthlyPriceCents: 9900, yearlyPriceCents: null, ...limits },
    prem: { id: "prem", name: "Premium", isFree: false, monthlyPriceCents: 24900, yearlyPriceCents: null, ...limits },
  };
  function world() {
    vi.useFakeTimers({ now: new Date("2026-03-15T00:00:00Z") });
    const org: Record<string, any> = { id: "o", slug: "o", name: "Acme", planId: "free", planInterval: null, planPeriodStart: null, planPeriodEnd: null, planPaidCents: 0, planOrderId: null, planChangedAt: new Date("2026-03-01T00:00:00Z"), streamingGbMonthly: 20, streamingBytesMonth: 0 };
    const rows: Record<string, any> = {};
    // Every query takes a moment, as in production.
    const tick = () => vi.setSystemTime(Date.now() + 3);
    const tx = {
      order: {
        updateMany: async ({ where, data }: any) => {
          tick();
          const hit = Object.values(rows).filter((o) =>
            where.id ? o.id === where.id && [where.status.in ?? where.status].flat().includes(o.status) : (o.planCarriedCents ?? 0) > 0);
          hit.forEach((o) => Object.assign(o, data));
          return { count: hit.length };
        },
        findMany: async ({ where }: any) => (tick(), Object.values(rows).filter((o) => o.status === "PAID" && o.id !== where.id?.not).map((o) => ({ ...o }))),
        update: async ({ where, data }: any) => (tick(), Object.assign(rows[where.id], data)),
      },
      organization: {
        findUniqueOrThrow: async () => (tick(), { ...org, plan: plans[org.planId] }),
        update: async ({ data }: any) => (tick(), Object.assign(org, data)),
        // applyPlan's status label, and its "smaller streaming allowance starts afresh".
        updateMany: async ({ where, data }: any) => {
          if (where.status) return void (org.status !== "SUSPENDED" && Object.assign(org, data));
          if (org.streamingGbMonthly === null || org.streamingGbMonthly > where.OR[1].streamingGbMonthly.gt) Object.assign(org, data);
        },
      },
      orgPlan: { findUniqueOrThrow: async ({ where }: any) => plans[where.id], findFirst: async () => plans.free },
      orgMember: { findMany: async () => [] },
      $queryRaw: async () => (tick(), [{ id: "o" }]),
      orgAutoRenewal: { updateMany: async () => ({ count: 0 }) },
    };
    const prisma = { ...tx, orgPlan: { findUnique: async ({ where }: any) => plans[where.id] }, $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) };
    const notifications = { notify: vi.fn(), notifyAdmins: vi.fn().mockResolvedValue([]), notifyEmailAfterCommit: vi.fn() };
    const audit = { record: vi.fn() };
    const activator = new OrgSubscriptionActivator(prisma as never, notifications as never, audit as never);
    const billing = new OrgBillingService(prisma as never, {} as never, { refundGatewayPayment: vi.fn() } as never, { findById: async (id: string) => ({ ...rows[id] }), reverseSubscription: activator.reverse.bind(activator) } as never, notifications as never, audit as never, {} as never);
    return {
      org, rows,
      at: (iso: string) => vi.setSystemTime(new Date(iso)),
      pay: async (id: string, planId: string) => {
        rows[id] = { id, userId: "u", orgId: "o", orgPlanId: planId, planInterval: "MONTHLY", totalCents: plans[planId].monthlyPriceCents, purpose: "ORG_SUBSCRIPTION", status: "PENDING", createdAt: new Date(), paidAt: null, planCarriedCents: null, items: [] };
        tick();
        await activator.activate({ ...rows[id] } as never);
      },
      assign: (planId: string, end: string | null) => billing.assignPlan("admin", "o", { planId, periodEnd: end, allowOverLimit: true }),
      notifications, audit,
      reversedByProvider: (id: string) => activator.reverse({ ...rows[id] } as never, { actorUserId: null, reason: "REFUND reported by STRIPE", how: "refunded" }),
      refund: (id: string) => billing.refundOrder("admin", id, "requested"),
      daysLeft: () => (org.planPeriodEnd - Date.now()) / DAY,
    };
  }
  afterEach(() => vi.useRealTimers());

  it("takes back the first payment's month after a renewal", async () => {
    const w = world();
    await w.pay("a", "std");
    await w.pay("b", "std");
    expect(w.daysLeft()).toBeCloseTo(61, 0);
    await w.refund("a");
    expect(w.org.planId).toBe("std");
    expect(w.daysLeft()).toBeCloseTo(30.5, 0);
  });

  it("a provider's refund takes the time back once, tells admins, and the admin's own refund stays on record", async () => {
    const w = world();
    await w.pay("a", "std");
    await w.pay("b", "std");
    w.notifications.notifyAdmins.mockClear();
    await w.reversedByProvider("a");
    await w.reversedByProvider("a");
    expect(w.daysLeft()).toBeCloseTo(30.5, 0);
    expect(w.notifications.notifyAdmins).toHaveBeenCalledTimes(1);
    // Admin clicked refund, but Stripe's message got here first.
    w.rows.b.status = "PAID";
    const refund = w.refund("b");
    await w.reversedByProvider("b");
    await refund;
    expect(w.org.planId).toBe("free");
    expect(w.audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorUserId: "admin", action: "ADMIN_ORG_SUBSCRIPTION_REFUNDED" }), expect.anything());
  });

  it("leaves the plan alone when the refunded payment is already used up", async () => {
    const w = world();
    await w.pay("a", "std");
    w.at("2026-04-10T00:00:00Z");
    await w.pay("b", "std");
    w.at("2026-04-25T00:00:00Z");
    const end = w.org.planPeriodEnd;
    await w.refund("a");
    expect(w.rows.a.status).toBe("REFUNDED");
    expect(w.org.planPeriodEnd).toEqual(end);
  });

  it("takes back only the carried-over days when the old plan's payment is refunded after an upgrade", async () => {
    const w = world();
    await w.pay("a", "std");
    w.at("2026-03-30T12:00:00Z"); // half the month left
    await w.pay("b", "prem");
    expect(w.rows.a.planCarriedCents).toBeCloseTo(4950, -1);
    expect(w.daysLeft()).toBeGreaterThan(36);
    await w.refund("a");
    expect(w.org.planId).toBe("prem");
    expect(w.daysLeft()).toBeCloseTo(31, 0); // the Premium month itself
    expect(w.org.planPaidCents).toBeCloseTo(24900, -1);
  });

  it("forgets carried value once the org is back on Free", async () => {
    const w = world();
    await w.pay("a", "std");
    await w.pay("b", "prem");
    await w.refund("b");
    // Only a's carried days are left on Premium; refunding it too ends the plan.
    expect(w.org.planId).toBe("prem");
    await w.refund("a");
    expect(w.org.planId).toBe("free");
    await w.pay("c", "std");
    expect(w.org.planPaidCents).toBe(9900);
  });

  it("keeps paid value when an admin changes the paid-until date", async () => {
    const w = world();
    await w.pay("a", "std");
    await w.assign("std", "2026-05-15T00:00:00.000Z");
    expect(w.org.planPaidCents).toBeCloseTo(9900, -1);
    await w.pay("b", "prem"); // the unused $99 still becomes extra Premium time
    expect(w.org.planPaidCents).toBeCloseTo(9900 + 24900, -1);
    expect(w.rows.a.planCarriedCents).toBeCloseTo(9900, -1);
  });

  it("keeps paid value when an admin moves the org to another plan, and a refund takes it back", async () => {
    const w = world();
    await w.pay("a", "std");
    await w.assign("prem", "2026-04-15T00:00:00.000Z");
    expect(w.org.planPaidCents).toBeCloseTo(9900, -1);
    await w.refund("a");
    expect(w.org.planId).toBe("free");
  });

  it("holds no paid value on Free or a no-expiry plan", async () => {
    for (const [plan, end] of [["free", null], ["prem", null]] as const) {
      const w = world();
      await w.pay("a", "std");
      await w.assign(plan, end);
      expect(w.org.planPaidCents).toBe(0);
      expect(w.rows.a.planCarriedCents ?? 0).toBe(0);
    }
  });

  it("starts streaming afresh on a smaller allowance, but not on an upgrade", async () => {
    const w = world();
    w.org.streamingBytesMonth = 5;
    await w.pay("a", "std");
    expect(w.org.streamingBytesMonth).toBe(5);
    w.org.streamingBytesMonth = 200;
    await w.assign("free", null);
    expect(w.org.streamingBytesMonth).toBe(0);
  });
});

describe("OrgBillingService.sweep", () => {
  const free = { id: "free", name: "Free", isFree: true, streamingGbMonthly: 20, courseLimit: 3 };
  const std = { id: "std", name: "Standard", isFree: false };
  const at = (days: number) => new Date(now.getTime() + days * DAY);
  function makeSweep(ends: Record<string, number>) {
    const orgs: Record<string, any> = Object.fromEntries(Object.entries(ends).map(([id, d]) =>
      [id, { id, slug: id, name: id, planId: "std", planPeriodEnd: at(d), planEndingNoticeFor: null, planEndedNoticeFor: null }]));
    const broken = new Set<string>();
    const organization = {
      findMany: async ({ where: { planPeriodEnd: w } }: any) => Object.values(orgs).filter((o) => {
        const e = o.planPeriodEnd;
        return o.planId === "std" && e && (!w.gt || e > w.gt) && (!w.gte || e >= w.gte) && (!w.lt || e < w.lt) && (!w.lte || e <= w.lte);
      }).map((o) => ({ ...o })),
      findUniqueOrThrow: async ({ where }: any) => {
        if (broken.has(where.id)) throw new Error("boom");
        return { ...orgs[where.id], plan: std };
      },
      update: async ({ where, data }: any) => ({ ...Object.assign(orgs[where.id], data) }),
      updateMany: async () => ({ count: 0 }),
    };
    const tx = {
      organization, order: { updateMany: vi.fn() }, orgPlan: { findFirst: async () => free },
      platformSettings: { findUnique: async () => null },
      orgMember: { findMany: async ({ where }: any) => [{ userId: where.orgId }] }, $queryRaw: async () => [{ id: "x" }],
    };
    const sent: string[] = [];
    const bodies: string[] = [];
    const notifications = { notify: vi.fn(async (n: any) => { sent.push(`${n.userId}: ${n.title}`); bodies.push(n.body); }), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const service = new OrgBillingService({ ...tx, $transaction: (fn: any) => fn(tx) } as never, {} as never, {} as never, {} as never, notifications as never, { record: vi.fn() } as never, {} as never);
    return { service, orgs, broken, sent, bodies, notifications };
  }

  it("sends each notice once, even when a run was missed or repeated", async () => {
    // 1 day left and 3 days into grace: the old 24-hour windows had both passed.
    const { service, sent, bodies } = makeSweep({ soon: 1, over: -3, later: 10 });
    await service.sweep(now);
    await service.sweep(new Date(now.getTime() + 3600_000));
    expect(sent).toEqual(["soon: Your plan ends soon", "over: Your plan has ended"]);
    expect(bodies[1]).toContain("20 GB a month");
  });

  it("doesn't say \"renew or lose your plan\" while the card is about to be charged, but does once that stops", async () => {
    const { service, orgs, sent } = makeSweep({ soon: 1, over: -3 });
    for (const o of Object.values(orgs)) o.autoRenewal = { stopReason: null, remindedFor: o.planPeriodEnd };
    await service.sweep(now);
    expect(sent).toEqual([]);
    for (const o of Object.values(orgs)) o.autoRenewal.stopReason = "DECLINED";
    await service.sweep(now);
    expect(sent).toEqual(["soon: Your plan ends soon", "over: Your plan has ended"]);
  });

  it("sends the notices again for a renewed period", async () => {
    const { service, orgs, sent } = makeSweep({ a: 2 });
    await service.sweep(now);
    orgs.a.planPeriodEnd = at(32);
    await service.sweep(at(30));
    expect(sent).toHaveLength(2);
  });

  it("carries on past an organization that fails, and retries it next run", async () => {
    const { service, orgs, broken, sent, notifications } = makeSweep({ bad: -8, good: -8, soon: 2 });
    broken.add("bad");
    expect(await service.sweep(now)).toEqual({ downgraded: 1, failed: 1 });
    expect(orgs.good.planId).toBe("free");
    expect(sent).toEqual(["soon: Your plan ends soon", "good: Moved to the Free plan"]);
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledTimes(2);
    broken.clear();
    expect(await service.sweep(now)).toEqual({ downgraded: 1, failed: 0 });
    expect(orgs.bad.planId).toBe("free");
  });
});
