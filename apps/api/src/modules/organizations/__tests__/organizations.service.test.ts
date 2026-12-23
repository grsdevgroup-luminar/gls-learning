import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { PrismaService } from "../../../prisma/prisma.service";
import type { EmailService } from "../../email/email.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { AdminService } from "../../admin/admin.service";
import type { AuditService } from "../../../common/audit/audit.service";
import { OrganizationsService } from "../organizations.service";
import type { OrganizationsRepository, OrgRow } from "../organizations.repository";

const platformAdmin: RequestUser = {
  id: "admin_1",
  email: "admin@grslearning.dev",
  role: "ADMIN",
};
const orgAdminUser: RequestUser = {
  id: "org_admin_1",
  email: "orgadmin@techcorp.io",
  role: "ORG_ADMIN",
};

function makeOrgRow(overrides: Partial<OrgRow> = {}): OrgRow {
  return {
    id: "org_1",
    slug: "techcorp",
    name: "TechCorp",
    domain: null,
    logoUrl: null,
    adminEmail: "admin@techcorp.io",
    status: "TRIAL",
    suspensionMode: null,
    accessLocksAt: null,
    seatCount: 10,
    usedSeats: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    members: [],
    _count: { courseAssignments: 0 },
    ...overrides,
  } as unknown as OrgRow;
}

function makeService(repoOverrides: Partial<OrganizationsRepository> = {}) {
  const repo = {
    findOrgBySlug: vi.fn().mockResolvedValue(null),
    findUserByEmail: vi.fn().mockResolvedValue(null),
    findOrgBySlugOrId: vi.fn(),
    findAdminMembership: vi.fn(),
    findOrgMembership: vi.fn(),
    findOrgCourses: vi.fn().mockResolvedValue([]),
    findCourseStatus: vi.fn().mockResolvedValue({ title: "Intro to React", status: "PUBLISHED" }),
    findCourseInOrg: vi.fn().mockResolvedValue(null),
    findOrgAdminUserIds: vi.fn().mockResolvedValue([]),
    ...repoOverrides,
  } as unknown as OrganizationsRepository;

  const prisma = {
    $transaction: vi.fn(async (fn: (tx: object) => Promise<unknown>) => fn({})),
    $queryRaw: vi.fn().mockResolvedValue([]),
  } as unknown as PrismaService;

  const email = {
    sendOrgAdminWelcome: vi.fn().mockResolvedValue(undefined),
  } as unknown as EmailService;

  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyEmailAfterCommit: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;
  const admin = {} as AdminService;
  const audit = { record: vi.fn().mockResolvedValue(undefined) } as unknown as AuditService;

  const service = new OrganizationsService(
    prisma,
    repo,
    email,
    notifications,
    admin,
    audit,
    { getUrl: vi.fn().mockResolvedValue("") } as never,
    { organizationPreview: vi.fn().mockResolvedValue({ id: "course_1" }) } as never,
  );
  return { service, repo, email, notifications, prisma };
}

