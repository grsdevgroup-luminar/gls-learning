import { beforeEach, describe, expect, it, vi } from "vitest";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { RequestUser } from "../../../common/decorators/decorators";
import type { CategoriesService } from "../../categories/categories.service";
import type { MediaService } from "../../media/media.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { StorageDriver } from "../../storage/storage.driver";
import { AuthoringService } from "../authoring.service";
import type { AuthoringRepository } from "../authoring.repository";
import type { PrismaService } from "../../../prisma/prisma.service";

const admin: RequestUser = { id: "admin_1", email: "a@x.com", role: "ADMIN", mustChangePassword: false };
const instructor: RequestUser = {
  id: "instr_1",
  email: "i@x.com",
  role: "INSTRUCTOR",
  mustChangePassword: false,
};

function makeCourseInstructorRow(overrides: Record<string, unknown> = {}) {
  return {
    instructorId: "instr_1",
    category: "Dev",
    status: "PUBLISHED",
    visibility: "PUBLIC",
    ...overrides,
  };
}

function makeService(repoOverrides: Partial<AuthoringRepository> = {}) {
  const repo = {
    findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow()),
    countOrgAssignments: vi.fn().mockResolvedValue(0),
    countDeliveryPartnerAssignments: vi.fn().mockResolvedValue(0),
    countLessons: vi.fn().mockResolvedValue(1),
    findLessonsForPublishValidation: vi.fn().mockResolvedValue([
      { title: "Lesson", type: "VIDEO", articleContent: null, cfVideoUid: "video_1", resources: [], quiz: null },
    ]),
    updateCourse: vi.fn().mockResolvedValue(undefined),
    findCourseDetailOrThrow: vi.fn().mockResolvedValue({
      id: "course_1",
      slug: "course",
      title: "Course",
      subtitle: null,
      category: "Dev",
      level: "BEGINNER",
      thumbnail: null,
      status: "PUBLISHED",
      visibility: "PUBLIC",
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
      courseResources: [],
    }),
    findCoursePriorStatus: vi
      .fn()
      .mockResolvedValue({ publishedAt: new Date(), instructorId: "instr_1" }),
    setCourseStatusWithInstructorBump: vi.fn().mockResolvedValue(undefined),
    courseDeletionImpact: vi.fn().mockResolvedValue({ orders: 0, enrollments: 0, certificates: 0, reviews: 0, orgAssignments: 0, partnerAssignments: 0, campaigns: 0 }),
    setCourseArchivedAt: vi.fn().mockResolvedValue(undefined),
    deleteCourse: vi.fn().mockResolvedValue(undefined),
    ...repoOverrides,
  } as unknown as AuthoringRepository;

  const storage = {} as StorageDriver;
  const categories = {
    ensureForAuthor: vi.fn(),
    assertActive: vi.fn().mockResolvedValue(undefined),
  } as unknown as CategoriesService;
  const media = {} as MediaService;
  const notifications = {
    notify: vi.fn().mockResolvedValue(undefined),
    notifyAdmins: vi.fn().mockResolvedValue(undefined),
  } as unknown as NotificationsService;

  const service = new AuthoringService(repo, {} as PrismaService, storage, categories, media, notifications);
  return { service, repo, categories, notifications };
}

