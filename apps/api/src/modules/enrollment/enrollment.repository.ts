import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_SUMMARY_INCLUDE } from "../courses/course.mapper";
import type { Db } from "../../common/types";
import { ISSUER_BRANDING_SELECT } from "../certificates/certificate-issuer";

export const ENROLLMENT_INCLUDE = {
  course: { include: COURSE_SUMMARY_INCLUDE },
  // Keep previously-completed rows (`completed: false`) so time learned can
  // credit a lesson that was later unchecked. `completedLessonIds` still
  // filters to `completed: true` in `toDto`.
  lessonProgress: {
    select: {
      lessonId: true,
      completed: true,
      completedAt: true,
      lesson: { select: { durationSec: true, type: true } },
    },
  },
  certificate: true,
} satisfies Prisma.EnrollmentInclude;

export type EnrollmentRow = Prisma.EnrollmentGetPayload<{
  include: typeof ENROLLMENT_INCLUDE;
}>;

/** The org/partner membership fields `EnrollmentService`'s access-block
 *  logic needs, scoped to one user — shared between findLessonAccessContext
 *  (nested under a lesson) and findCourseAccessContext (queried directly by
 *  course) so both feed the same resolveCourseAccessBlock check. `members`
 *  is deliberately NOT filtered by `removedAt` — see findLessonAccessContext's
 *  doc comment for why a revoked grant must still be visible here. */
function courseAccessSelect(userId: string) {
  return {
    id: true,
    ownerOrgId: true,
    visibility: true,
    basePriceCents: true,
    orgAssignments: {
      select: {
        org: {
          select: {
            id: true,
            status: true,
            accessLocksAt: true,
            members: {
              where: { userId },
              select: { id: true, role: true, removedAt: true },
            },
          },
        },
      },
    },
    deliveryPartnerAssignments: {
      select: {
        partner: { select: { status: true } },
        members: {
          where: { userId },
          select: { id: true, removedAt: true },
        },
      },
    },
  } satisfies Prisma.CourseSelect;
}

