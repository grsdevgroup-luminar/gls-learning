import { describe, expect, it, vi } from "vitest";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { planBuildPrice } from "@grslearning/shared";
import { OrgBillingService } from "../org-billing.service";
import { customPlanRequestDetails, loadPlanBuilder } from "../org-plan-options";

const opt = (id: string, kind: string, value: number, monthly: number, yearly: number | null = monthly * 10) => ({
  id, kind, value, monthlyPriceCents: monthly, yearlyPriceCents: yearly, active: true,
});
// The seeded starting prices for Standard's sizes (A$99 in total).
const OPTIONS = [
  opt("o_seats", "SEATS", 50, 4700),
  opt("o_courses", "COURSES", 15, 1800),
  opt("o_minutes", "COURSE_MINUTES", 1200, 1000),
  opt("o_staff", "STAFF", 5, 600),
  opt("o_storage", "STORAGE_GB", 50, 1000),
  opt("o_stream", "STREAMING_GB", 300, 500),
  opt("o_upload", "UPLOAD_MINUTES", 300, 300),
];
const selection = {
  SEATS: "o_seats", COURSES: "o_courses", COURSE_MINUTES: "o_minutes", STAFF: "o_staff",
  STORAGE_GB: "o_storage", STREAMING_GB: "o_stream", UPLOAD_MINUTES: "o_upload",
};
const owner = { id: "owner_1", role: "ORG_ADMIN" } as never;

function db(options = OPTIONS) {
  return {
    orgPlanOption: {
      findMany: vi.fn(({ where }: { where?: { id?: { in: string[] } } } = {}) =>
        Promise.resolve(options.filter((o) => o.active && (!where?.id || where.id.in.includes(o.id))))),
    },
  };
}

function makeBilling({ options = OPTIONS, open = false, isOwner = true } = {}) {
  const prisma = {
    ...db(options),
    organization: {
      findFirst: vi.fn().mockResolvedValue({ id: "org_1", slug: "acme", name: "Acme", requestedSeats: 40, plan: {} }),
      findUnique: vi.fn().mockResolvedValue({ id: "org_1", slug: "acme", name: "Acme" }),
      updateMany: vi.fn().mockResolvedValue({ count: open ? 0 : 1 }),
    },
    orgMember: {
      findFirst: vi.fn().mockResolvedValue(isOwner ? { id: "m" } : null),
      findMany: vi.fn().mockResolvedValue([{ userId: "owner_1" }]),
    },
  };
  const notifications = {
    notifyAdmins: vi.fn().mockResolvedValue([]),
    notify: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  };
  const service = new OrgBillingService(prisma as never, { get: vi.fn() } as never, {} as never, {} as never, notifications as never, { record: vi.fn() } as never, {} as never);
  return { service, prisma, notifications };
}

describe("request a custom plan from the options", () => {
  it("stores the picks priced from the database and tells admins what was picked", async () => {
    const { service, prisma, notifications } = makeBilling();
    await service.requestCustomPlan(owner, "acme", { selection, note: "Starting in March" });
    const data = prisma.organization.updateMany.mock.calls[0][0].data;
    expect(data.customPlanRequestDetails).toEqual({
      seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50,
      streamingGbMonthly: 300, uploadMinutesMonthly: 300, monthlyPriceCents: 9900, yearlyPriceCents: 99000,
    });
    expect(notifications.notifyAdmins.mock.calls[0][0].body).toBe(
      'Acme requested a custom plan: "Starting in March". 50 seats · 15 courses · 1,200 min video · 5 team users · 50 GB storage · 300 GB streaming/month · 300 min uploads/month, estimated A$99.00/month.',
    );
  });

  it("a note-only request stores no picks", async () => {
    const { service, prisma } = makeBilling();
    await service.requestCustomPlan(owner, "acme", { note: "Call me" });
    expect(prisma.organization.updateMany.mock.calls[0][0].data.customPlanRequestDetails).toBe(Prisma.DbNull);
  });

  it("only the owner can send it", async () => {
    const { service, prisma } = makeBilling({ isOwner: false });
    await expect(service.requestCustomPlan(owner, "acme", { selection })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.organization.updateMany).not.toHaveBeenCalled();
  });

  it("refuses a pick that's switched off", async () => {
    const { service, prisma } = makeBilling({ options: OPTIONS.map((o) => (o.id === "o_staff" ? { ...o, active: false } : o)) });
    await expect(service.requestCustomPlan(owner, "acme", { selection })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.organization.updateMany).not.toHaveBeenCalled();
  });

  it("streaming and uploads come from the owner's picks", async () => {
    const more = [...OPTIONS, opt("o_stream_big", "STREAMING_GB", 2000, 2000), opt("o_upload_big", "UPLOAD_MINUTES", 3000, 1500)];
    const d = await customPlanRequestDetails(db(more) as never, { ...selection, STREAMING_GB: "o_stream_big", UPLOAD_MINUTES: "o_upload_big" });
    expect(d).toMatchObject({ streamingGbMonthly: 2000, uploadMinutesMonthly: 3000, monthlyPriceCents: 9900 - 500 - 300 + 2000 + 1500 });
  });

  it("refuses a pick sent for the wrong limit", async () => {
    await expect(customPlanRequestDetails(db() as never, { ...selection, STAFF: "o_seats" })).rejects.toBeInstanceOf(ConflictException);
  });

  it("one open request at a time", async () => {
    const { service } = makeBilling({ open: true });
    await expect(service.requestCustomPlan(owner, "acme", { selection })).rejects.toBeInstanceOf(ConflictException);
  });
});

