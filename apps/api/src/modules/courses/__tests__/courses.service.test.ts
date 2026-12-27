import { beforeEach, describe, expect, it, vi } from "vitest";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { CoursesService } from "../courses.service";
import type { CoursesRepository } from "../courses.repository";
import type { EnrollmentService } from "../../enrollment/enrollment.service";
import type { CategoriesService } from "../../categories/categories.service";
import type { StorageDriver } from "../../storage/storage.driver";
import type { RequestUser } from "../../../common/decorators/decorators";

const admin: RequestUser = { id: "admin_1", email: "a@x.com", role: "ADMIN", mustChangePassword: false };
const member: RequestUser = { id: "member_1", email: "m@x.com", role: "STUDENT", mustChangePassword: false };
const stranger: RequestUser = { id: "stranger_1", email: "s@x.com", role: "STUDENT", mustChangePassword: false };
const owner: RequestUser = { id: "instr_1", email: "i@x.com", role: "INSTRUCTOR", mustChangePassword: false };
const orgAdmin: RequestUser = { id: "org_admin_1", email: "org@x.com", role: "ORG_ADMIN", mustChangePassword: false };

function makeCourseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "course_1",
    slug: "intro-to-x",
    title: "Intro to X",
    subtitle: null,
    category: "Dev",
    level: "BEGINNER",
    thumbnail: null,
    status: "PUBLISHED",
    visibility: "PUBLIC",
    orgAssignments: [] as { orgId: string }[],
    courseResources: [],
    bestseller: false,
    language: "en",
    basePriceCents: 0,
    originalPriceCents: null,
    ratingAvg: 0,
    reviewCount: 0,
    studentCount: 0,
    description: "",
    whatYouLearn: [],
    requirements: [],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    instructor: { id: "instr_1", name: "Ada", avatar: null, instructorProfile: null },
    sections: [],
    ...overrides,
  };
}

function makeService(repoOverrides: Partial<CoursesRepository> = {}) {
  const repo = {
    findBySlug: vi.fn().mockResolvedValue(null),
    ...repoOverrides,
  } as unknown as CoursesRepository;
  const enrollment = {
    isOrgMemberOfAny: vi.fn().mockResolvedValue(false),
    isPartnerMemberOfCourse: vi.fn().mockResolvedValue(false),
    hasActiveEnrollment: vi.fn().mockResolvedValue(false),
    assertOrgAdminCourseNotSuspended: vi.fn().mockResolvedValue(undefined),
    assertPartnerCoursePreviewAccess: vi.fn().mockResolvedValue(undefined),
    completedLessonIds: vi.fn().mockResolvedValue([]),
    progressionLessonIds: vi.fn().mockResolvedValue([]),
  } as unknown as EnrollmentService;
  const categoriesRepo = {} as CategoriesService;
  const storage = { getUrl: vi.fn().mockResolvedValue("https://files.example/notes.pdf") } as unknown as StorageDriver;

  const service = new CoursesService(repo, enrollment, categoriesRepo, storage);
  return { service, repo, enrollment };
}

