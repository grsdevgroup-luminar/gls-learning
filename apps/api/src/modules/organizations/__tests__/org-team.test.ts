import { describe, expect, it, vi } from "vitest";
import { ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import { AuthoringService } from "../../authoring/authoring.service";
import { OrgBillingService } from "../../billing/org-billing.service";
import { canAuthorCourse, findAuthoringOrg } from "../org-team";

type Member = { orgId: string; userId: string; role: "ADMIN" | "STAFF" | "MEMBER"; removedAt: Date | null };
const members: Member[] = [
  { orgId: "org_1", userId: "owner", role: "ADMIN", removedAt: null },
  { orgId: "org_1", userId: "manager", role: "STAFF", removedAt: null },
  { orgId: "org_1", userId: "learner", role: "MEMBER", removedAt: null },
  { orgId: "org_1", userId: "gone", role: "STAFF", removedAt: new Date() },
  { orgId: "org_2", userId: "other", role: "ADMIN", removedAt: null },
  // Owns org_2's neighbour and helps in org_1.
  { orgId: "org_1", userId: "both", role: "STAFF", removedAt: null },
  { orgId: "org_3", userId: "both", role: "ADMIN", removedAt: null },
];

/** Applies the real `where`, so a loosened filter fails these tests. */
const orgMember = {
  findFirst: vi.fn(async ({ where }: { where: any }) => {
    const wanted: string[] | undefined = where.orgId ? [where.orgId] : where.org?.OR?.map((o: any) => o.id ?? o.slug);
    const found = members
      .filter((m) => m.userId === where.userId && where.role.in.includes(m.role))
      .filter((m) => where.removedAt !== null || !m.removedAt)
      .filter((m) => !wanted || wanted.includes(m.orgId))
      .sort((a, b) => a.role.localeCompare(b.role))[0];
    return found
      ? { id: "m", role: found.role, org: { id: found.orgId, status: "ACTIVE", accessLocksAt: null, courseLimit: 5, courseMinutesLimit: 60 } }
      : null;
  }),
};
const db = { orgMember } as never;
const as = (id: string, role: RequestUser["role"] = "ORG_ADMIN"): RequestUser => ({ id, email: `${id}@x.io`, role });
const course = { instructorId: "owner", ownerOrgId: "org_1" };

describe("who may author an organization's course", () => {
  it("lets the owner and team users in, whoever created it", async () => {
    expect(await canAuthorCourse(db, as("owner"), course)).toBe(true);
    expect(await canAuthorCourse(db, as("manager"), course)).toBe(true);
    expect(await canAuthorCourse(db, as("owner"), { ...course, instructorId: "manager" })).toBe(true);
  });

  it("covers a revision copy, which only knows its original's organization", async () => {
    const revision = { instructorId: "owner", ownerOrgId: null, revisionOf: { ownerOrgId: "org_1" } };
    expect(await canAuthorCourse(db, as("manager"), revision)).toBe(true);
    expect(await canAuthorCourse(db, as("other"), revision)).toBe(false);
  });

  it("keeps out learners, other organizations and removed team users", async () => {
    expect(await canAuthorCourse(db, as("learner", "STUDENT"), course)).toBe(false);
    expect(await canAuthorCourse(db, as("other"), course)).toBe(false);
    // Even for a course they created before being removed.
    expect(await canAuthorCourse(db, as("gone"), { ...course, instructorId: "gone" })).toBe(false);
  });

  it("leaves instructor courses to their instructor", async () => {
    const own = { instructorId: "teacher", ownerOrgId: null };
    expect(await canAuthorCourse(db, as("teacher", "INSTRUCTOR"), own)).toBe(true);
    expect(await canAuthorCourse(db, as("manager"), own)).toBe(false);
  });

  it("uses the named organization for someone on several teams, else the one they own", async () => {
    expect((await findAuthoringOrg(db, "both", "org_1"))?.id).toBe("org_1");
    expect((await findAuthoringOrg(db, "both"))?.id).toBe("org_3");
    expect(await findAuthoringOrg(db, "both", "org_2")).toBeNull();
  });
});

describe("what team users can and can't do with courses", () => {
  function authoring(ownerOrgId = "org_1") {
    const repo = {
      findCourseInstructor: vi.fn().mockResolvedValue({ instructorId: "owner", title: "Safety", status: "DRAFT", revisionOfId: null, ownerOrgId }),
      countSections: vi.fn().mockResolvedValue(0),
      createSection: vi.fn(),
      findCourseDetailOrThrow: vi.fn().mockRejectedValue(new Error("detail")),
      findPendingDeletionRequest: vi.fn().mockRejectedValue(new Error("past the role check")),
      createDeletionRequest: vi.fn(),
      findManyCoursesByOrg: vi.fn().mockResolvedValue([]),
    };
    const service = new AuthoringService(repo as never, db, {} as never, {} as never, {} as never, {} as never);
    return { service, repo };
  }

  it("a team user edits a course the owner created", async () => {
    const { service, repo } = authoring();
    await expect(service.addSection(as("manager"), "c_1", { title: "One" } as never)).rejects.toThrow("detail");
    expect(repo.createSection).toHaveBeenCalled();
  });

  it("but not another organization's", async () => {
    const { service, repo } = authoring("org_2");
    await expect(service.addSection(as("manager"), "c_1", { title: "One" } as never)).rejects.toThrow(ForbiddenException);
    expect(repo.createSection).not.toHaveBeenCalled();
  });

  it("only the owner can ask for a course to be deleted", async () => {
    const { service, repo } = authoring();
    await expect(service.requestDeletion(as("manager"), "c_1", "old")).rejects.toThrow(/owner can delete/);
    expect(repo.createDeletionRequest).not.toHaveBeenCalled();
    await expect(service.requestDeletion(as("owner"), "c_1", "old")).rejects.toThrow("past the role check");
  });

  it("lists the organization's courses only to its team", async () => {
    const { service, repo } = authoring();
    await expect(service.myCourses(as("manager"), "org_1")).resolves.toEqual([]);
    expect(repo.findManyCoursesByOrg).toHaveBeenCalledWith("org_1", "manager");
    await expect(service.myCourses(as("manager"), "org_2")).rejects.toThrow(ForbiddenException);
  });
});

it("billing is open to the owner and team users only", async () => {
  const prisma = { orgMember, organization: { findFirst: vi.fn().mockResolvedValue({ id: "org_1", plan: {} }), updateMany: vi.fn().mockResolvedValue({ count: 0 }) } };
  const service = Object.assign(Object.create(OrgBillingService.prototype), { prisma }) as OrgBillingService;
  // Past the access check, then "no open request".
  await expect(service.cancelCustomPlanRequest(as("manager"), "org_1")).rejects.toThrow(/no open custom plan request/);
  for (const id of ["learner", "gone", "other"])
    await expect(service.cancelCustomPlanRequest(as(id), "org_1")).rejects.toThrow(/owner and team users/);
});