describe("what the organization sees", () => {
  it("gets its choices and its request without any price, but its offered plan with one", async () => {
    const { service, prisma } = makeBilling();
    const details = await customPlanRequestDetails(db() as never, selection);
    prisma.organization.findFirst.mockResolvedValue({
      id: "org_1", slug: "acme", name: "Acme", requestedSeats: 40, planId: "plan_free", planPeriodEnd: null,
      plan: { id: "plan_free", name: "Free", isFree: true },
      customPlanRequestedAt: new Date(), customPlanRequestNote: "Hi", customPlanRequestDetails: details,
    });
    const offer = { id: "plan_acme", name: "Acme Custom Plan", orgId: "org_1", active: true, isFree: false, monthlyPriceCents: 12345, yearlyPriceCents: null };
    Object.assign(prisma, { orgPlan: { findMany: vi.fn().mockResolvedValue([offer]) }, order: { findMany: vi.fn().mockResolvedValue([]) }, orgAutoRenewal: { findUnique: vi.fn().mockResolvedValue(null) }, platformSettings: { findUnique: vi.fn().mockResolvedValue(null) } });
    vi.spyOn(service as never, "usage" as never).mockResolvedValue({} as never);

    const out = await service.billing(owner, "acme");
    expect(out.builder?.options).toHaveLength(OPTIONS.length);
    expect(JSON.stringify(out.builder)).not.toMatch(/price/i);
    expect(out.customPlanRequest?.details).toEqual({
      seatLimit: 50, courseLimit: 15, courseMinutesLimit: 1200, staffLimit: 5, storageGbLimit: 50,
      streamingGbMonthly: 300, uploadMinutesMonthly: 300,
    });
    expect(out.plans).toEqual([expect.objectContaining({ id: "plan_acme", monthlyPriceCents: 12345 })]);
  });
});

describe("admin declines a request", () => {
  it("closes it, clears the picks and emails the owner with the reason", async () => {
    const { service, prisma, notifications } = makeBilling();
    await service.declineCustomPlanRequest("admin", "org_1", { reason: "1,000 seats needs a call with our team." });
    expect(prisma.organization.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: "org_1", customPlanRequestedAt: { not: null } },
      data: { customPlanRequestedAt: null, customPlanRequestNote: null, customPlanRequestDetails: Prisma.DbNull, customPlanRequestRemindedAt: null },
    });
    const [input, template] = notifications.notifyEmailAfterCommit.mock.calls[0];
    expect(template).toBe("ORG_CUSTOM_PLAN_DECLINED");
    expect(input.body).toContain(": 1,000 seats needs a call with our team.");
  });

  it("refuses when there's no open request", async () => {
    const { service } = makeBilling({ open: true });
    await expect(service.declineCustomPlanRequest("admin", "org_1", {})).rejects.toBeInstanceOf(ConflictException);
  });
});

describe("options availability and estimate", () => {
  it("the builder is off until every limit has an active option", async () => {
    expect(await loadPlanBuilder(db(OPTIONS.filter((o) => o.kind !== "STAFF")) as never)).toBeNull();
    expect(await loadPlanBuilder(db(OPTIONS.filter((o) => o.kind !== "STREAMING_GB")) as never)).toBeNull();
    expect((await loadPlanBuilder(db() as never))?.options).toHaveLength(OPTIONS.length);
  });

  it("adds up the picks; yearly only when every pick has a yearly price", () => {
    expect(planBuildPrice(OPTIONS, "MONTHLY")).toBe(9900);
    expect(planBuildPrice(OPTIONS, "YEARLY")).toBe(99000);
    expect(planBuildPrice([...OPTIONS, opt("x", "SEATS", 1, 100, null)], "YEARLY")).toBeNull();
  });
});