describe("CoursesService.bySlug — visibility & status gating", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns a PUBLIC/PUBLISHED course to an anonymous caller", async () => {
    const { service } = makeService({ findBySlug: vi.fn().mockResolvedValue(makeCourseRow()) });
    await expect(service.bySlug("intro-to-x")).resolves.toMatchObject({ id: "course_1" });
  });

  it("hides an archived course from new visitors but keeps it available to an enrolled learner", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ archivedAt: new Date() })),
    });
    await expect(service.bySlug("intro-to-x")).rejects.toThrow(NotFoundException);
    vi.mocked(enrollment.hasActiveEnrollment).mockResolvedValue(true);
    await expect(service.bySlug("intro-to-x", member)).resolves.toMatchObject({ id: "course_1" });
  });

  it("returns optional page copy and safe empty defaults for older courses", async () => {
    const pageContent = {
      audience: ["Team leads"], outcomes: ["Run an audit"], competencyUnits: [],
      assessment: "One quiz", certificate: "", faqs: [{ question: "Who is it for?", answer: "Team leads." }],
    };
    const { service } = makeService({ findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ pageContent })) });
    await expect(service.bySlug("intro-to-x")).resolves.toMatchObject({ pageContent });

    const older = makeService({ findBySlug: vi.fn().mockResolvedValue(makeCourseRow()) });
    await expect(older.service.bySlug("intro-to-x")).resolves.toMatchObject({
      pageContent: { audience: [], outcomes: [], competencyUnits: [], assessment: "", certificate: "", faqs: [] },
    });
  });

  it("checks suspended-organization access for an org admin opening an assigned public course", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(
        makeCourseRow({ orgAssignments: [{ orgId: "org_1" }] }),
      ),
    });
    vi.mocked(enrollment.assertOrgAdminCourseNotSuspended).mockRejectedValue(
      new ForbiddenException("Organization suspended"),
    );

    await expect(service.bySlug("intro-to-x", orgAdmin)).rejects.toThrow(
      "Organization suspended",
    );
    expect(enrollment.assertOrgAdminCourseNotSuspended).toHaveBeenCalledWith(
      orgAdmin.id,
      "course_1",
    );
  });

  it("checks suspended-organization access on the learner-content endpoint too", async () => {
    const { service, enrollment } = makeService();
    vi.mocked(enrollment.assertOrgAdminCourseNotSuspended).mockRejectedValue(
      new ForbiddenException("Organization suspended"),
    );

    await expect(service.learning(orgAdmin, "course_1")).rejects.toThrow(
      "Organization suspended",
    );
    expect(enrollment.completedLessonIds).not.toHaveBeenCalled();
  });

  it("does not expose preview lesson resource links to an anonymous caller", async () => {
    const lesson = {
      id: "lesson_1",
      title: "Sample lesson",
      durationSec: 60,
      type: "VIDEO",
      preview: true,
      order: 0,
      quiz: null,
      cfVideoUid: null,
      resources: [{ name: "sample.pdf", url: "https://files.example/sample.pdf" }],
    };
    const { service } = makeService({
      findBySlug: vi.fn().mockResolvedValue(
        makeCourseRow({
          sections: [{ id: "section_1", title: "Intro", order: 0, lessons: [lesson] }],
        }),
      ),
    });

    const course = await service.bySlug("intro-to-x");
    expect(course.sections[0]?.lessons[0]?.resources).toEqual([]);
    expect(course.sections[0]?.lessons[0]?.pptx).toBeNull();
  });
  it("404s a DRAFT course for an anonymous caller", async () => {
    const { service } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ status: "DRAFT" })),
    });
    await expect(service.bySlug("intro-to-x")).rejects.toThrow(NotFoundException);
  });

  it("lets a platform ADMIN preview a DRAFT course", async () => {
    const { service } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ status: "DRAFT" })),
    });
    await expect(service.bySlug("intro-to-x", admin)).resolves.toMatchObject({ id: "course_1" });
  });

  it("404s a PRIVATE org course for an anonymous caller", async () => {
    const { service } = makeService({
      findBySlug: vi
        .fn()
        .mockResolvedValue(makeCourseRow({ visibility: "PRIVATE", orgAssignments: [{ orgId: "org_1" }] })),
    });
    await expect(service.bySlug("intro-to-x")).rejects.toThrow(NotFoundException);
  });

  it("404s a PRIVATE org course for an authenticated non-member", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi
        .fn()
        .mockResolvedValue(makeCourseRow({ visibility: "PRIVATE", orgAssignments: [{ orgId: "org_1" }] })),
    });
    vi.mocked(enrollment.isOrgMemberOfAny).mockResolvedValue(false);
    await expect(service.bySlug("intro-to-x", stranger)).rejects.toThrow(NotFoundException);
  });

  it("marks a PUBLIC assigned course as organization-enrollable for a member", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(
        makeCourseRow({
          basePriceCents: 2200,
          orgAssignments: [{ orgId: "org_1" }],
        }),
      ),
    });
    vi.mocked(enrollment.isOrgMemberOfAny).mockResolvedValue(true);

    await expect(service.bySlug("intro-to-x", member)).resolves.toMatchObject({
      canEnrollForOrganization: true,
    });
  });

  it("hides course downloads until enrollment, including for assigned organization members", async () => {
    const resource = { id: "resource_1", name: "notes.pdf", storageKey: "courses/notes.pdf", mimeType: "application/pdf", sizeLabel: "1 KB", order: 0 };
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({
        orgAssignments: [{ orgId: "org_1" }],
        courseResources: [resource],
      })),
    });
    vi.mocked(enrollment.isOrgMemberOfAny).mockResolvedValue(true);

    const beforeEnrollment = await service.bySlug("intro-to-x", member);
    expect(beforeEnrollment.courseResources).toBeUndefined();

    vi.mocked(enrollment.hasActiveEnrollment).mockResolvedValue(true);
    const afterEnrollment = await service.bySlug("intro-to-x", member);
    expect(afterEnrollment.courseResources).toMatchObject([{ id: "resource_1", url: "https://files.example/notes.pdf" }]);
  });

  it("returns a PRIVATE course assigned to multiple orgs to a member of any one of them", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(
        makeCourseRow({
          visibility: "PRIVATE",
          orgAssignments: [{ orgId: "org_1" }, { orgId: "org_2" }],
        }),
      ),
    });
    vi.mocked(enrollment.isOrgMemberOfAny).mockResolvedValue(true);
    await expect(service.bySlug("intro-to-x", member)).resolves.toMatchObject({ id: "course_1" });
    expect(enrollment.isOrgMemberOfAny).toHaveBeenCalledWith(["org_1", "org_2"], member.id);
  });
  it("lets the owning instructor view their PRIVATE course", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ visibility: "PRIVATE" })),
    });

    await expect(service.bySlug("intro-to-x", owner)).resolves.toMatchObject({ id: "course_1" });
    expect(enrollment.hasActiveEnrollment).not.toHaveBeenCalled();
  });
  it("lets an already-enrolled learner resolve a PRIVATE course", async () => {
    const { service, enrollment } = makeService({
      findBySlug: vi.fn().mockResolvedValue(makeCourseRow({ visibility: "PRIVATE" })),
    });
    vi.mocked(enrollment.hasActiveEnrollment).mockResolvedValue(true);

    await expect(service.bySlug("intro-to-x", member)).resolves.toMatchObject({ id: "course_1" });
    expect(enrollment.hasActiveEnrollment).toHaveBeenCalledWith(member.id, "course_1");
  });
});