describe("OrganizationsService.create", () => {
  beforeEach(() => vi.clearAllMocks());

  it("auto-generates a unique slug, appending -2/-3 on collision", async () => {
    const createOrganizationWithAdmin = vi.fn().mockResolvedValue(makeOrgRow({ slug: "techcorp-3" }));
    const findOrgBySlug = vi.fn(async (slug: string) =>
      slug === "techcorp" || slug === "techcorp-2" ? { id: "x" } : null,
    ) as unknown as OrganizationsRepository["findOrgBySlug"];
    const { service } = makeService({ findOrgBySlug, createOrganizationWithAdmin });

    await service.create({
      name: "TechCorp",
      adminEmail: "admin@techcorp.io",
      seatCount: 10,
    });

    expect(createOrganizationWithAdmin).toHaveBeenCalledWith(
      expect.objectContaining({ slug: "techcorp-3" }),
      expect.anything(),
      expect.anything(),
    );
  });

  it("rejects when the admin email already has an account", async () => {
    const { service } = makeService({
      findUserByEmail: vi.fn().mockResolvedValue({ id: "existing_user" }),
    });

    await expect(
      service.create({ name: "TechCorp", adminEmail: "taken@techcorp.io", seatCount: 10 }),
    ).rejects.toThrow(BadRequestException);
  });

  it("provisions a passwordless admin and reports email delivery success", async () => {
    const createOrganizationWithAdmin = vi.fn().mockResolvedValue(makeOrgRow());
    const { service, email } = makeService({ createOrganizationWithAdmin });

    const result = await service.create({
      name: "TechCorp",
      adminEmail: "admin@techcorp.io",
      seatCount: 10,
    });

    expect(result).not.toHaveProperty("tempPassword");
    expect(result.welcomeEmailSent).toBe(true);
    expect(email.sendOrgAdminWelcome).toHaveBeenCalledWith("admin@techcorp.io", "admin", "TechCorp");
    expect(createOrganizationWithAdmin.mock.calls[0][1]).toEqual({ email: "admin@techcorp.io", name: "admin" });
  });

  it("creates an in-app welcome notification for the new org admin before the transaction commits", async () => {
    const createOrganizationWithAdmin = vi.fn().mockResolvedValue(makeOrgRow());
    const findOrgAdminUserIds = vi.fn().mockResolvedValue([{ userId: orgAdminUser.id }]);
    const { service, notifications } = makeService({ createOrganizationWithAdmin, findOrgAdminUserIds });

    await service.create({ name: "TechCorp", adminEmail: "admin@techcorp.io", seatCount: 10 });

    expect(findOrgAdminUserIds).toHaveBeenCalledWith("org_1", expect.anything());
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: orgAdminUser.id,
        event: "ORG_INVITE_RECEIVED",
        title: "Welcome to GRS Learning",
        href: "/org/techcorp",
        skipEmail: true,
      }),
      expect.anything(),
    );
    expect(notifications.notifyEmailAfterCommit).not.toHaveBeenCalled();
  });

  it("still returns the org if the welcome email fails to send", async () => {
    const createOrganizationWithAdmin = vi.fn().mockResolvedValue(makeOrgRow());
    const { service, email } = makeService({ createOrganizationWithAdmin });
    vi.mocked(email.sendOrgAdminWelcome).mockRejectedValue(new Error("smtp down"));

    const result = await service.create({
      name: "TechCorp",
      adminEmail: "admin@techcorp.io",
      seatCount: 10,
    });

    expect(result.welcomeEmailSent).toBe(false);
  });
});