@Injectable()
export class EnrollmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findUserRole(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { role: true },
    });
  }
  findManyByUser(userId: string) {
    return this.prisma.enrollment.findMany({
      where: { userId, type: "ONLINE" },
      include: ENROLLMENT_INCLUDE,
      orderBy: { lastActivityAt: "desc" },
    });
  }

  findByUserAndCourse(userId: string, courseId: string) {
    return this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId }, type: "ONLINE" },
      include: ENROLLMENT_INCLUDE,
    });
  }

  findIdByUserAndCourse(userId: string, courseId: string, tx?: Db) {
    return this.db(tx).enrollment.findUnique({
      where: { userId_courseId: { userId, courseId }, type: "ONLINE" },
      select: { id: true },
    });
  }

  countByUserAndCourse(userId: string, courseId: string) {
    return this.prisma.enrollment.count({ where: { userId, courseId, type: "ONLINE" } });
  }
  findActiveByUserAndCourse(userId: string, courseId: string) {
  return this.prisma.enrollment.findFirst({
    where: {
      userId,
      courseId,
      type: "ONLINE",
      status: {
        in: ["IN_PROGRESS", "COMPLETED"],
      },
    },
    select: { id: true },
  });
}

  /** `userId` scopes `orgAssignments.org.members` to just this caller, so
   *  the service can tell — in one query — which (if any) of the course's
   *  assigned orgs this user actually belongs to, and each one's status. A
   *  course can now be assigned to several orgs; a PRIVATE course grants
   *  access through any one of them. */
  findCourseAccess(courseId: string, userId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        instructorId: true,
        ownerOrgId: true,
        basePriceCents: true,
        status: true,
        archivedAt: true,
        visibility: true,
        orgAssignments: {
          select: {
            org: {
              select: {
                id: true,
                status: true,
                accessLocksAt: true,
                members: {
                  where: { userId },
                  select: { id: true, role: true, removedAt: true },
                },
              },
            },
          },
        },
        // Same shape as orgAssignments/org.members — a delivery-partner
        // course assignment is the other path to a PRIVATE course (see
        // DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §6.3).
        deliveryPartnerAssignments: {
          select: {
            partner: { select: { status: true } },
            members: { where: { userId, removedAt: null }, select: { id: true } },
          },
        },
      },
    });
  }

  /** Of `orgIds`, the organizations where this user's learner seat is paused:
   *  more active learners joined before them (earliest first, then id) than the
   *  plan has seats — e.g. the 16th learner after a move to Free (15 seats).
   *  Owners and team users are never paused. Derived on every check, so an
   *  upgrade or a removed learner gives seats back straight away. */
  /** True when an organization-made course is on hold: it is beyond the
   *  owning org's plan course limit, counting the org's courses in creation
   *  order (the same courses orgCourseUsage counts toward the limit). */
  async isCourseOnHold(courseId: string, db: Db = this.prisma): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT c."id" FROM "Course" c
      JOIN "Organization" o ON o."id" = c."ownerOrgId"
      WHERE c."id" = ${courseId}
        AND (SELECT count(*) FROM "Course" x
             WHERE x."ownerOrgId" = c."ownerOrgId" AND x."revisionOfId" IS NULL
               AND (x."createdAt" < c."createdAt" OR (x."createdAt" = c."createdAt" AND x."id" < c."id"))
        ) >= o."courseLimit"`);
    return rows.length > 0;
  }

  async findSeatPausedOrgIds(userId: string, orgIds: string[], db: Db = this.prisma): Promise<Set<string>> {
    if (orgIds.length === 0) return new Set();
    const rows = await db.$queryRaw<{ orgId: string }[]>(Prisma.sql`
      SELECT m."orgId" FROM "OrgMember" m
      JOIN "Organization" o ON o."id" = m."orgId"
      WHERE m."userId" = ${userId} AND m."orgId" IN (${Prisma.join(orgIds)})
        AND m."removedAt" IS NULL AND m."role" = 'MEMBER'
        AND (
          SELECT count(*) FROM "OrgMember" x
          WHERE x."orgId" = m."orgId" AND x."role" = 'MEMBER' AND x."removedAt" IS NULL
            AND (x."joinedAt" < m."joinedAt" OR (x."joinedAt" = m."joinedAt" AND x."id" < m."id"))
        ) >= o."seatCount"`);
    return new Set(rows.map((r) => r.orgId));
  }

  /** Orgs of `orgIds` the user is an active member of, while the org's access
   *  isn't locked (same rule as findAnyOrgMembership). */
  async findActiveOrgMembershipIds(orgIds: string[], userId: string): Promise<string[]> {
    const rows = await this.prisma.orgMember.findMany({
      where: { userId, orgId: { in: orgIds }, removedAt: null, org: { OR: [{ status: { not: "SUSPENDED" } }, { accessLocksAt: null }, { accessLocksAt: { gt: new Date() } }] } },
      select: { orgId: true },
    });
    return rows.map((r) => r.orgId);
  }

  findOrgMembership(orgId: string, userId: string) {
    return this.prisma.orgMember.findFirst({
      where: { orgId, userId },
    });
  }

  findAnyOrgMembership(orgIds: string[], userId: string) {
    return this.prisma.orgMember.findFirst({
      where: { userId, orgId: { in: orgIds }, removedAt: null, org: { OR: [{ status: { not: "SUSPENDED" } }, { accessLocksAt: null }, { accessLocksAt: { gt: new Date() } }] } },
    });
  }

  /** Mirrors findAnyOrgMembership, one level deeper — is this user a member
   *  of any delivery-partner course assignment for this specific course. */
  findAnyPartnerMembershipForCourse(courseId: string, userId: string) {
    return this.prisma.deliveryPartnerMember.findFirst({
      where: { userId, removedAt: null, courseAssignment: { courseId, partner: { status: "APPROVED" } } },
      select: { id: true },
    });
  }

  findPartnerPreviewAssignment(courseId: string, userId: string) {
    return this.prisma.deliveryPartnerCourseAssignment.findFirst({
      where: {
        courseId,
        partner: { userId, status: "APPROVED" },
        course: { status: "PUBLISHED", archivedAt: null },
      },
      select: { id: true },
    });
  }

  async findPublicPartnerPreviewCourse(courseId: string, userId: string) {
    const partner = await this.prisma.deliveryPartner.findFirst({
      where: { userId, status: "APPROVED" },
      select: { id: true },
    });
    if (!partner) return null;
    return this.prisma.course.findFirst({
      where: { id: courseId, visibility: "PUBLIC", status: "PUBLISHED", archivedAt: null },
      select: { id: true },
    });
  }

  async hasUnrefundedPurchase(userId: string, courseId: string) {
    const items = await this.prisma.orderItem.findMany({
      where: { courseId, order: { userId, status: { in: ["PAID", "PARTIALLY_REFUNDED"] } } },
      select: { priceCents: true, refundedCents: true },
    });
    return items.some((item) => item.refundedCents < item.priceCents);
  }

  upsertEnrollment(userId: string, courseId: string, tx?: Db) {
    return this.db(tx).enrollment.upsert({
      where: { userId_courseId: { userId, courseId } },
      // Buying or getting a course online upgrades an in-person enrollment;
      // its certificate is kept.
      update: { type: "ONLINE" },
      create: { userId, courseId },
    });
  }

  /** Any published, public GRS course can be taught in person. */
  findInPersonCourse(courseId: string) {
    return this.prisma.course.findFirst({
      // Org-owned courses print the org's own certificate; only the org issues those.
      where: { id: courseId, status: "PUBLISHED", archivedAt: null, revisionOfId: null, visibility: "PUBLIC", ownerOrgId: null },
      select: { id: true, title: true, courseNumber: true, instructorId: true },
    });
  }

  findEnrollmentWithCertificate(userId: string, courseId: string) {
    return this.prisma.enrollment.findUnique({
      where: { userId_courseId: { userId, courseId } },
      select: { id: true, type: true, certificate: { select: { id: true } } },
    });
  }

  /** A certificate already issued without an account for this course: by email,
   *  or by name and class dates when no email was given. Revoked ones count,
   *  so a removed certificate is restored rather than re-issued. */
  findGuestCertificate(courseId: string, guest: { name: string; email: string | null }, start: Date, end: Date) {
    return this.prisma.certificate.findFirst({
      where: guest.email
        ? { courseId, learnerEmail: guest.email }
        : {
            courseId, learnerEmail: null, courseStartDate: start, courseEndDate: end,
            learnerName: { equals: guest.name, mode: "insensitive" },
          },
      select: { id: true },
    });
  }

  createGuestCertificate(data: {
    courseId: string; courseNumber: string; serial: string; uniqueId: string; learnerName: string;
    learnerEmail: string | null; courseStartDate: Date; courseEndDate: Date; soldPriceCents: number; issuedById: string;
  }) {
    return this.prisma.certificate.create({ data, select: { serial: true } });
  }

  findUnclaimedCertificates(learnerEmail: string) {
    return this.prisma.certificate.findMany({
      where: { learnerEmail, enrollmentId: null },
      select: {
        id: true, courseId: true, courseStartDate: true, courseEndDate: true, issuedAt: true,
        soldPriceCents: true, revokedAt: true, course: { select: { title: true } },
      },
    });
  }

  /** Moves a guest certificate onto an enrollment. Count 0 = already moved. */
  attachCertificate(id: string, enrollmentId: string, tx: Db) {
    return tx.certificate.updateMany({
      where: { id, enrollmentId: null },
      data: { enrollmentId, courseId: null, learnerEmail: null, soldPriceCents: null },
    });
  }

  /** Class dates live on the enrollment, so the certificate prints them. */
  createInPersonEnrollment(userId: string, courseId: string, start: Date, end: Date, soldPriceCents: number | null, tx?: Db) {
    return this.db(tx).enrollment.create({
      data: { userId, courseId, type: "IN_PERSON", status: "COMPLETED", enrolledAt: start, completedAt: end, soldPriceCents },
      select: { id: true },
    });
  }

  incrementCourseStudentCount(courseId: string, tx?: Db) {
    return this.db(tx).course.update({
      where: { id: courseId },
      data: { studentCount: { increment: 1 } },
      select: { instructorId: true, title: true },
    });
  }

  incrementInstructorStudentCount(instructorUserId: string, tx?: Db) {
    return this.db(tx).instructorProfile.updateMany({
      where: { userId: instructorUserId },
      data: { studentCount: { increment: 1 } },
    });
  }

  findUserName(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { name: true },
    });
  }

  findLessonCourseId(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { type: true, section: { select: { courseId: true } } },
    });
  }

  /** Type + owning course, for validating a watch-time report before it's trusted. */
  findLessonForWatchTime(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { type: true, section: { select: { courseId: true } } },
    });
  }

  incrementWatchTime(enrollmentId: string, deltaSec: number) {
    return this.prisma.enrollment.update({
      where: { id: enrollmentId },
      data: {
        watchTimeSec: { increment: deltaSec },
        lastActivityAt: new Date(),
      },
      select: { watchTimeSec: true },
    });
  }

  /** Course order is authoritative for sequential lesson access. Also carries
   *  the org-suspension fields (scoped to this user's memberships among the
   *  course's assigned orgs — see `findCourseAccess`) so `assertLessonAccessible`
   *  can gate org-PRIVATE playback across multiple assigned orgs without a
   *  second query.
   *
   *  `members` is scoped to this one userId but, unlike `findCourseAccess`,
   *  deliberately NOT filtered by `removedAt` — it carries both an active row
   *  (removedAt: null) and any past soft-removed one(s), so the caller can
   *  tell "this user was never granted access through this org/assignment"
   *  (no rows at all — access predates the relationship, don't block) apart
   *  from "this user's grant here was revoked" (a removedAt-set row exists —
   *  block unless some other active path still grants access). Filtering
   *  this to active-only would make a revoked member and a never-granted one
   *  look identical, silently reopening the access-control gap this query is
   *  specifically built to close. */
  findLessonAccessContext(lessonId: string, userId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: {
        id: true,
        section: {
          select: {
            courseId: true,
            course: {
              select: {
                ...courseAccessSelect(userId),
                sections: {
                  orderBy: { order: "asc" },
                  select: {
                    lessons: {
                      orderBy: { order: "asc" },
                      select: { id: true, type: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  /** Course-level counterpart to findLessonAccessContext, for callers that
   *  need the same revoked/suspended check without a specific lesson (the
   *  dashboard list and the course-detail/curriculum page). */
  findCourseAccessContext(courseId: string, userId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: courseAccessSelect(userId),
    });
  }

  findCompletedLessonIds(enrollmentId: string) {
    return this.prisma.lessonProgress.findMany({
      where: { enrollmentId, completed: true },
      select: { lessonId: true, lesson: { select: { type: true } } },
    });
  }

  /** A quiz counts as complete only after a passing result, including when a
   *  later retake is awaiting written review. Ignore legacy manual quiz flags. */
  /** Quiz lessons that count as complete: passed, or submitted at least once
   *  when the quiz has no pass mark (pass score 0) — so a student who failed
   *  a quiz before its pass mark was removed is unlocked without retaking. */
  findPassedQuizLessons(userId: string, courseIds: string[]) {
    return this.prisma.quizResult.findMany({
      where: {
        userId,
        OR: [{ passed: true }, { lesson: { quiz: { passScore: { lte: 0 } } } }],
        lesson: {
          type: "QUIZ",
          archivedAt: null,
          section: { courseId: { in: courseIds }, archivedAt: null },
        },
      },
      select: { lessonId: true, lesson: { select: { section: { select: { courseId: true } } } } },
    });
  }

  /** Submitted written quizzes can unlock the next lesson while grading is pending. */
  findPendingReviewQuizLessons(userId: string, courseIds: string[]) {
    return this.prisma.quizResult.findMany({
      where: {
        userId,
        reviewStatus: "PENDING_REVIEW",
        lesson: {
          type: "QUIZ",
          archivedAt: null,
          section: { courseId: { in: courseIds }, archivedAt: null },
        },
      },
      select: { lessonId: true, lesson: { select: { section: { select: { courseId: true } } } } },
    });
  }

  findLessonProgress(enrollmentId: string, lessonId: string) {
    return this.prisma.lessonProgress.findUnique({
      where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
    });
  }

  /** Leaves the row in place so time learned stays credited. */
  uncompleteLessonProgress(id: string) {
    return this.prisma.lessonProgress.update({
      where: { id },
      data: { completed: false },
    });
  }

  upsertLessonProgress(enrollmentId: string, lessonId: string) {
    return this.prisma.lessonProgress.upsert({
      where: { enrollmentId_lessonId: { enrollmentId, lessonId } },
      update: { completed: true },
      create: { enrollmentId, lessonId, completed: true },
    });
  }

  countLessonsAndCompleted(courseId: string, enrollmentId: string) {
    return this.prisma.$transaction([
      this.prisma.lesson.count({ where: { archivedAt: null, section: { courseId } } }),
      this.prisma.lessonProgress.count({
        where: { enrollmentId, completed: true },
      }),
    ]);
  }

  updateEnrollment(enrollmentId: string, data: Prisma.EnrollmentUpdateInput) {
    return this.prisma.enrollment.update({ where: { id: enrollmentId }, data });
  }

  findCourseNumber(courseId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        courseNumber: true,
        title: true,
        instructorId: true,
        // The owning org's current certificate branding, if it saved
        // any — the version a new certificate is issued with.
        ownerOrg: {
          select: {
            certificateBrandings: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { id: true },
            },
          },
        },
      },
    });
  }

  findCertificateByEnrollment(enrollmentId: string) {
    return this.prisma.certificate.findUnique({
      where: { enrollmentId },
    });
  }

  upsertCertificate(
    enrollmentId: string,
    serial: string,
    uniqueId: string,
    learnerName: string,
    courseNumber: string,
  ) {
    return this.prisma.certificate.upsert({
      where: { enrollmentId },
      update: { courseNumber },
      create: { enrollmentId, serial, uniqueId, learnerName, courseNumber },
    });
  }

  deleteCertificateByEnrollment(enrollmentId: string) {
    return this.prisma.certificate.delete({ where: { enrollmentId } });
  }

  createCertificate(
    enrollmentId: string,
    serial: string,
    uniqueId: string,
    learnerName: string,
    courseNumber: string,
    tx?: Db,
    brandingId: string | null = null,
    issuedById: string | null = null,
  ) {
    return this.db(tx).certificate.create({
      data: { enrollmentId, serial, uniqueId, learnerName, courseNumber, brandingId, issuedById },
    });
  }

  findLessonProgressSince(userId: string, since: Date) {
    return this.prisma.lessonProgress.findMany({
      where: {
        completed: true,
        completedAt: { gte: since },
        enrollment: { userId },
      },
      select: { completedAt: true, completed: true, lesson: { select: { durationSec: true } } },
    });
  }

  findCertificatesByUser(userId: string) {
    return this.prisma.certificate.findMany({
      // Revoked certificates disappear from the learner's list.
      where: { enrollment: { userId }, revokedAt: null },
      select: {
        serial: true,
        uniqueId: true,
        learnerName: true,
        courseNumber: true,
        pdfUrl: true,
        issuedAt: true,
        courseStartDate: true,
        courseEndDate: true,
        branding: ISSUER_BRANDING_SELECT,
        enrollment: {
          select: {
            courseId: true,
            enrolledAt: true,
            completedAt: true,
            course: { select: { title: true, slug: true, isoStandard: true, certifiedBy: true, certifiedFor: true } },
          },
        },
      },
      orderBy: { issuedAt: "desc" },
    });
  }
}
