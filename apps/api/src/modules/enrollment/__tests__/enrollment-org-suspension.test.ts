import type { ConfigService } from "@nestjs/config";
import { describe, expect, it, vi } from "vitest";
import { ForbiddenException } from "@nestjs/common";
import type { AdminAlertsService } from "../../email/admin-alerts.service";
import type { NotificationsService } from "../../notifications/notifications.service";
import type { Env } from "../../../config/env";
import type { PrismaService } from "../../../prisma/prisma.service";
import { EnrollmentService } from "../enrollment.service";
import { EnrollmentRepository } from "../enrollment.repository";

const userId = "user_1";
const courseId = "course_1";
const lessonId = "lesson_1";

function makeService(
  repoOverrides: Partial<EnrollmentRepository>,
  hasPendingRoleApplication = vi.fn().mockResolvedValue(false),
  hasDeliveryPartnerApplicantStatus = vi.fn().mockResolvedValue(false),
) {
  const repo = {
    findUserRole: vi.fn().mockResolvedValue({ role: "STUDENT" }),
    hasUnrefundedPurchase: vi.fn().mockResolvedValue(false),
    findPassedQuizLessons: vi.fn().mockResolvedValue([]),
    findPendingReviewQuizLessons: vi.fn().mockResolvedValue([]),
    findSeatPausedOrgIds: vi.fn().mockResolvedValue(new Set()),
    isCourseOnHold: vi.fn().mockResolvedValue(false),
    ...repoOverrides,
  } as unknown as EnrollmentRepository;
  const config = { get: vi.fn() } as unknown as ConfigService<Env, true>;
  const alerts = {} as AdminAlertsService;
  const notifications = {} as NotificationsService;
  const prisma = {} as PrismaService;
  return new EnrollmentService(
    repo,
    prisma,
    config,
    alerts,
    notifications,
    { hasPendingRoleApplication, hasDeliveryPartnerApplicantStatus } as never,
    {} as never,
  );
}

/** A "member" org row shaped as `findCourseAccess`/`findLessonAccessContext`
 *  return it — `members` non-empty means the calling user belongs to it. */
function memberOrg(id: string, status: string, accessLocksAt: Date | null = null) {
  return { org: { id, status, accessLocksAt, members: [{ id: "member_1" }] } };
}
function nonMemberOrg(id: string, status: string) {
  return { org: { id, status, accessLocksAt: null, members: [] as { id: string }[] } };
}