describe("AuthoringService.update — visibility gating", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes optional course page content through an authoring update", async () => {
    const { service, repo } = makeService();
    vi.mocked(repo.findCourseInstructor).mockResolvedValue(makeCourseInstructorRow({ status: "DRAFT" }) as never);
    const pageContent = {
      audience: ["Auditors"], outcomes: [], competencyUnits: [],
      assessment: "One quiz", certificate: "", faqs: [],
    };
    await service.update(instructor, "course_1", { pageContent });
    expect(repo.updateCourse).toHaveBeenCalledWith("course_1", expect.objectContaining({ pageContent }));
  });

  it("rejects a non-admin instructor trying to set visibility", async () => {
    const { service, repo } = makeService();
    vi.mocked(repo.findCourseInstructor).mockResolvedValue(makeCourseInstructorRow({ status: "DRAFT" }) as never);

    await expect(
      service.update(instructor, "course_1", { visibility: "PRIVATE" }),
    ).rejects.toThrow(ForbiddenException);
  });

  it("lets the platform ADMIN set visibility", async () => {
    const { service, repo } = makeService();

    await service.update(admin, "course_1", { visibility: "PRIVATE" });
    expect(repo.updateCourse).toHaveBeenCalledWith(
      "course_1",
      expect.objectContaining({ visibility: "PRIVATE" }),
    );
  });

  it("rejects making a DRAFT course private", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow({ status: "DRAFT" })),
    });

    await expect(
      service.update(admin, "course_1", { visibility: "PRIVATE" }),
    ).rejects.toThrow(BadRequestException);
    expect(repo.updateCourse).not.toHaveBeenCalled();
  });

  it("allows making a PUBLISHED course private", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi
        .fn()
        .mockResolvedValue(makeCourseInstructorRow({ status: "PUBLISHED" })),
    });

    await service.update(admin, "course_1", { visibility: "PRIVATE" });
    expect(repo.updateCourse).toHaveBeenCalledWith(
      "course_1",
      expect.objectContaining({ visibility: "PRIVATE" }),
    );
  });

  it("blocks publishing a course that has no lessons", async () => {
    const { service, repo } = makeService({ findLessonsForPublishValidation: vi.fn().mockResolvedValue([]) });

    await expect(service.setStatus(admin, "course_1", { status: "PUBLISHED" })).rejects.toThrow(
      "Add at least one lesson before submitting this course",
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });
  it("identifies the incomplete section and lesson when publishing fails", async () => {
    const { service, repo } = makeService({
      findLessonsForPublishValidation: vi.fn().mockResolvedValue([
        { title: "Variables", section: { title: "Python basics" }, type: "VIDEO", articleContent: null, cfVideoUid: null, resources: [], quiz: null },
      ]),
    });

    await expect(service.setStatus(admin, "course_1", { status: "PUBLISHED" })).rejects.toThrow(
      "Python basics → Variables (upload a video)",
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });
  it("accepts a written quiz question without MCQ options", async () => {
    const { service, repo } = makeService({
      findLessonsForPublishValidation: vi.fn().mockResolvedValue([
        { title: "Final exam", section: { title: "Assessment" }, type: "QUIZ", articleContent: null, cfVideoUid: null, resources: [], quiz: { questions: [{ questionType: "WRITTEN", prompt: "Explain the process", options: [] }] } },
      ]),
    });

    await service.setStatus(admin, "course_1", { status: "PUBLISHED" });
    expect(repo.setCourseStatusWithInstructorBump).toHaveBeenCalled();
  });
  it("blocks an admin from publishing a DRAFT course", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow({ status: "DRAFT" })),
    });

    await expect(service.setStatus(admin, "course_1", { status: "PUBLISHED" })).rejects.toThrow(
      "The instructor must submit this course for review",
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("blocks an admin from moving a DRAFT course into review", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow({ status: "DRAFT" })),
    });

    await expect(service.setStatus(admin, "course_1", { status: "REVIEW" })).rejects.toThrow(
      "The instructor must submit this course for review",
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("allows an admin to publish a DRAFT course they created", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(
        makeCourseInstructorRow({ instructorId: "admin_1", status: "DRAFT" }),
      ),
      findCoursePriorStatus: vi.fn().mockResolvedValue({ publishedAt: null, instructorId: "admin_1" }),
    });

    await service.setStatus(admin, "course_1", { status: "PUBLISHED" });
    expect(repo.setCourseStatusWithInstructorBump).toHaveBeenCalled();
  });

  it("allows an admin to publish a course already submitted for review", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow({ status: "REVIEW" })),
      findCoursePriorStatus: vi.fn().mockResolvedValue({ publishedAt: null, instructorId: "instr_1" }),
    });

    await service.setStatus(admin, "course_1", { status: "PUBLISHED" });
    expect(repo.setCourseStatusWithInstructorBump).toHaveBeenCalled();
  });
  it("blocks submitting a course for review when it has no lessons", async () => {
    const { service, repo } = makeService({ findLessonsForPublishValidation: vi.fn().mockResolvedValue([]) });

    await expect(service.setStatus(admin, "course_1", { status: "REVIEW" })).rejects.toThrow(
      "Add at least one lesson before submitting this course",
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });
  it("blocks flipping a course back to public while it still has org assignments", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi
        .fn()
        .mockResolvedValue(makeCourseInstructorRow({ visibility: "PRIVATE" })),
      countOrgAssignments: vi.fn().mockResolvedValue(2),
    });

    await expect(
      service.update(admin, "course_1", { visibility: "PUBLIC" }),
    ).rejects.toThrow(BadRequestException);
    expect(repo.updateCourse).not.toHaveBeenCalled();
  });

  it("allows flipping a course back to public once it has no org assignments", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi
        .fn()
        .mockResolvedValue(makeCourseInstructorRow({ visibility: "PRIVATE" })),
      countOrgAssignments: vi.fn().mockResolvedValue(0),
    countDeliveryPartnerAssignments: vi.fn().mockResolvedValue(0),
    countLessons: vi.fn().mockResolvedValue(1),
    findLessonsForPublishValidation: vi.fn().mockResolvedValue([
      { title: "Lesson", type: "VIDEO", articleContent: null, cfVideoUid: "video_1", resources: [], quiz: null },
    ]),
    });

    await service.update(admin, "course_1", { visibility: "PUBLIC" });
    expect(repo.updateCourse).toHaveBeenCalledWith(
      "course_1",
      expect.objectContaining({ visibility: "PUBLIC" }),
    );
  });
});