describe("CoursesService.list — admin storefront visibility", () => {
  it("includes all published visibility levels for admins, including compact search results", async () => {
    const listAndCount = vi.fn().mockResolvedValue([[], 0]);
    const findIdsByCompactSearch = vi.fn().mockResolvedValue([{ id: "private_course" }]);
    const { service, repo } = makeService({ listAndCount, findIdsByCompactSearch });

    await service.list({ q: "privatecourse", sort: "popular", page: 1, pageSize: 12 }, admin);

    const where = vi.mocked(repo.listAndCount).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(where.status).toBe("PUBLISHED");
    expect(where.visibility).toBeUndefined();
    expect(where.AND).toBeUndefined();
    expect(findIdsByCompactSearch).toHaveBeenCalledWith("privatecourse", admin.id, true);
  });
});
describe("CoursesService.list — member private-course visibility", () => {
  it("limits the partner public catalogue to public published courses", async () => {
    const listAndCount = vi.fn().mockResolvedValue([[], 0]);
    const { service, repo } = makeService({ listAndCount });
    const partner: RequestUser = { id: "partner_1", email: "partner@example.test", role: "DELIVERY_PARTNER", mustChangePassword: false };

    await service.list({ visibility: "PUBLIC", sort: "popular", page: 1, pageSize: 12 }, partner);

    const where = vi.mocked(repo.listAndCount).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(where).toMatchObject({ status: "PUBLISHED", archivedAt: null, visibility: "PUBLIC" });
  });

  it("includes only private courses assigned to the current active org or partner membership", async () => {
    const listAndCount = vi.fn().mockResolvedValue([[], 0]);
    const { service, repo } = makeService({ listAndCount });

    await service.list({ sort: "popular", page: 1, pageSize: 12 }, member);

    const where = vi.mocked(repo.listAndCount).mock.calls[0]?.[0] as {
      AND?: Array<{ OR?: unknown[] }>;
    };
    expect(where.AND).toEqual([
      {
        OR: [
          { visibility: "PUBLIC" },
          {
            visibility: "PRIVATE",
            OR: [
              {
                orgAssignments: {
                  some: {
                    org: {
                      members: { some: { userId: member.id, removedAt: null } },
                      OR: [
                        { status: { not: "SUSPENDED" } },
                        { accessLocksAt: null },
                        { accessLocksAt: { gt: expect.any(Date) } },
                      ],
                    },
                  },
                },
              },
              {
                deliveryPartnerAssignments: {
                  some: {
                    partner: { status: "APPROVED" },
                    members: { some: { userId: member.id, removedAt: null } },
                  },
                },
              },
            ],
          },
        ],
      },
    ]);
  });
});
describe("CoursesService.list — compact search", () => {
  it("keeps normalized matches for multi-word compact queries", async () => {
    const listAndCount = vi.fn().mockResolvedValue([[], 0]);
    const findIdsByCompactSearch = vi.fn().mockResolvedValue([{ id: "course_1" }]);
    const { service, repo } = makeService({ listAndCount, findIdsByCompactSearch });

    await service.list({ q: "learncloudcomputing", sort: "popular", page: 1, pageSize: 12 });

    const where = vi.mocked(repo.listAndCount).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(where.OR).toEqual([
      { title: { contains: "learncloudcomputing", mode: "insensitive" } },
      { category: { contains: "learncloudcomputing", mode: "insensitive" } },
      { isoStandard: { contains: "learncloudcomputing", mode: "insensitive" } },
      { id: { in: ["course_1"] } },
    ]);
    expect(findIdsByCompactSearch).toHaveBeenCalledOnce();
  });
});