describe("OrganizationsService.update — suspension", () => {
  beforeEach(() => vi.clearAllMocks());

  it("defaults to LOCK_NOW with accessLocksAt in the past", async () => {
    const updateOrganization = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({
      updateOrganization,
      findOrgBySlugOrId: vi.fn().mockResolvedValue(makeOrgRow({ status: "SUSPENDED" })),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ status: "SUSPENDED" }));

    await service.update(platformAdmin, "org_1", { status: "SUSPENDED" });

    const [, data] = updateOrganization.mock.calls[0];
    expect(data.suspensionMode).toBe("LOCK_NOW");
    expect(data.accessLocksAt.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("computes a future accessLocksAt for a grace-period suspension", async () => {
    const updateOrganization = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ updateOrganization });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await service.update(platformAdmin, "org_1", {
      status: "SUSPENDED",
      suspensionMode: "GRACE_PERIOD",
      graceDays: 14,
    });

    const [, data] = updateOrganization.mock.calls[0];
    expect(data.suspensionMode).toBe("GRACE_PERIOD");
    const expected = Date.now() + 14 * 86_400_000;
    expect(data.accessLocksAt.getTime()).toBeGreaterThan(Date.now());
    expect(Math.abs(data.accessLocksAt.getTime() - expected)).toBeLessThan(5000);
  });

  it("requires graceDays for a grace-period suspension", async () => {
    const { service, repo } = makeService();
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await expect(
      service.update(platformAdmin, "org_1", {
        status: "SUSPENDED",
        suspensionMode: "GRACE_PERIOD",
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it("clears suspension fields on reactivation", async () => {
    const updateOrganization = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ updateOrganization });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(
      makeOrgRow({ status: "SUSPENDED", suspensionMode: "LOCK_NOW", accessLocksAt: new Date() }),
    );

    await service.update(platformAdmin, "org_1", { status: "ACTIVE" });

    const [, data] = updateOrganization.mock.calls[0];
    expect(data.suspensionMode).toBeNull();
    expect(data.accessLocksAt).toBeNull();
  });

  it("rejects a non-platform-admin trying to change status or suspensionMode", async () => {
    const { service, repo } = makeService({
      findAdminMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await expect(
      service.update(orgAdminUser, "org_1", { suspensionMode: "LOCK_NOW" }),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe("organization admin change notifications", () => {
  const admins = [{ userId: "org_admin_1" }, { userId: "org_admin_2" }, { userId: null }];

  it.each([
    ["TRIAL", "ACTIVE"],
    ["ACTIVE", "SUSPENDED"],
    ["SUSPENDED", "TRIAL"],
  ] as const)("notifies current admins when status changes from %s to %s", async (before, after) => {
    const { service, repo, notifications } = makeService({
      updateOrganization: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ status: before }));

    await service.update(platformAdmin, "org_1", { status: after });

    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "org_admin_1", event: "ORG_STATUS_CHANGED", href: "/org/techcorp",
    }), expect.anything());
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledTimes(2);
  });

  it("does not notify on an unchanged status or a branding-only edit", async () => {
    const { service, repo, notifications } = makeService({
      updateOrganization: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ status: "ACTIVE" }));

    await service.update(platformAdmin, "org_1", { status: "ACTIVE" });
    await service.update(platformAdmin, "org_1", { name: "New name" });

    expect(notifications.notify).not.toHaveBeenCalled();
    expect(notifications.notifyEmailAfterCommit).not.toHaveBeenCalled();
  });

  it.each([
    [10, 25, "Seats increased"],
    [10, 4, "Seats decreased"],
  ] as const)("notifies and emails current admins when seats go from %i to %i", async (before, after, title) => {
    const { service, repo, notifications } = makeService({
      updateOrganization: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ seatCount: before, usedSeats: 3 }));

    await service.update(platformAdmin, "org_1", { seatCount: after });

    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "org_admin_1",
      event: "ORG_SEATS_CHANGED",
      title,
      body: expect.stringContaining(`now has ${after} seats (was ${before}). 3 are in use.`),
      href: "/org/techcorp/members",
    }), expect.anything());
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledTimes(2);
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "org_admin_2", event: "ORG_SEATS_CHANGED" }),
    );
  });

  it("does not notify when the seat count is saved unchanged", async () => {
    const { service, repo, notifications } = makeService({
      updateOrganization: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ seatCount: 10 }));

    await service.update(platformAdmin, "org_1", { seatCount: 10 });

    expect(notifications.notify).not.toHaveBeenCalled();
    expect(notifications.notifyEmailAfterCommit).not.toHaveBeenCalled();
  });

  it("sends both notices when seats and status change together", async () => {
    const { service, repo, notifications } = makeService({
      updateOrganization: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue([{ userId: "org_admin_1" }]),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ status: "TRIAL", seatCount: 10 }));

    await service.update(platformAdmin, "org_1", { status: "ACTIVE", seatCount: 20 });

    const events = vi.mocked(notifications.notifyEmailAfterCommit).mock.calls.map(([input]) => input.event);
    expect(events.sort()).toEqual(["ORG_SEATS_CHANGED", "ORG_STATUS_CHANGED"]);
  });

  it("notifies only the target organization's admins after assignment", async () => {
    const { service, repo, notifications } = makeService({
      assignCourseToOrg: vi.fn().mockResolvedValue(undefined),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await service.assignCourse(platformAdmin, "org_1", { courseId: "course_1" });

    expect(repo.findOrgAdminUserIds).toHaveBeenCalledWith("org_1", expect.anything());
    expect(notifications.notify).toHaveBeenCalledTimes(2);
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "org_admin_1", event: "ORG_COURSE_ASSIGNED",
      body: "Intro to React is now available to TechCorp.", href: "/org/techcorp/courses",
    }), expect.anything());
    expect(notifications.notifyEmailAfterCommit).toHaveBeenCalledTimes(2);
  });

  it("notifies the same admins when a course is removed", async () => {
    const { service, repo, notifications } = makeService({
      findCourseInOrg: vi.fn().mockResolvedValue({ id: "assignment_1" }),
      unassignCourseFromOrg: vi.fn().mockResolvedValue({ count: 1 }),
      findOrgAdminUserIds: vi.fn().mockResolvedValue(admins),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await service.unassignCourse(platformAdmin, "org_1", "course_1");

    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "org_admin_1", event: "ORG_COURSE_UNASSIGNED",
      body: "Intro to React is no longer assigned to TechCorp.",
    }), expect.anything());
  });
});