describe("AuthoringService.setStatus — blocked while org-assigned", () => {
  beforeEach(() => vi.clearAllMocks());

  it("blocks unpublishing a PUBLIC course that's still assigned to an org", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi.fn().mockResolvedValue(makeCourseInstructorRow({ visibility: "PUBLIC" })),
      countOrgAssignments: vi.fn().mockResolvedValue(1),
    });

    await expect(service.setStatus(admin, "course_1", { status: "DRAFT" })).rejects.toThrow(
      BadRequestException,
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("keeps a purchased course published so existing learners are not stranded", async () => {
    const { service, repo } = makeService({
      courseDeletionImpact: vi.fn().mockResolvedValue({ orders: 1, enrollments: 1, certificates: 0, reviews: 0, orgAssignments: 0, partnerAssignments: 0, campaigns: 0 }),
    });
    await expect(service.setStatus(admin, "course_1", { status: "DRAFT" })).rejects.toThrow("Archive it");
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("archives a published course without changing its publication status", async () => {
    const { service, repo } = makeService();
    await service.archive(admin, "course_1", "No longer for sale");
    expect(repo.setCourseArchivedAt).toHaveBeenCalledWith("course_1", expect.any(Date));
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("rejects permanent deletion when an order or completed enrollment exists", async () => {
    const { service, repo } = makeService({
      courseDeletionImpact: vi.fn().mockResolvedValue({ orders: 1, enrollments: 1, certificates: 1, reviews: 0, comments: 0, coupons: 0, orgAssignments: 0, partnerAssignments: 0, campaigns: 0, revisions: 0 }),
    });
    await expect(service.remove(admin, "course_1", "Retire course")).rejects.toThrow("Archive it instead");
    expect(repo.deleteCourse).not.toHaveBeenCalled();
  });

  it("blocks unpublishing a PRIVATE course that's still assigned to an org", async () => {
    const { service, repo } = makeService({
      findCourseInstructor: vi
        .fn()
        .mockResolvedValue(makeCourseInstructorRow({ visibility: "PRIVATE" })),
      countOrgAssignments: vi.fn().mockResolvedValue(1),
    });

    await expect(service.setStatus(admin, "course_1", { status: "DRAFT" })).rejects.toThrow(
      BadRequestException,
    );
    expect(repo.setCourseStatusWithInstructorBump).not.toHaveBeenCalled();
  });

  it("allows unpublishing once the course has no org assignments left", async () => {
    const { service, repo } = makeService({
      countOrgAssignments: vi.fn().mockResolvedValue(0),
    countDeliveryPartnerAssignments: vi.fn().mockResolvedValue(0),
    countLessons: vi.fn().mockResolvedValue(1),
    findLessonsForPublishValidation: vi.fn().mockResolvedValue([
      { title: "Lesson", type: "VIDEO", articleContent: null, cfVideoUid: "video_1", resources: [], quiz: null },
    ]),
    });

    await service.setStatus(admin, "course_1", { status: "DRAFT" });
    expect(repo.setCourseStatusWithInstructorBump).toHaveBeenCalled();
  });

  it("never blocks re-publishing regardless of org assignment count", async () => {
    const { service, repo } = makeService({
      countOrgAssignments: vi.fn().mockResolvedValue(3),
    });

    await service.setStatus(admin, "course_1", { status: "PUBLISHED" });
    expect(repo.setCourseStatusWithInstructorBump).toHaveBeenCalled();
  });
});