describe("delivery partner full course preview", () => {
  const partner: RequestUser = { id: "partner_1", email: "partner@example.test", role: "DELIVERY_PARTNER", mustChangePassword: false };

  it("returns private course sections and article content after checking the assignment", async () => {
    const row = makeCourseRow({ visibility: "PRIVATE", sections: [{ id: "section_1", title: "Section title", order: 0, lessons: [{ id: "lesson_1", title: "Article", type: "ARTICLE", durationSec: 0, order: 0, preview: false, quiz: null, cfVideoUid: null, resources: [], articleContent: "Full article body" }] }] });
    const { service, enrollment } = makeService({ findById: vi.fn().mockResolvedValue(row) });
    const result = await service.partnerPreview(partner, "course_1");
    expect(enrollment.assertPartnerCoursePreviewAccess).toHaveBeenCalledWith(partner.id, "course_1");
    expect(result.sections[0]).toMatchObject({ title: "Section title", lessons: [{ articleContent: "Full article body" }] });
  });

  it("rejects other roles and partners whose assignment was removed", async () => {
    const { service, enrollment, repo } = makeService({ findById: vi.fn() });
    await expect(service.partnerPreview(member, "course_1")).rejects.toThrow(ForbiddenException);
    vi.mocked(enrollment.assertPartnerCoursePreviewAccess).mockRejectedValue(new ForbiddenException("Assignment removed"));
    await expect(service.partnerPreview(partner, "course_1")).rejects.toThrow("Assignment removed");
    expect(repo.findById).not.toHaveBeenCalled();
  });

  it.each([{ status: "DRAFT" }, { archivedAt: new Date() }])("hides unpublished or archived courses", async (state) => {
    const { service } = makeService({ findById: vi.fn().mockResolvedValue(makeCourseRow(state)) });
    await expect(service.partnerPreview(partner, "course_1")).rejects.toThrow(NotFoundException);
  });
});
