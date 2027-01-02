import { describe, expect, it, vi } from "vitest";
import { autoRenewStopReason } from "../org-auto-renew";
import { OrgAutoRenewService } from "../org-auto-renew.service";
import { OrgSubscriptionActivator } from "../org-subscription.activator";

const DAY = 86_400_000;
const now = new Date("2027-03-10T00:00:00Z");
const at = (days: number) => new Date(now.getTime() + days * DAY);
const plan = { id: "std", name: "Standard", isFree: false, monthlyPriceCents: 9900, yearlyPriceCents: 99000 };
const baseOrg = { id: "o", slug: "acme", name: "Acme", status: "ACTIVE", planId: "std", planInterval: "MONTHLY", planPeriodEnd: at(0), planChangedAt: at(-60), planOrderId: "ord_0", plan };
const baseConsent = {
  id: "c", orgId: "o", userId: "u", planId: "std", interval: "MONTHLY", maxCents: 9900, consentAt: at(-30),
  stripeCustomerId: "cus", stripePaymentMethodId: "pm", cardLabel: "Visa ending 4242", remindedFor: at(0), remindedAt: at(-7), stopReason: null as string | null,
};

describe("autoRenewStopReason", () => {
  const reason = (org: object = {}, consent: object = {}, active = true) =>
    autoRenewStopReason({ ...baseConsent, ...consent } as never, { ...baseOrg, ...org } as never, active);

  it("allows exactly what the cardholder agreed to, or less", () => {
    expect(reason()).toBeNull();
    expect(reason({ plan: { ...plan, monthlyPriceCents: 5000 } })).toBeNull();
  });

  it.each([
    ["a higher price", { plan: { ...plan, monthlyPriceCents: 9901 } }, {}, true, "PRICE_INCREASED"],
    ["another plan", { planId: "prem" }, {}, true, "PLAN_CHANGED"],
    ["another billing period", { planInterval: "YEARLY" }, {}, true, "PLAN_CHANGED"],
    ["a plan changed away and back", { planChangedAt: at(-1) }, {}, true, "PLAN_CHANGED"],
    ["a plan with no end date", { planPeriodEnd: null }, {}, true, "PLAN_CHANGED"],
    ["a plan that no longer has a price", { plan: { ...plan, monthlyPriceCents: 0 } }, {}, true, "PLAN_CHANGED"],
    ["a suspended organization", { status: "SUSPENDED" }, {}, true, "ORG_SUSPENDED"],
    ["a cardholder who left", {}, {}, false, "CARDHOLDER_LEFT"],
    ["a consent already stopped", {}, { stopReason: "TURNED_OFF" }, true, "TURNED_OFF"],
  ])("refuses %s", (_, org, consent, active, expected) => {
    expect(reason(org, consent, active)).toBe(expected);
  });
});

/** The service over one organization's in-memory rows. */
function world({ org = {}, consent = {}, order = null as any, settings = null as any } = {}) {
  const db = { org: { ...baseOrg, ...org } as any, consent: { ...baseConsent, ...consent } as any, order, settings, member: true };
  const row = () => (db.consent ? { ...db.consent, org: { ...db.org } } : null);
  const tx = {
    $queryRaw: async () => [{ id: "o" }],
    orgMember: { findFirst: async () => (db.member ? { id: "m" } : null) },
    user: { findUnique: async () => ({ suspendedAt: null }) },
    platformSettings: { findUnique: async () => db.settings },
    orgAutoRenewal: {
      findMany: async () => (db.consent ? [row()] : []),
      findUnique: async () => row(),
      update: async ({ data }: any) => Object.assign(db.consent, data),
      updateMany: async ({ data }: any) => (Object.assign(db.consent, data), { count: 1 }),
      deleteMany: async () => void (db.consent = null),
    },
    order: {
      findFirst: async () => (db.order?.status === "PENDING" && db.order.providerRef ? { id: db.order.id } : null),
      findMany: async () => (db.order?.status === "PENDING" ? [{ id: db.order.id }] : []),
      findUnique: async () => db.order && { ...db.order },
      create: async ({ data }: any) => (db.order = { id: "ord_1", status: "PENDING", providerRef: null, ...data }),
      update: async ({ data }: any) => Object.assign(db.order, data),
      updateMany: async ({ where, data }: any) => void (db.order && db.order.status === where.status && !where.autoRenewRequested && Object.assign(db.order, data)),
    },
  };
  const payments = {
    chargeRenewal: vi.fn(async () => (db.order.providerRef = "pi", { status: "PAID" }) as any),
    checkRenewal: vi.fn(async () => ({ status: "READY" }) as any),
    reconcilePendingPayment: vi.fn(async () => ({ status: "ABANDONED" })),
    removeSavedCard: vi.fn(),
  };
  const titles: string[] = [];
  const billing = {
    findOrg: async () => db.org,
    assertTeam: vi.fn(),
    settleOlderCheckouts: vi.fn(),
    notifyOwners: async (_db: unknown, _org: unknown, n: { title: string }) => (titles.push(n.title), []),
    sendEmails: vi.fn(),
  };
  const orders = { findById: async () => ({ ...db.order }), fulfill: vi.fn() };
  const prisma = { ...tx, $transaction: (fn: any) => fn(tx) };
  const service = new OrgAutoRenewService(prisma as never, payments as never, orders as never, { record: vi.fn() } as never, billing as never);
  return { service, db, payments, billing, titles };
}

