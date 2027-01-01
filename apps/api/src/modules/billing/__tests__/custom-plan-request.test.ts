import { describe, expect, it, vi } from "vitest";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { OrgBillingService } from "../org-billing.service";

const owner = { id: "owner_1", email: "o@acme.test", role: "ORG_ADMIN" } as never;
const org = {
  id: "org_1", slug: "acme", name: "Acme", requestedSeats: 40,
  customPlanRequestedAt: null, customPlanRequestNote: null,
  plan: { id: "plan_free", name: "Free", isFree: true },
};

function make(opts: { member?: unknown; updated?: number } = {}) {
  const prisma = {
    organization: {
      findFirst: vi.fn().mockResolvedValue(org),
      findUnique: vi.fn().mockResolvedValue({ id: "org_1", slug: "acme", name: "Acme" }),
      updateMany: vi.fn().mockResolvedValue({ count: opts.updated ?? 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    orgMember: {
      findFirst: vi.fn().mockResolvedValue("member" in opts ? opts.member : { id: "m1" }),
      findMany: vi.fn().mockResolvedValue([{ userId: "owner_1" }]),
    },
    orgPlan: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
  };
  const notifications = {
    notify: vi.fn(),
    notifyAdmins: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  };
  const audit = { record: vi.fn() };
  const service = new OrgBillingService(prisma as never, {} as never, {} as never, {} as never, notifications as never, audit as never, {} as never);
  return { service, prisma, notifications };
}

describe("OrgBillingService.requestCustomPlan", () => {
  it("opens a request once and alerts the platform admins", async () => {
    const { service, prisma, notifications } = make();
    await expect(service.requestCustomPlan(owner, "acme", { note: "  We need 40 seats  " })).resolves.toEqual({ ok: true });
    expect(prisma.organization.updateMany).toHaveBeenCalledWith({
      where: { id: "org_1", customPlanRequestedAt: null },
      data: { customPlanRequestedAt: expect.any(Date), customPlanRequestNote: "We need 40 seats", customPlanRequestDetails: Prisma.DbNull, customPlanRequestRemindedAt: null },
    });
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({
      event: "ORG_CUSTOM_PLAN_REQUESTED",
      body: 'Acme requested a custom plan: "We need 40 seats". Requested seats: 40.',
      href: "/admin/organizations?plan=org_1",
    }));
  });

  it("refuses a second request while one is open", async () => {
    const { service, notifications } = make({ updated: 0 });
    await expect(service.requestCustomPlan(owner, "acme", {})).rejects.toBeInstanceOf(ConflictException);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it("is for the organization's owners only", async () => {
    const { service, prisma } = make({ member: null });
    await expect(service.requestCustomPlan(owner, "acme", {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organization.updateMany).not.toHaveBeenCalled();
  });
});

describe("OrgBillingService.createPlan for one organization", () => {
  const input = { code: "acme_40", name: "Acme 40", orgId: "org_1", active: true, monthlyPriceCents: 15000, yearlyPriceCents: null, seatLimit: 50, courseLimit: 10, courseMinutesLimit: 600, staffLimit: 5, storageGbLimit: 10, streamingGbMonthly: null, uploadMinutesMonthly: null, sortOrder: 0 } as never;

  it("closes the request and tells the owners their plan is ready", async () => {
    const { service, prisma, notifications } = make();
    prisma.orgPlan.create.mockResolvedValue({ id: "plan_acme", name: "Acme 40", orgId: "org_1", active: true, isFree: false, monthlyPriceCents: 15000, yearlyPriceCents: null });
    await service.createPlan("admin_1", input);
    expect(prisma.organization.update).toHaveBeenCalledWith({
      where: { id: "org_1" },
      data: { customPlanRequestedAt: null, customPlanRequestNote: null, customPlanRequestDetails: Prisma.DbNull, customPlanRequestRemindedAt: null },
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ event: "ORG_CUSTOM_PLAN_READY", userId: "owner_1", href: "/org/acme/billing" }),
      prisma,
    );
  });

  it("doesn't notify for public plans", async () => {
    const { service, prisma, notifications } = make();
    prisma.orgPlan.create.mockResolvedValue({ id: "plan_pub", name: "Pro", orgId: null, active: true, isFree: false });
    await service.createPlan("admin_1", { ...(input as object), orgId: undefined } as never);
    expect(prisma.organization.update).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe("OrgBillingService.createPlan when notifying fails", () => {
  it("still returns the saved plan", async () => {
    const { service, prisma, notifications } = make();
    prisma.orgPlan.create.mockResolvedValue({ id: "plan_acme", name: "Acme 40", orgId: "org_1", active: true, isFree: false, monthlyPriceCents: 15000, yearlyPriceCents: null });
    notifications.notify.mockRejectedValue(new Error("db down"));
    await expect(service.createPlan("admin_1", { code: "acme-40", name: "Acme 40", orgId: "org_1", monthlyPriceCents: 15000, seatLimit: 40, courseLimit: 10, courseMinutesLimit: 600, staffLimit: 5 } as never))
      .resolves.toEqual(expect.objectContaining({ id: "plan_acme" }));
  });
});

describe("OrgBillingService.updatePlan for one organization", () => {
  const plan = { id: "plan_acme", code: "acme", name: "Acme 40", orgId: "org_1", active: true, isFree: false, monthlyPriceCents: 15000, yearlyPriceCents: null };
  // Editing may be unrelated to the request (a typo, a price fix), so it never answers it.
  it.each([1, 0])("with %i open request(s), leaves the request open and tells nobody", async (open) => {
    const { service, prisma, notifications } = make();
    const tx = { $queryRaw: vi.fn(), orgPlan: { findUnique: vi.fn().mockResolvedValue(plan), update: vi.fn().mockResolvedValue(plan) }, organization: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) } };
    Object.assign(prisma, { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) });
    Object.assign(prisma.organization, { count: vi.fn().mockResolvedValue(open) });
    await service.updatePlan("admin_1", "plan_acme", plan as never);
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(prisma.organization.update).not.toHaveBeenCalled();
  });
});

describe("OrgBillingService.cancelCustomPlanRequest", () => {
  it("lets the owner withdraw their open request and tells the admins", async () => {
    const { service, prisma, notifications } = make();
    await expect(service.cancelCustomPlanRequest(owner, "acme")).resolves.toEqual({ ok: true });
    expect(prisma.organization.updateMany).toHaveBeenCalledWith({
      where: { id: "org_1", customPlanRequestedAt: { not: null } },
      data: { customPlanRequestedAt: null, customPlanRequestNote: null, customPlanRequestDetails: Prisma.DbNull, customPlanRequestRemindedAt: null },
    });
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ title: "Custom plan request withdrawn", href: "/admin/organizations?plan=org_1" }));
  });

  it("refuses when there's no open request", async () => {
    const { service, notifications } = make({ updated: 0 });
    await expect(service.cancelCustomPlanRequest(owner, "acme")).rejects.toBeInstanceOf(ConflictException);
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });

  it("is for the organization's owners only", async () => {
    const { service, prisma } = make({ member: null });
    await expect(service.cancelCustomPlanRequest(owner, "acme")).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organization.updateMany).not.toHaveBeenCalled();
  });
});

describe("OrgBillingService.remindOpenCustomPlanRequests", () => {
  const now = new Date("2027-01-10T00:00:00Z");

  it("reminds the admins about a request waiting 3+ days and stamps it", async () => {
    const { service, prisma, notifications } = make();
    (prisma.organization as unknown as { findMany: unknown }).findMany = vi.fn().mockResolvedValue([
      { id: "org_1", name: "Acme", customPlanRequestedAt: new Date("2027-01-05T00:00:00Z") },
    ]);
    await expect(service.remindOpenCustomPlanRequests(now)).resolves.toEqual({ reminded: 1 });
    expect(prisma.organization.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: "org_1" }),
      data: { customPlanRequestRemindedAt: now },
    }));
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({
      title: "Custom plan request waiting",
      body: expect.stringContaining("waiting 5 days"),
      href: "/admin/organizations?plan=org_1",
    }));
  });

  it("doesn't remind twice when another run already claimed it", async () => {
    const { service, prisma, notifications } = make({ updated: 0 });
    (prisma.organization as unknown as { findMany: unknown }).findMany = vi.fn().mockResolvedValue([
      { id: "org_1", name: "Acme", customPlanRequestedAt: new Date("2027-01-05T00:00:00Z") },
    ]);
    await expect(service.remindOpenCustomPlanRequests(now)).resolves.toEqual({ reminded: 0 });
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});
