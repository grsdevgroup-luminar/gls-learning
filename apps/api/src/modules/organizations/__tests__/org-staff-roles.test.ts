import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import { OrganizationsService } from "../organizations.service";
import type { OrganizationsRepository, OrgRow } from "../organizations.repository";

const staffUser: RequestUser = { id: "staff_1", email: "mgr@techcorp.io", role: "ORG_ADMIN" };
const owner: RequestUser = { id: "owner_1", email: "owner@techcorp.io", role: "ORG_ADMIN" };
const org = {
  id: "org_1", slug: "techcorp", name: "TechCorp", status: "ACTIVE", accessLocksAt: null,
  seatCount: 1, usedSeats: 1, staffLimit: 5, createdAt: new Date(), members: [], _count: { courseAssignments: 0 },
  planId: "plan_free", plan: { name: "Free" }, planPeriodEnd: null,
} as unknown as OrgRow;

function makeService(repo: Partial<OrganizationsRepository>) {
  const fullRepo = {
    findOrgBySlugOrId: vi.fn().mockResolvedValue(org),
    findOrgByIdOrThrow: vi.fn().mockResolvedValue(org),
    findOrgAdminUserIds: vi.fn().mockResolvedValue([]),
    findActiveMemberByEmail: vi.fn().mockResolvedValue(null),
    findPendingInvitation: vi.fn().mockResolvedValue(null),
    findUserByEmail: vi.fn().mockResolvedValue(null),
    createInvitation: vi.fn(async (data: object) => ({ id: "inv_1", ...data })),
    incrementTotalInvitesSent: vi.fn(),
    upsertOrgMember: vi.fn(),
    incrementUsedSeats: vi.fn(),
    markInvitationClaimed: vi.fn().mockResolvedValue(true),
    takeSeat: vi.fn().mockResolvedValue(true),
    countPendingInvites: vi.fn().mockResolvedValue(0),
    updateUserRole: vi.fn(),
    ...repo,
  } as unknown as OrganizationsRepository;
  const service = new OrganizationsService(
    {
      $transaction: vi.fn(async (fn: (tx: object) => unknown) => fn({
        $queryRaw: vi.fn().mockResolvedValue([{ id: "org_1" }]),
        orgMember: { count: vi.fn().mockResolvedValue(0) },
      })),
      $queryRaw: vi.fn().mockResolvedValue([]),
    } as never,
    fullRepo,
    { sendOrgInvite: vi.fn().mockResolvedValue(undefined) } as never,
    { notify: vi.fn().mockResolvedValue(undefined), notifyEmailAfterCommit: vi.fn() } as never,
    {} as never,
    { record: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, repo: fullRepo };
}

// A STAFF user: the membership lookup only matches when staff are allowed.
const staffMembership = vi.fn(async (_o: string, _u: string, allowStaff?: boolean) =>
  allowStaff ? { id: "m_staff", role: "STAFF" } : null);
const ownerMembership = vi.fn().mockResolvedValue({ id: "m_owner", role: "ADMIN" });

describe("org STAFF roles", () => {
  it("staff can open the portal but can't invite, remove, revoke or edit the organization", async () => {
    const { service } = makeService({ findAdminMembership: staffMembership as never });
    await expect(service.get(staffUser, "org_1")).resolves.toMatchObject({ id: "org_1" });
    await expect(service.invite(staffUser, "org_1", { email: "a@b.io", role: "MEMBER" })).rejects.toThrow(ForbiddenException);
    await expect(service.removeMember(staffUser, "org_1", "m_1", "x")).rejects.toThrow(ForbiddenException);
    await expect(service.revokeInvitation(staffUser, "org_1", "inv_1")).rejects.toThrow(ForbiddenException);
    await expect(service.update(staffUser, "org_1", { name: "New name" })).rejects.toThrow(ForbiddenException);
  });

  it("shows billing details to STAFF as well as the owner", async () => {
    const row = { ...org, planPeriodEnd: new Date(), customPlanRequestedAt: new Date(), customPlanRequestNote: "secret" };
    const findOrgBySlugOrId = vi.fn().mockResolvedValue(row);
    const asStaff = makeService({ findOrgBySlugOrId, findAdminMembership: vi.fn().mockResolvedValue({ role: "STAFF" }) });
    await expect(asStaff.service.get(staffUser, "org_1")).resolves.toMatchObject({ planPeriodEnd: row.planPeriodEnd.toISOString(), customPlanRequestNote: "secret" });
    const asOwner = makeService({ findOrgBySlugOrId, findAdminMembership: vi.fn().mockResolvedValue({ role: "ADMIN" }) });
    await expect(asOwner.service.get(owner, "org_1")).resolves.toMatchObject({ customPlanRequestNote: "secret" });
  });

  it("shows a member's current name, or the one from joining once their account is gone", async () => {
    const member = { orgId: "org_1", email: "x@techcorp.io", role: "MEMBER", title: null, joinedAt: new Date() };
    const { service } = makeService({
      findAdminMembership: ownerMembership,
      findOrgBySlugOrId: vi.fn().mockResolvedValue({
        ...org,
        members: [
          { ...member, id: "m_1", userId: "u_1", name: "Old Name", user: { name: "New Name" } },
          { ...member, id: "m_2", userId: null, name: "Kept Name", user: null },
        ],
      }),
    });
    expect((await service.get(owner, "org_1")).members.map((m) => m.name)).toEqual(["New Name", "Kept Name"]);
  });

  it("sends the custom plan estimate to platform admins only", async () => {
    const row = { ...org, customPlanRequestedAt: new Date(), customPlanRequestDetails: { seatLimit: 50, monthlyPriceCents: 9900 } };
    const { service } = makeService({
      findOrgBySlugOrId: vi.fn().mockResolvedValue(row),
      findOrgByIdOrThrow: vi.fn().mockResolvedValue(row),
      findAdminMembership: ownerMembership,
      updateOrganization: vi.fn(),
      findMember: vi.fn().mockResolvedValue({ id: "m_1", role: "MEMBER", userId: null }),
      softRemoveMember: vi.fn(),
      decrementUsedSeats: vi.fn(),
    } as never);
    for (const seen of [
      await service.get(owner, "org_1"),
      await service.update(owner, "org_1", { name: "New name" }),
      await service.removeMember(owner, "org_1", "m_1", "left"),
    ]) expect(JSON.stringify(seen)).not.toContain("9900");
    const admin: RequestUser = { id: "admin_1", email: "a@grs.io", role: "ADMIN" };
    await expect(service.get(admin, "org_1")).resolves.toMatchObject({ customPlanRequestDetails: { monthlyPriceCents: 9900 } });
  });

  it("gives a learner only their org's basics, from the list and when joining", async () => {
    const row = {
      ...org, adminEmail: "boss@techcorp.io", customPlanRequestNote: "secret",
      members: [{ id: "m", orgId: "org_1", userId: "x", name: "X", email: "x@techcorp.io", role: "MEMBER", title: null, joinedAt: new Date() }],
    };
    const { service } = makeService({
      findUserMemberships: vi.fn().mockResolvedValue([{ orgId: "org_1" }]),
      findOrganizationsByIds: vi.fn().mockResolvedValue([row]),
      findOrgBySlugOrId: vi.fn().mockResolvedValue(row),
      findInvitationByTokenPlain: vi.fn().mockResolvedValue({
        orgId: "org_1", email: "l@techcorp.io", role: "MEMBER", title: null,
        claimedAt: null, declinedAt: null, expiresAt: new Date(Date.now() + 60_000),
      }),
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "u", email: "l@techcorp.io", name: "L", role: "STUDENT" }),
      takeSeat: vi.fn().mockResolvedValue(true),
    });
    const learner = { id: "u", email: "l@techcorp.io", role: "STUDENT" as const };
    const basics = ["accessLocked", "assignedCourseCount", "id", "name", "slug"];
    expect(Object.keys((await service.myOrganizations(learner))[0]).sort()).toEqual(basics);
    expect(Object.keys(await service.claimInvitation(learner, "tok")).sort()).toEqual(basics);
  });

  it("owner invites STAFF without a free seat, up to the limit", async () => {
    const { service, repo } = makeService({
      findAdminMembership: ownerMembership,
      countStaff: vi.fn().mockResolvedValue(4),
    });
    await service.invite(owner, "org_1", { email: "mgr@techcorp.io", role: "STAFF", title: "Manager" });
    expect(repo.createInvitation).toHaveBeenCalledWith(
      expect.objectContaining({ role: "STAFF", title: "Manager" }), expect.anything(),
    );

    vi.mocked(repo.countStaff).mockResolvedValue(5);
    await expect(
      service.invite(owner, "org_1", { email: "x@techcorp.io", role: "STAFF", title: "Admin" }),
    ).rejects.toThrow(BadRequestException);
  });

  it("claiming a STAFF invite makes an ORG_ADMIN without using a seat", async () => {
    const invite = {
      orgId: "org_1", email: "mgr@techcorp.io", role: "STAFF", title: "Manager",
      claimedAt: null, declinedAt: null, expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, repo } = makeService({
      findInvitationByTokenPlain: vi.fn().mockResolvedValue(invite),
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "staff_1", email: "mgr@techcorp.io", name: "Mo", role: "STUDENT" }),
    });
    await service.claimInvitation(staffUser, "tok");
    expect(repo.upsertOrgMember).toHaveBeenCalledWith("org_1", "staff_1", "mgr@techcorp.io", "Mo", "STAFF", expect.anything(), "Manager");
    expect(repo.takeSeat).not.toHaveBeenCalled();
    expect(repo.updateUserRole).toHaveBeenCalledWith("staff_1", "ORG_ADMIN", expect.anything());
  });

  it("a STAFF invite can't overwrite a partner/platform account", async () => {
    const { service } = makeService({
      findInvitationByTokenPlain: vi.fn().mockResolvedValue({
        orgId: "org_1", email: "p@x.io", role: "STAFF", title: "Admin",
        claimedAt: null, declinedAt: null, expiresAt: new Date(Date.now() + 60_000),
      }),
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "u", email: "p@x.io", name: "P", role: "DELIVERY_PARTNER" }),
    });
    await expect(service.claimInvitation(staffUser, "tok")).rejects.toThrow(ForbiddenException);
  });

  it("counts pending member invites against the plan's seats", async () => {
    const { service, repo } = makeService({
      findAdminMembership: ownerMembership,
      findOrgBySlugOrId: vi.fn().mockResolvedValue({ ...org, seatCount: 15, usedSeats: 10 }),
      countPendingInvites: vi.fn().mockResolvedValue(5),
    });
    await expect(service.invite(owner, "org_1", { email: "a@b.io", role: "MEMBER" })).rejects.toThrow(BadRequestException);
    expect(repo.createInvitation).not.toHaveBeenCalled();
  });

  it("refuses a member claim when the atomic seat take finds the org full", async () => {
    const invite = {
      orgId: "org_1", email: "l@techcorp.io", role: "MEMBER", title: null,
      claimedAt: null, declinedAt: null, expiresAt: new Date(Date.now() + 60_000),
    };
    const { service } = makeService({
      findInvitationByTokenPlain: vi.fn().mockResolvedValue(invite),
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "u", email: "l@techcorp.io", name: "L", role: "STUDENT" }),
      takeSeat: vi.fn().mockResolvedValue(false),
    });
    await expect(service.claimInvitation({ id: "u", email: "l@techcorp.io", role: "STUDENT" }, "tok")).rejects.toThrow("Organization is full");
  });

  it("re-checks the plan's team-user limit when an invite is claimed", async () => {
    const invite = {
      orgId: "org_1", email: "mgr@techcorp.io", role: "STAFF", title: "Manager",
      claimedAt: null, declinedAt: null, expiresAt: new Date(Date.now() + 60_000),
    };
    const { service, repo } = makeService({
      findInvitationByTokenPlain: vi.fn().mockResolvedValue(invite),
      findOrgByIdOrThrow: vi.fn().mockResolvedValue({ ...org, staffLimit: 0 }),
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "staff_1", email: "mgr@techcorp.io", name: "Mo", role: "STUDENT" }),
    });
    await expect(service.claimInvitation(staffUser, "tok")).rejects.toThrow(BadRequestException);
    expect(repo.updateUserRole).not.toHaveBeenCalled();
  });

  it("a suspended organization (grace period) can't invite or take new members", async () => {
    const suspended = { ...org, status: "SUSPENDED", accessLocksAt: new Date(Date.now() + 86_400_000), seatCount: 10, usedSeats: 0 };
    const createInvitation = vi.fn();
    const { service } = makeService({
      findOrgBySlugOrId: vi.fn().mockResolvedValue(suspended),
      findOrgByIdOrThrow: vi.fn().mockResolvedValue(suspended),
      findAdminMembership: ownerMembership as never,
      createInvitation: createInvitation as never,
      findInvitationByTokenPlain: vi.fn().mockResolvedValue({ orgId: "org_1", email: "l@techcorp.io", role: "MEMBER", expiresAt: new Date(Date.now() + 86_400_000) }) as never,
      findUserByIdOrThrow: vi.fn().mockResolvedValue({ id: "u", email: "l@techcorp.io", role: "STUDENT" }) as never,
    });
    await expect(service.invite(owner, "org_1", { email: "a@b.io", role: "MEMBER" })).rejects.toThrow(/suspended/);
    expect(createInvitation).not.toHaveBeenCalled();
    await expect(service.claimInvitation({ id: "u", email: "l@techcorp.io", role: "STUDENT" }, "tok")).rejects.toThrow(/suspended/);
  });
});

