import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { CategoriesService } from "../../categories/categories.service";
import type { MediaService } from "../../media/media.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { StorageDriver } from "../../storage/storage.driver";
import type { PrismaService } from "../../../prisma/prisma.service";
import { AuthoringService } from "../authoring.service";
import { AuthoringRepository } from "../authoring.repository";

const orgAdmin: RequestUser = { id: "oa_1", email: "o@x.com", role: "ORG_ADMIN" };
const instructor: RequestUser = { id: "in_1", email: "i@x.com", role: "INSTRUCTOR" };
const admin: RequestUser = { id: "ad_1", email: "a@x.com", role: "ADMIN" };
const org = { id: "org_1", status: "ACTIVE", accessLocksAt: null, courseLimit: 5, courseMinutesLimit: 60 };

function makeService({
  course = {},
  seconds = 0,
}: { course?: Record<string, unknown>; seconds?: number } = {}) {
  const repo = {
    findCourseByInstructorAndTitle: vi.fn().mockResolvedValue(null),
    findCourseBySlug: vi.fn().mockResolvedValue(null),
    createCourse: vi.fn().mockResolvedValue({ id: "c_1" }),
    updateCourse: vi.fn().mockResolvedValue({}),
    findCourseDetailOrThrow: vi.fn().mockRejectedValue(new Error("detail")),
    findCourseInstructor: vi.fn().mockResolvedValue({
      instructorId: "oa_1", category: "Dev", status: "DRAFT", revisionOfId: null, ownerOrgId: "org_1", ...course,
    }),
    findCoursePriorStatus: vi.fn().mockResolvedValue({ publishedAt: null, instructorId: "oa_1" }),
    setCourseStatusWithInstructorBump: vi.fn().mockResolvedValue(undefined),
    findLessonsForPublishValidation: vi.fn().mockResolvedValue([
      { title: "Intro", section: { title: "S1" }, type: "ARTICLE", articleContent: "Body", cfVideoUid: null, resources: [], quiz: null },
    ]),
    countOrgAssignments: vi.fn().mockResolvedValue(0),
    countDeliveryPartnerAssignments: vi.fn().mockResolvedValue(0),
    courseDeletionImpact: vi.fn().mockResolvedValue({ orders: 0, enrollments: 0, certificates: 0 }),
  } as unknown as AuthoringRepository;
  const prisma = {
    orgMember: { findFirst: vi.fn().mockResolvedValue({ org }) },
    course: {
      findUnique: vi.fn().mockResolvedValue({
        revisionOfId: null,
        title: "Induction",
        ownerOrg: {
          name: "Acme",
          slug: "acme",
          members: [
            { userId: "oa_1", role: "ADMIN" },
            { userId: "st_1", role: "MEMBER" },
            { userId: "oa_2", role: "ADMIN" },
          ],
        },
      }),
    },
    $queryRaw: vi.fn().mockResolvedValue([{ orgId: "org_1", courses: 1, publishedCourses: 0, seconds }]),
  } as unknown as PrismaService;
  // Org-locked course create runs in a transaction on the same client.
  (prisma as unknown as { $transaction: unknown }).$transaction = vi.fn((fn: (tx: unknown) => unknown) => fn(prisma));
  const categories = { ensureForAuthor: vi.fn().mockResolvedValue("Dev"), assertActive: vi.fn() } as unknown as CategoriesService;
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyAdmins: vi.fn().mockResolvedValue(undefined),
  };
  const service = new AuthoringService(
    repo, prisma, {} as StorageDriver, categories, {} as MediaService,
    notifications as unknown as NotificationsService,
  );
  return { service, repo, notifications };
}

