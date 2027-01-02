import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { OrgBillingService } from "../org-billing.service";
import { OrgSubscriptionActivator } from "../org-subscription.activator";

const DAY = 86_400_000;
const free = { id: "plan_free", name: "Free", isFree: true, orgId: null, monthlyPriceCents: 0, yearlyPriceCents: null, seatLimit: 15, courseLimit: 3, courseMinutesLimit: 60, staffLimit: 5, storageGbLimit: 3, streamingGbMonthly: 20, uploadMinutesMonthly: 60 };
const std = { ...free, id: "plan_std", name: "Standard", isFree: false, monthlyPriceCents: 9900, seatLimit: 50, courseLimit: 15 };
const org = (o: Record<string, unknown> = {}) => ({
  id: "org_1", slug: "acme", name: "Acme", planId: "plan_std", usedSeats: 10, status: "ACTIVE", accessLocksAt: null,
  planPeriodStart: null, planPeriodEnd: null, planPaidCents: 0, planChangedAt: null, planOrderId: null,
  streamingBytesMonth: 0n, streamingMonth: null, plan: std, ...o,
});

/** Billing service over a fake database: `memberInvites` pending learner invites. */
function makeBilling({ current = org(), memberInvites = 0, plan = free as Record<string, unknown>, orgsOnPlan = [org()] } = {}) {
  const prisma = {
    organization: {
      findFirst: vi.fn().mockResolvedValue(current),
      findUnique: vi.fn().mockResolvedValue(current),
      findMany: vi.fn().mockResolvedValue(orgsOnPlan),
    },
    orgMember: { findFirst: vi.fn().mockResolvedValue({ id: "m" }), count: vi.fn().mockResolvedValue(0) },
    orgInvitation: {
      count: vi.fn(({ where }: { where: { role: string } }) => Promise.resolve(where.role === "MEMBER" ? memberInvites : 0)),
    },
    orgPlan: { findUnique: vi.fn().mockResolvedValue(plan) },
    platformSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    order: { findUnique: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
    upload: { aggregate: vi.fn().mockResolvedValue({ _sum: { durationSec: 0 } }) },
    $queryRaw: vi.fn().mockResolvedValue([{ orgId: "org_1", courses: 1, publishedCourses: 0, seconds: 60, bytes: 0n }]),
    $transaction: vi.fn().mockResolvedValue([]),
  };
  const service = new OrgBillingService(prisma as never, { get: vi.fn() } as never, {} as never, {} as never, { notifyEmailAfterCommit: vi.fn() } as never, { record: vi.fn() } as never, {} as never);
  return { service, prisma };
}
const conflictCode = (err: unknown) => (err as ConflictException).getResponse() as { error: string; message: string };

describe("pending invites count as seats", () => {
  it("an owner can't buy a plan that fits the learners but not the invites already sent", async () => {
    const { service } = makeBilling({ current: org({ planId: "plan_free", plan: free }), memberInvites: 6, plan: { ...std, seatLimit: 15, active: true } });
    const err = await service
      .checkout({ id: "owner_1", role: "ORG_ADMIN" } as never, "acme", { planId: "plan_std", interval: "MONTHLY", gateway: "STRIPE", expectedTotalCents: 9900 })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toContain("10 learners and 6 pending invites (plan allows 15 seats)");
  });
});

describe("admin puts an organization on a plan", () => {
  it("warns (PLAN_OVER_LIMIT) when it already uses more than the plan allows", async () => {
    const { service, prisma } = makeBilling({ current: org({ usedSeats: 20 }) });
    const err = await service.assignPlan("admin", "org_1", { planId: "plan_free", periodEnd: null }).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(conflictCode(err).error).toBe("PLAN_OVER_LIMIT");
    expect(conflictCode(err).message).toContain("20 learners (plan allows 15)");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("goes ahead when the admin confirms", async () => {
    const { service, prisma } = makeBilling({ current: org({ usedSeats: 20 }) });
    await service.assignPlan("admin", "org_1", { planId: "plan_free", periodEnd: null, allowOverLimit: true });
    expect(prisma.$transaction).toHaveBeenCalled();
  });

  it("doesn't check limits when only the paid-until date changes", async () => {
    const { service, prisma } = makeBilling({ current: org({ usedSeats: 99 }), plan: std });
    await service.assignPlan("admin", "org_1", { planId: "plan_std", periodEnd: new Date(Date.now() + 30 * DAY).toISOString() });
    expect(prisma.orgInvitation.count).not.toHaveBeenCalled();
    expect(prisma.$transaction).toHaveBeenCalled();
  });
});

describe("admin edits a plan's limits", () => {
  const edit = (o: Record<string, unknown> = {}) => ({ code: "standard", name: "Standard", monthlyPriceCents: 9900, yearlyPriceCents: null, seatLimit: 50, courseLimit: 15, courseMinutesLimit: 60, staffLimit: 5, storageGbLimit: 3, streamingGbMonthly: 20, uploadMinutesMonthly: 60, ...o }) as never;

  it("warns with the organizations that already use more than the lowered limit", async () => {
    const { service, prisma } = makeBilling({ plan: std, orgsOnPlan: [org({ usedSeats: 30 }), org({ id: "org_2", name: "Beta", usedSeats: 5 })] });
    const err = await service.updatePlan("admin", "plan_std", edit({ seatLimit: 20 })).catch((e) => e);
    expect(conflictCode(err).error).toBe("PLAN_OVER_LIMIT");
    expect(conflictCode(err).message).toContain("1 organization on this plan already uses more than the new limits: Acme (30 learners (plan allows 20))");
    expect(conflictCode(err).message).not.toContain("Beta");
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it("doesn't check organizations when no limit goes down", async () => {
    const { service, prisma } = makeBilling({ plan: std });
    prisma.$transaction.mockRejectedValue(new Error("stop after the check"));
    await expect(service.updatePlan("admin", "plan_std", edit({ seatLimit: 80 }))).rejects.toThrow("stop after the check");
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
  });

  it("goes ahead when the admin confirms", async () => {
    const { service, prisma } = makeBilling({ plan: std, orgsOnPlan: [org({ usedSeats: 30 })] });
    prisma.$transaction.mockRejectedValue(new Error("stop after the check"));
    await expect(service.updatePlan("admin", "plan_std", edit({ seatLimit: 20, allowOverLimit: true }))).rejects.toThrow("stop after the check");
    expect(prisma.organization.findMany).not.toHaveBeenCalled();
  });
});

describe("admins are emailed about plan payments that need attention", () => {
  function makeActivator() {
    const order = { id: "ord_1", userId: "owner_1", orgId: "org_1", orgPlanId: "plan_std", planInterval: "MONTHLY", totalCents: 9900, currency: "AUD", gateway: "STRIPE", createdAt: new Date(Date.now() - 60_000), items: [] } as never;
    const onFree = { ...org({ planId: "plan_free", plan: free }), planChangedAt: new Date() };
    const tx = {
      order: { updateMany: vi.fn().mockResolvedValue({ count: 1 }), findMany: vi.fn().mockResolvedValue([]) },
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue(onFree), findUnique: vi.fn().mockResolvedValue({ name: "Acme" }), update: vi.fn() },
      orgPlan: { findUniqueOrThrow: vi.fn().mockResolvedValue(std) },
      orgMember: { findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
      orgAutoRenewal: { updateMany: async () => ({ count: 0 }) },
    };
    const alert = { userId: "admin_1", event: "ORG_PLAN_CHANGED", title: "Subscription payment needs review", body: "…" };
    const notifications = { notify: vi.fn(), notifyAdmins: vi.fn().mockResolvedValue([alert]), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
    const activator = new OrgSubscriptionActivator(prisma as never, notifications as never, { record: vi.fn() } as never);
    return { activator, notifications, order, alert };
  }

  it("when a payment is taken but can't be applied", async () => {
    const { activator, notifications, order, alert } = makeActivator();
    await activator.activate(order);
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(alert, "ORG_PAYMENT_ALERT");
  });

  it("when the payment provider reports a dispute", async () => {
    const { activator, notifications, order, alert } = makeActivator();
    await activator.flagForReview(order, "the customer opened a dispute at STRIPE.");
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(alert, "ORG_PAYMENT_ALERT");
  });

  it("when the payment provider reports a refund, but not when an admin refunded it", async () => {
    const provider = makeActivator();
    await provider.activator.reverse(provider.order, { actorUserId: null, reason: "REFUND reported by STRIPE", how: "refunded" });
    expect(provider.notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(provider.alert, "ORG_PAYMENT_ALERT");

    const admin = makeActivator();
    await admin.activator.reverse(admin.order, { actorUserId: "admin_1", reason: "asked", how: "refunded" });
    expect(admin.notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(admin.notifications.notifyEmailAfterCommit).not.toHaveBeenCalledWith(expect.anything(), "ORG_PAYMENT_ALERT");
  });
});