describe("OrganizationsService — lock enforcement", () => {
  beforeEach(() => vi.clearAllMocks());

  const lockedOrg = makeOrgRow({
    status: "SUSPENDED",
    suspensionMode: "LOCK_NOW",
    accessLocksAt: new Date(Date.now() - 1000),
  });

  it("lets the org's own admin read lock status so the portal can show the suspension state", async () => {
    const { service, repo } = makeService({
      findAdminMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(lockedOrg);

    await expect(service.get(orgAdminUser, "org_1")).resolves.toMatchObject({
      id: "org_1",
      accessLocked: true,
    });
  });

  it("platform ADMIN still has full access to a locked org", async () => {
    const { service, repo } = makeService();
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(lockedOrg);

    await expect(service.get(platformAdmin, "org_1")).resolves.toMatchObject({ id: "org_1" });
  });

  it("blocks a member from listing courses once access is locked", async () => {
    const { service, repo } = makeService({
      findOrgMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(lockedOrg);

    await expect(
      service.listCourses({ ...orgAdminUser, role: "STUDENT" }, "org_1"),
    ).rejects.toThrow(ForbiddenException);
  });

  it("blocks the org admin from learning metrics once access is locked", async () => {
    const { service, repo } = makeService({
      findAdminMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(lockedOrg);

    await expect(service.learningDashboard(orgAdminUser, "org_1")).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe("OrganizationsService — course assignment is platform-admin only", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects an org's own admin trying to assign a course", async () => {
    const { service, repo } = makeService({
      findAdminMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await expect(
      service.assignCourse(orgAdminUser, "org_1", { courseId: "course_1" }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("rejects an org's own admin trying to unassign a course", async () => {
    const { service, repo } = makeService({
      findAdminMembership: vi.fn().mockResolvedValue({ id: "member_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await expect(
      service.unassignCourse(orgAdminUser, "org_1", "course_1"),
    ).rejects.toThrow(ForbiddenException);
  });

  it("lets the platform ADMIN assign a published PUBLIC course", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ assignCourseToOrg });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());
    vi.mocked(repo.findCourseStatus).mockResolvedValue({ status: "PUBLISHED" });

    await service.assignCourse(platformAdmin, "org_1", { courseId: "course_1" });
    expect(assignCourseToOrg).toHaveBeenCalledWith("course_1", "org_1", expect.anything());
  });

  it("lets the platform ADMIN assign a published PRIVATE course — no visibility precondition", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ assignCourseToOrg });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());
    vi.mocked(repo.findCourseStatus).mockResolvedValue({ status: "PUBLISHED" });

    await service.assignCourse(platformAdmin, "org_1", { courseId: "course_1" });
    expect(assignCourseToOrg).toHaveBeenCalledWith("course_1", "org_1", expect.anything());
  });

  it("rejects assigning a course that isn't Published yet", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ assignCourseToOrg });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());
    vi.mocked(repo.findCourseStatus).mockResolvedValue({ status: "DRAFT" });

    await expect(
      service.assignCourse(platformAdmin, "org_1", { courseId: "course_1" }),
    ).rejects.toThrow(BadRequestException);
    expect(assignCourseToOrg).not.toHaveBeenCalled();
  });

  it("rejects re-assigning a course already assigned to the org", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({
      assignCourseToOrg,
      findCourseInOrg: vi.fn().mockResolvedValue({ id: "assignment_1" }),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());
    vi.mocked(repo.findCourseStatus).mockResolvedValue({ status: "PUBLISHED" });

    await expect(
      service.assignCourse(platformAdmin, "org_1", { courseId: "course_1" }),
    ).rejects.toThrow(BadRequestException);
    expect(assignCourseToOrg).not.toHaveBeenCalled();
  });

  it("allows the same course to be assigned to a second, different org", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({
      assignCourseToOrg,
      findCourseInOrg: vi.fn().mockResolvedValue(null),
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ id: "org_2", slug: "org-two" }));
    vi.mocked(repo.findCourseStatus).mockResolvedValue({ status: "PUBLISHED" });

    await service.assignCourse(platformAdmin, "org_2", { courseId: "course_1" });
    expect(assignCourseToOrg).toHaveBeenCalledWith("course_1", "org_2", expect.anything());
  });

  it("never assigns an organization's own course to a different organization", async () => {
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({ assignCourseToOrg });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow({ id: "org_2", slug: "org-two" }));
    vi.mocked(repo.findCourseStatus).mockResolvedValue({
      title: "Acme induction", status: "PUBLISHED", archivedAt: null, ownerOrgId: "org_1",
    });

    await expect(
      service.assignCourse(platformAdmin, "org_2", { courseId: "course_1" }),
    ).rejects.toThrow(/private to it/);
    expect(assignCourseToOrg).not.toHaveBeenCalled();
  });

  it("keeps an organization's own published course assigned to it", async () => {
    const unassignCourseFromOrg = vi.fn().mockResolvedValue({ count: 1 });
    const { service, repo } = makeService({
      findCourseInOrg: vi.fn().mockResolvedValue({ id: "course_1" }),
      unassignCourseFromOrg,
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());
    vi.mocked(repo.findCourseStatus).mockResolvedValue({
      title: "Acme induction", status: "PUBLISHED", archivedAt: null, ownerOrgId: "org_1",
    });

    await expect(service.unassignCourse(platformAdmin, "org_1", "course_1")).rejects.toThrow(BadRequestException);
    expect(unassignCourseFromOrg).not.toHaveBeenCalled();
  });

  it("lets the platform ADMIN unassign a course", async () => {
    const unassignCourseFromOrg = vi.fn().mockResolvedValue({ count: 1 });
    const { service, repo } = makeService({
      findCourseInOrg: vi.fn().mockResolvedValue({ id: "course_1" }),
      unassignCourseFromOrg,
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await service.unassignCourse(platformAdmin, "org_1", "course_1");
    expect(unassignCourseFromOrg).toHaveBeenCalledWith("course_1", "org_1", expect.anything());
  });

  it("unassignCourse never touches visibility — a Private course stays Private after unassignment", async () => {
    // OrganizationsRepository has no course-visibility-mutating method at
    // all (that lives solely in AuthoringRepository/AuthoringService) — the
    // regression this guards against is a future edit routing unassignment
    // through assignCourseToOrg or some other course-mutating call instead
    // of the plain deleteMany the repo does today.
    const unassignCourseFromOrg = vi.fn().mockResolvedValue({ count: 1 });
    const assignCourseToOrg = vi.fn().mockResolvedValue(undefined);
    const { service, repo } = makeService({
      findCourseInOrg: vi.fn().mockResolvedValue({ id: "course_1" }),
      unassignCourseFromOrg,
      assignCourseToOrg,
    });
    vi.mocked(repo.findOrgBySlugOrId).mockResolvedValue(makeOrgRow());

    await service.unassignCourse(platformAdmin, "org_1", "course_1");

    expect(unassignCourseFromOrg).toHaveBeenCalledTimes(1);
    expect(unassignCourseFromOrg).toHaveBeenCalledWith("course_1", "org_1", expect.anything());
    expect(assignCourseToOrg).not.toHaveBeenCalled();
  });
});