describe("EnrollmentService org-suspension gating", () => {
  it("does not create a new enrollment for an archived course", async () => {
    const service = makeService({
      findCourseAccess: vi.fn().mockResolvedValue({ status: "PUBLISHED", archivedAt: new Date() }),
    });
    await expect(service.enrollFree(userId, courseId)).rejects.toThrow("Course not found");
  });

  describe("assertOrgAdminAssignedCourseAccess", () => {
    it("allows an active organization admin without requiring an enrollment", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          status: "PUBLISHED",
          orgAssignments: [{ org: { id: "org_1", status: "ACTIVE", accessLocksAt: null, members: [{ id: "member_1", role: "ADMIN", removedAt: null }] } }],
        }),
      });
      await expect(service.assertOrgAdminAssignedCourseAccess(userId, courseId)).resolves.toBeUndefined();
    });

    it("rejects users without an active admin membership on an assigned organization", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          status: "PUBLISHED",
          orgAssignments: [{ org: { id: "org_1", status: "ACTIVE", accessLocksAt: null, members: [{ id: "member_1", role: "MEMBER", removedAt: null }] } }],
        }),
      });
      await expect(service.assertOrgAdminAssignedCourseAccess(userId, courseId)).rejects.toThrow("not assigned to your organization");
    });

    it("rejects access when the assigned organization is suspended", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          status: "PUBLISHED",
          orgAssignments: [{ org: { id: "org_1", status: "SUSPENDED", accessLocksAt: new Date(Date.now() - 1000), members: [{ id: "member_1", role: "ADMIN", removedAt: null }] } }],
        }),
      });
      await expect(service.assertOrgAdminAssignedCourseAccess(userId, courseId)).rejects.toThrow("suspended");
    });
  });

  describe("assertOrgAdminCourseNotSuspended", () => {
    it("blocks an org admin when every organization assignment they belong to is locked", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          orgAssignments: [memberOrg("org_1", "SUSPENDED", new Date(Date.now() - 1000))],
        }),
      });

      await expect(
        service.assertOrgAdminCourseNotSuspended(userId, courseId),
      ).rejects.toThrow("organization's access to the course is currently suspended");
    });

    it("allows an org admin if another assigned organization still grants access", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          orgAssignments: [
            memberOrg("org_locked", "SUSPENDED", new Date(Date.now() - 1000)),
            memberOrg("org_active", "ACTIVE"),
          ],
        }),
      });

      await expect(
        service.assertOrgAdminCourseNotSuspended(userId, courseId),
      ).resolves.toBeUndefined();
    });
  });

  describe("enrollFree", () => {
    it("rejects enrollment after a delivery partner application was rejected", async () => {
      const findUserRole = vi.fn();
      const service = makeService(
        { findUserRole },
        vi.fn().mockResolvedValue(false),
        vi.fn().mockResolvedValue(true),
      );

      await expect(service.enrollFree(userId, courseId)).rejects.toThrow(
        "Course enrollment is unavailable for delivery partner applicants",
      );
      expect(findUserRole).not.toHaveBeenCalled();
    });
    it("rejects enrollment while an instructor or delivery-partner application is pending", async () => {
      const findUserRole = vi.fn();
      const service = makeService(
        { findUserRole },
        vi.fn().mockResolvedValue(true),
      );

      await expect(service.enrollFree(userId, courseId)).rejects.toThrow(
        "Course enrollment is unavailable while your application is pending",
      );
      expect(findUserRole).not.toHaveBeenCalled();
    });

    it("rejects instructors before reading course or enrollment data", async () => {
      const findCourseAccess = vi.fn();
      const service = makeService({
        findUserRole: vi.fn().mockResolvedValue({ role: "INSTRUCTOR" }),
        findCourseAccess,
      });

      await expect(service.enrollFree(userId, courseId)).rejects.toThrow(
        "Only student accounts can enroll in courses",
      );
      expect(findCourseAccess).not.toHaveBeenCalled();
    });
    it("blocks a new enrollment immediately once the org is suspended, mode-agnostic", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          basePriceCents: 0,
          status: "PUBLISHED",
          visibility: "PRIVATE",
          orgAssignments: [memberOrg("org_1", "SUSPENDED")],
          deliveryPartnerAssignments: [],
        }),
      });

      await expect(service.enrollFree(userId, courseId)).rejects.toThrow(ForbiddenException);
    });

    it("allows enrollment via a second, active org even if the user's other assigned org is suspended", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          basePriceCents: 0,
          status: "PUBLISHED",
          visibility: "PRIVATE",
          orgAssignments: [
            memberOrg("org_suspended", "SUSPENDED"),
            memberOrg("org_active", "ACTIVE"),
            nonMemberOrg("org_unrelated", "ACTIVE"),
          ],
          deliveryPartnerAssignments: [],
        }),
        findIdByUserAndCourse: vi.fn().mockResolvedValue(null),
        upsertEnrollment: vi.fn().mockResolvedValue(undefined),
        incrementCourseStudentCount: vi
          .fn()
          .mockResolvedValue({ instructorId: "instr_1", title: "Course" }),
        incrementInstructorStudentCount: vi.fn().mockResolvedValue(undefined),
        findUserName: vi.fn().mockResolvedValue({ name: "Ada" }),
        findByUserAndCourse: vi.fn().mockResolvedValue({
          id: "enroll_1",
          courseId,
          status: "IN_PROGRESS",
          watchTimeSec: 0,
          enrolledAt: new Date(),
          lastActivityAt: new Date(),
          completedAt: null,
          course: {
            createdAt: new Date(),
            updatedAt: new Date(),
            id: courseId,
            slug: "course",
            title: "Course",
            subtitle: null,
            category: "Dev",
            level: "BEGINNER",
            thumbnail: null,
            status: "PUBLISHED",
            visibility: "PRIVATE",
            bestseller: false,
            language: "en",
            basePriceCents: 0,
            originalPriceCents: null,
            ratingAvg: 0,
            reviewCount: 0,
            studentCount: 0,
            sections: [],
            instructor: { id: "instr_1", name: "Ada", avatar: null, instructorProfile: null },
          },
          lessonProgress: [],
          certificate: null,
        }),
      });

      await expect(service.enrollFree(userId, courseId)).resolves.toMatchObject({ courseId });
    });

    it("rejects a user who isn't a member of any org the course is assigned to", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          basePriceCents: 0,
          status: "PUBLISHED",
          visibility: "PRIVATE",
          orgAssignments: [nonMemberOrg("org_1", "ACTIVE")],
          deliveryPartnerAssignments: [],
        }),
      });

      await expect(service.enrollFree(userId, courseId)).rejects.toThrow(ForbiddenException);
    });

    it("is unaffected by a Public course being assigned to a suspended org — enrollment never checks org membership for it", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue({
          basePriceCents: 0,
          status: "PUBLISHED",
          visibility: "PUBLIC",
          orgAssignments: [memberOrg("org_1", "SUSPENDED")],
          deliveryPartnerAssignments: [],
        }),
        findIdByUserAndCourse: vi.fn().mockResolvedValue(null),
        upsertEnrollment: vi.fn().mockResolvedValue(undefined),
        incrementCourseStudentCount: vi
          .fn()
          .mockResolvedValue({ instructorId: "instr_1", title: "Course" }),
        incrementInstructorStudentCount: vi.fn().mockResolvedValue(undefined),
        findUserName: vi.fn().mockResolvedValue({ name: "Ada" }),
        findByUserAndCourse: vi.fn().mockResolvedValue({
          id: "enroll_1",
          courseId,
          status: "IN_PROGRESS",
          watchTimeSec: 0,
          enrolledAt: new Date(),
          lastActivityAt: new Date(),
          completedAt: null,
          course: {
            createdAt: new Date(),
            updatedAt: new Date(),
            id: courseId,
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
            sections: [],
            instructor: { id: "instr_1", name: "Ada", avatar: null, instructorProfile: null },
          },
          lessonProgress: [],
          certificate: null,
        }),
      });

      await expect(service.enrollFree(userId, courseId)).resolves.toMatchObject({ courseId });
    });
  });

  describe("seat pause (more learners than the plan's seats)", () => {
    const privateCourse = (orgAssignments: ReturnType<typeof memberOrg>[]) => ({
      status: "PUBLISHED",
      visibility: "PRIVATE",
      basePriceCents: 0,
      orgAssignments,
      deliveryPartnerAssignments: [],
    });

    it("refuses a new enrollment for a paused learner with the seat message", async () => {
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue(privateCourse([memberOrg("org_1", "TRIAL")])),
        findSeatPausedOrgIds: vi.fn().mockResolvedValue(new Set(["org_1"])),
      });
      await expect(service.enrollFree(userId, courseId)).rejects.toThrow("doesn't include your seat");
    });

    it("blocks lessons for a paused learner but keeps another org's seat working", async () => {
      const lesson = (orgs: ReturnType<typeof memberOrg>[]) => ({
        id: lessonId,
        section: { courseId, course: { ...privateCourse(orgs), sections: [{ lessons: [{ id: lessonId }] }] } },
      });
      const paused = makeService({
        findLessonAccessContext: vi.fn().mockResolvedValue(lesson([memberOrg("org_1", "TRIAL")])),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        findSeatPausedOrgIds: vi.fn().mockResolvedValue(new Set(["org_1"])),
      });
      await expect(paused.assertLessonAccessible(userId, lessonId)).rejects.toThrow("doesn't include your seat");

      const seatedElsewhere = makeService({
        findLessonAccessContext: vi.fn().mockResolvedValue(lesson([memberOrg("org_1", "TRIAL"), memberOrg("org_2", "ACTIVE")])),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        findCompletedLessonIds: vi.fn().mockResolvedValue([]),
        findSeatPausedOrgIds: vi.fn().mockResolvedValue(new Set(["org_1"])),
      });
      await expect(seatedElsewhere.assertLessonAccessible(userId, lessonId)).resolves.not.toThrow();
    });

    it("holds an organization course beyond the plan's course limit for enrollment and lessons", async () => {
      const course = { ...privateCourse([memberOrg("org_1", "ACTIVE")]), id: courseId, ownerOrgId: "org_1" };
      const isCourseOnHold = vi.fn().mockResolvedValue(true);
      const service = makeService({
        findCourseAccess: vi.fn().mockResolvedValue(course),
        findLessonAccessContext: vi.fn().mockResolvedValue({
          id: lessonId,
          section: { courseId, course: { ...course, sections: [{ lessons: [{ id: lessonId }] }] } },
        }),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        isCourseOnHold,
      });
      await expect(service.enrollFree(userId, courseId)).rejects.toThrow("on hold");
      await expect(service.assertLessonAccessible(userId, lessonId)).rejects.toThrow("on hold");
      expect(isCourseOnHold).toHaveBeenCalledWith(courseId);
    });

    it("never checks the hold for a course no organization made", async () => {
      const isCourseOnHold = vi.fn();
      const service = makeService({
        findCourseAccessContext: vi.fn().mockResolvedValue({ ...privateCourse([]), id: courseId, ownerOrgId: null }),
        isCourseOnHold,
      });
      await expect(service.adminGrantBlockReason(userId, courseId)).resolves.toBeNull();
      expect(isCourseOnHold).not.toHaveBeenCalled();
    });

    it("never looks up seats for a free public course", async () => {
      const findSeatPausedOrgIds = vi.fn();
      const service = makeService({
        findCourseAccessContext: vi.fn().mockResolvedValue({
          ...privateCourse([memberOrg("org_1", "TRIAL")]),
          visibility: "PUBLIC",
        }),
        findSeatPausedOrgIds,
      });
      await expect(service.adminGrantBlockReason(userId, courseId)).resolves.toBeNull();
      expect(findSeatPausedOrgIds).not.toHaveBeenCalled();
    });
  });

  describe("assertLessonAccessible", () => {
    function lessonContext(orgAssignments: ReturnType<typeof memberOrg>[], visibility: "PUBLIC" | "PRIVATE" = "PRIVATE") {
      return {
        id: lessonId,
        section: {
          courseId,
          course: {
            visibility,
            basePriceCents: 0,
            orgAssignments,
            deliveryPartnerAssignments: [],
            sections: [{ lessons: [{ id: lessonId }] }],
          },
        },
      };
    }

    it("blocks lesson access once the suspension lock has taken effect", async () => {
      const service = makeService({
        findLessonAccessContext: vi
          .fn()
          .mockResolvedValue(
            lessonContext([memberOrg("org_1", "SUSPENDED", new Date(Date.now() - 1000))]),
          ),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
      });

      await expect(service.assertLessonAccessible(userId, lessonId)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it("still allows lesson access during an unexpired grace period", async () => {
      const service = makeService({
        findLessonAccessContext: vi.fn().mockResolvedValue(
          lessonContext([memberOrg("org_1", "SUSPENDED", new Date(Date.now() + 86_400_000))]),
        ),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        findCompletedLessonIds: vi.fn().mockResolvedValue([]),
      });

      await expect(service.assertLessonAccessible(userId, lessonId)).resolves.toBeUndefined();
    });

    it("allows access via a second, unlocked org even if another assigned org is locked", async () => {
      const service = makeService({
        findLessonAccessContext: vi.fn().mockResolvedValue(
          lessonContext([
            memberOrg("org_locked", "SUSPENDED", new Date(Date.now() - 1000)),
            memberOrg("org_active", "ACTIVE"),
          ]),
        ),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        findCompletedLessonIds: vi.fn().mockResolvedValue([]),
      });

      await expect(service.assertLessonAccessible(userId, lessonId)).resolves.toBeUndefined();
    });

    it("is unaffected for a public course with no org", async () => {
      const service = makeService({
        findLessonAccessContext: vi.fn().mockResolvedValue(lessonContext([], "PUBLIC")),
        findIdByUserAndCourse: vi.fn().mockResolvedValue({ id: "enroll_1" }),
        findCompletedLessonIds: vi.fn().mockResolvedValue([]),
      });

      await expect(service.assertLessonAccessible(userId, lessonId)).resolves.toBeUndefined();
    });
  });
});


describe("delivery partner course preview access", () => {
  it("checks approval and published public visibility before allowing an unassigned preview", async () => {
    const findPartner = vi.fn().mockResolvedValue({ id: "partner_1" });
    const findCourse = vi.fn().mockResolvedValue({ id: courseId });
    const repo = new EnrollmentRepository({
      deliveryPartner: { findFirst: findPartner },
      course: { findFirst: findCourse },
    } as unknown as PrismaService);

    await expect(repo.findPublicPartnerPreviewCourse(courseId, userId)).resolves.toEqual({ id: courseId });
    expect(findPartner).toHaveBeenCalledWith({ where: { userId, status: "APPROVED" }, select: { id: true } });
    expect(findCourse).toHaveBeenCalledWith({
      where: { id: courseId, visibility: "PUBLIC", status: "PUBLISHED", archivedAt: null },
      select: { id: true },
    });

    findPartner.mockResolvedValue(null);
    findCourse.mockClear();
    await expect(repo.findPublicPartnerPreviewCourse(courseId, userId)).resolves.toBeNull();
    expect(findCourse).not.toHaveBeenCalled();
  });

  it("allows an approved assigned partner without creating an enrollment", async () => {
    const findPartnerPreviewAssignment = vi.fn().mockResolvedValue({ id: "assignment_1" });
    const service = makeService({ findPartnerPreviewAssignment });
    await expect(service.assertPartnerCoursePreviewAccess(userId, courseId)).resolves.toBeUndefined();
    expect(findPartnerPreviewAssignment).toHaveBeenCalledWith(courseId, userId);
  });

  it("allows an approved partner to preview an unassigned public course", async () => {
    const findPublicPartnerPreviewCourse = vi.fn().mockResolvedValue({ id: courseId });
    const service = makeService({
      findPartnerPreviewAssignment: vi.fn().mockResolvedValue(null),
      findPublicPartnerPreviewCourse,
    });
    await expect(service.assertPartnerCoursePreviewAccess(userId, courseId)).resolves.toBeUndefined();
    expect(findPublicPartnerPreviewCourse).toHaveBeenCalledWith(courseId, userId);
  });

  it("rejects unassigned private courses and public courses for inactive partners", async () => {
    const service = makeService({
      findPartnerPreviewAssignment: vi.fn().mockResolvedValue(null),
      findPublicPartnerPreviewCourse: vi.fn().mockResolvedValue(null),
    });
    await expect(service.assertPartnerCoursePreviewAccess(userId, courseId)).rejects.toThrow(ForbiddenException);
    await expect(service.canPreviewPartnerCourse(userId, courseId)).resolves.toBe(false);
  });
});