describe("OrgAutoRenewService.run", () => {
  it("charges today's price once the period has ended", async () => {
    const { service, db, payments } = world({ org: { plan: { ...plan, monthlyPriceCents: 5000 } } });
    expect(await service.run(now)).toMatchObject({ charged: 1, failed: 0 });
    expect(db.order).toMatchObject({ totalCents: 5000, currency: "AUD", userId: "u", renewalFor: at(0), renewalAttempts: 1 });
    expect(payments.chargeRenewal).toHaveBeenCalledWith(expect.anything(), { customerId: "cus", paymentMethodId: "pm" });
  });

  it("sends the notice first and never charges within a day of it", async () => {
    const { service, db, payments, titles } = world({ consent: { remindedFor: null, remindedAt: null } });
    await service.run(now);
    expect(titles).toEqual(["Your plan renews soon"]);
    await service.run(at(0.9));
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
    await service.run(at(1));
    expect(payments.chargeRenewal).toHaveBeenCalledTimes(1);
    expect(db.consent).not.toBeNull();
  });

  it.each([
    ["before the period ends", { org: { planPeriodEnd: at(1) }, consent: { remindedFor: at(1) } }],
    ["after the grace period", { org: { planPeriodEnd: at(-7) }, consent: { remindedFor: at(-7), remindedAt: at(-14) } }],
    ["while the platform switch is off", { settings: { orgAutoRenewEnabled: false, stripeEnabled: true } }],
    ["while Stripe is switched off", { settings: { orgAutoRenewEnabled: true, stripeEnabled: false } }],
    ["for a period already paid", { order: { id: "ord_1", status: "PAID", renewalAttempts: 1 } }],
  ])("doesn't charge %s", async (_, state) => {
    const { service, db, payments } = world(state);
    await service.run(now);
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
    expect(db.consent.stopReason).toBeNull();
  });

  it("charges nothing else until an unclear payment is known", async () => {
    const { service, payments } = world({
      order: { id: "ord_1", status: "PENDING", providerRef: "pi", renewalAttempts: 1, userId: "u", orgPlanId: "std", planInterval: "MONTHLY", totalCents: 9900 },
    });
    payments.checkRenewal.mockResolvedValue({ status: "UNKNOWN" });
    await service.run(at(4));
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
    payments.checkRenewal.mockResolvedValue({ status: "PAID" });
    expect(await service.run(at(4))).toMatchObject({ charged: 1 });
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
  });

  it("tries a declined card on days 0, 3 and 5, leaving open checkouts alone in between, then stops", async () => {
    const { service, db, payments, billing, titles } = world();
    payments.chargeRenewal.mockImplementation(async () => (db.order.providerRef = "pi", { status: "DECLINED", code: "insufficient_funds", final: false }));
    for (const day of [0, 1, 2.9, 3, 4.9, 5, 6]) await service.run(at(day));
    expect(payments.chargeRenewal).toHaveBeenCalledTimes(3);
    expect(billing.settleOlderCheckouts).toHaveBeenCalledTimes(3);
    expect(titles).toEqual(["We couldn't renew your plan", "We couldn't renew your plan", "Automatic renewal is off"]);
    expect(payments.removeSavedCard).toHaveBeenCalledWith("pm");
    expect(db.consent).toBeNull();
    expect(db.order.status).toBe("FAILED");
  });

  it("stops at once when the bank wants the cardholder's approval", async () => {
    const { service, db, payments } = world();
    payments.chargeRenewal.mockResolvedValue({ status: "DECLINED", code: "authentication_required", final: true });
    await service.run(now);
    expect(db.consent).toBeNull();
  });

  it("checks again right before charging: a change made during the run wins", async () => {
    const { service, db, payments, billing } = world();
    billing.settleOlderCheckouts.mockImplementation(async () => void (db.consent.stopReason = "TURNED_OFF"));
    await service.run(now);
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
    expect(db.order).toBeNull();
  });
});