describe("organization courses: private and self-published", () => {
  it("creates organization courses as PRIVATE", async () => {
    const { service, repo } = makeService();
    await expect(service.create(orgAdmin, { title: "Induction", category: "Dev" } as never)).rejects.toThrow("detail");
    expect(vi.mocked(repo.createCourse).mock.calls[0][0]).toMatchObject({
      visibility: "PRIVATE",
      ownerOrg: { connect: { id: "org_1" } },
    });
  });

  it("lets the org admin publish a draft directly and assigns it to their org", async () => {
    const { service, repo } = makeService();
    await expect(service.setStatus(orgAdmin, "c_1", { status: "PUBLISHED" })).rejects.toThrow("detail");
    const call = vi.mocked(repo.setCourseStatusWithInstructorBump).mock.calls[0];
    expect(call[1]).toBe("PUBLISHED");
    expect(call[5]).toBe("org_1"); // ownerOrgId → private + assigned to the org
  });

  it("still enforces the org's minutes limit when publishing", async () => {
    const { service, repo } = makeService({ seconds: 61 * 60 });
    await expect(service.setStatus(orgAdmin, "c_1", { status: "PUBLISHED" })).rejects.toThrow(/video minutes/);
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("refuses to publish another organization's course", async () => {
    const { service } = makeService({ course: { ownerOrgId: "org_other" } });
    await expect(service.setStatus(orgAdmin, "c_1", { status: "PUBLISHED" })).rejects.toThrow(ForbiddenException);
  });

  it("keeps the review requirement for instructor courses", async () => {
    const { service } = makeService({ course: { instructorId: "in_1", ownerOrgId: null } });
    await expect(service.setStatus(instructor, "c_1", { status: "PUBLISHED" })).rejects.toThrow(/submit this course for review/);
  });

  it("doesn't give instructors org privileges even on an org-owned course", async () => {
    const { service } = makeService({ course: { instructorId: "in_1", ownerOrgId: "org_1" } });
    await expect(service.setStatus(instructor, "c_1", { status: "PUBLISHED" })).rejects.toThrow(/submit this course for review/);
  });

  it("doesn't count the org's own assignment when unpublishing", async () => {
    // Published courses change status via the platform admin (an org admin
    // edits a live course through a revision, like instructors).
    const { service, repo } = makeService({ course: { status: "PUBLISHED" } });
    await expect(service.setStatus(admin, "c_1", { status: "DRAFT" })).rejects.toThrow("detail");
    expect(repo.countOrgAssignments).toHaveBeenCalledWith("c_1", "org_1");
    expect(vi.mocked(repo.setCourseStatusWithInstructorBump).mock.calls[0][5]).toBe("org_1");
  });

  it("never lets an organization course become public", async () => {
    const { service } = makeService({ course: { status: "PUBLISHED", visibility: "PRIVATE" } });
    await expect(service.update(admin, "c_1", { visibility: "PUBLIC" } as never)).rejects.toThrow(BadRequestException);
  });
});

describe("organization course publish notifications", () => {
  it("tells platform admins and the org's members when an org course goes live", async () => {
    const { service, notifications } = makeService();
    await expect(service.setStatus(orgAdmin, "c_1", { status: "PUBLISHED" })).rejects.toThrow("detail");
    await vi.waitFor(() => expect(notifications.notify).toHaveBeenCalledTimes(2));
    expect(notifications.notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({
      event: "ORG_COURSE_PUBLISHED",
      body: 'Acme published "Induction" to its learners.',
    }));
    // The publisher isn't told about their own publish.
    expect(notifications.notify).not.toHaveBeenCalledWith(expect.objectContaining({ userId: "oa_1" }));
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "st_1", event: "ORG_COURSE_PUBLISHED", href: "/dashboard/team",
    }));
    expect(notifications.notify).toHaveBeenCalledWith(expect.objectContaining({
      userId: "oa_2", href: "/org/acme/courses",
    }));
  });

  it("stays quiet for instructor courses", async () => {
    const { service, notifications } = makeService({
      course: { instructorId: "ad_1", ownerOrgId: null, status: "REVIEW" },
    });
    await expect(service.setStatus(admin, "c_1", { status: "PUBLISHED" })).rejects.toThrow("detail");
    await new Promise((r) => setTimeout(r, 0));
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it("doesn't announce an org course that was already live", async () => {
    const { service, notifications } = makeService({ course: { status: "PUBLISHED" } });
    await expect(service.setStatus(admin, "c_1", { status: "DRAFT" })).rejects.toThrow("detail");
    await new Promise((r) => setTimeout(r, 0));
    expect(notifications.notifyAdmins).not.toHaveBeenCalled();
  });
});

describe("AuthoringRepository.setCourseStatusWithInstructorBump for org courses", () => {
  function makeRepo() {
    const tx = {
      course: { update: vi.fn().mockResolvedValue({}) },
      instructorProfile: { updateMany: vi.fn().mockResolvedValue({}) },
      courseOrgAssignment: { upsert: vi.fn().mockResolvedValue({}), deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) } as unknown as PrismaService;
    return { repo: new AuthoringRepository(prisma), tx };
  }

  it("publishing keeps it private and assigns it to the owning org", async () => {
    const { repo, tx } = makeRepo();
    await repo.setCourseStatusWithInstructorBump("c_1", "PUBLISHED", new Date(), true, "oa_1", "org_1");
    expect(tx.course.update.mock.calls[0][0].data).toMatchObject({ status: "PUBLISHED", visibility: "PRIVATE" });
    expect(tx.courseOrgAssignment.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: { courseId: "c_1", orgId: "org_1" },
    }));
  });

  it("unpublishing removes it from the owning org", async () => {
    const { repo, tx } = makeRepo();
    await repo.setCourseStatusWithInstructorBump("c_1", "DRAFT", undefined, false, "oa_1", "org_1");
    expect(tx.courseOrgAssignment.deleteMany).toHaveBeenCalledWith({ where: { courseId: "c_1", orgId: "org_1" } });
  });

  it("leaves instructor courses' visibility and assignments alone", async () => {
    const { repo, tx } = makeRepo();
    await repo.setCourseStatusWithInstructorBump("c_1", "PUBLISHED", new Date(), true, "in_1");
    expect(tx.course.update.mock.calls[0][0].data).not.toHaveProperty("visibility");
    expect(tx.courseOrgAssignment.upsert).not.toHaveBeenCalled();
    expect(tx.courseOrgAssignment.deleteMany).not.toHaveBeenCalled();
  });
});