describe("OrgAutoRenewService.turnOff", () => {
  it("is for the organization's team only", async () => {
    const { service, db, billing } = world();
    billing.assertTeam.mockRejectedValue(new Error("not on the team"));
    await expect(service.turnOff({ id: "x" } as never, "acme")).rejects.toThrow("not on the team");
    expect(db.consent.stopReason).toBeNull();
  });

  it("stays off, and keeps trying to remove the card, when Stripe is down", async () => {
    const { service, db, payments } = world();
    payments.removeSavedCard.mockRejectedValueOnce(new Error("down"));
    await expect(service.turnOff({ id: "u" } as never, "acme")).resolves.toEqual({ ok: true });
    expect(db.consent.stopReason).toBe("TURNED_OFF");
    await service.run(now);
    expect(payments.chargeRenewal).not.toHaveBeenCalled();
    expect(db.consent).toBeNull();
  });
});

describe("OrgSubscriptionActivator.startAutoRenew", () => {
  function activator({ requested = 1, org = {}, status = "PAID", old = null as string | null } = {}) {
    const upsert = vi.fn();
    const tx = {
      $queryRaw: async () => [{ id: "o" }],
      order: { updateMany: async () => ({ count: requested }), findUnique: async () => ({ status }) },
      organization: { findUnique: async () => ({ ...baseOrg, planOrderId: "ord_1", planChangedAt: new Date(0), planPeriodEnd: at(30), ...org }) },
      orgMember: { findFirst: async () => ({ id: "m" }), findMany: async () => [{ userId: "u" }] },
      user: { findUnique: async () => ({ suspendedAt: null }) },
      platformSettings: { findUnique: async () => null },
      orgAutoRenewal: { findUnique: async () => (old ? { stripePaymentMethodId: old } : null), upsert },
    };
    const notifications = { notify: vi.fn(), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const act = new OrgSubscriptionActivator({ $transaction: (fn: any) => fn(tx) } as never, notifications as never, { record: vi.fn() } as never);
    const order = { id: "ord_1", orgId: "o", orgPlanId: "std", planInterval: "MONTHLY", userId: "u", totalCents: 9900 };
    return { upsert, start: () => act.startAutoRenew(order as never, { customerId: "cus", paymentMethodId: "pm_new", label: "Visa ending 4242" }) };
  }

  it("records the agreed plan and price, and hands back the card it replaces", async () => {
    const { start, upsert } = activator({ old: "pm_old" });
    await expect(start()).resolves.toEqual(["pm_old"]);
    expect(upsert.mock.calls[0][0].create).toMatchObject({ orgId: "o", userId: "u", planId: "std", interval: "MONTHLY", maxCents: 9900, stopReason: null });
  });

  it("does nothing the second time, so a repeated message can't turn it back on", async () => {
    const { start, upsert } = activator({ requested: 0 });
    await expect(start()).resolves.toEqual([]);
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each([
    ["the plan runs on another payment", { org: { planOrderId: "ord_other" } }],
    ["the payment was refunded", { status: "REFUNDED" }],
    ["the organization is suspended", { org: { status: "SUSPENDED" } }],
  ])("refuses and hands the new card back when %s", async (_, state) => {
    const { start, upsert } = activator(state);
    await expect(start()).resolves.toEqual(["pm_new"]);
    expect(upsert).not.toHaveBeenCalled();
  });
});

describe("money going back", () => {
  it("stops automatic renewal when a payment is refunded or disputed", async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $queryRaw: async () => [{ id: "o" }],
      order: { findMany: async () => [], updateMany: async () => ({ count: 1 }) },
      organization: { findUnique: async () => baseOrg, findUniqueOrThrow: async () => ({ ...baseOrg, planPaidCents: 0, planPeriodStart: null }) },
      orgMember: { findMany: async () => [{ userId: "u" }] },
      orgAutoRenewal: { updateMany },
    };
    const notifications = { notify: vi.fn(), notifyAdmins: vi.fn().mockResolvedValue([]), notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined) };
    const act = new OrgSubscriptionActivator({ $transaction: (fn: any) => fn(tx) } as never, notifications as never, { record: vi.fn() } as never);
    const order = { id: "ord_1", orgId: "o", userId: "u", totalCents: 9900 } as never;
    await act.reverse(order, { actorUserId: null, reason: "x", how: "refunded" });
    await act.flagForReview(order, "a dispute opened");
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenCalledWith({ where: { orgId: "o", stopReason: null }, data: { stopReason: "PAYMENT_REVERSED" } });
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({ title: "Automatic renewal is off" }), tx);
  });
});
