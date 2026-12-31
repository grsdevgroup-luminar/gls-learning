import { Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  parseLessonResources,
  type LessonResourceInput,
} from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { COURSE_DETAIL_INCLUDE, COURSE_SUMMARY_INCLUDE } from "../courses/course.mapper";
import type { Db } from "../../common/types";
import type { RequestUser } from "../../common/decorators/decorators";
import { canAuthorCourse, type AuthoredCourse } from "../organizations/org-team";

@Injectable()
export class AuthoringRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findCourseInstructor(courseId: string) {
    return this.prisma.course.findUnique({
      where: { id: courseId },
      select: {
        instructorId: true,
        category: true,
        status: true,
        archivedAt: true,
        visibility: true,
        revisionOfId: true,
        ownerOrgId: true,
        revisionOf: { select: { ownerOrgId: true } },
        // The rest are only read to diff against an admin's edit for the
        // "what changed" notification (see AuthoringService.diffCourseFields)
        // — cheap to carry along on this single primary-key lookup, which
        // every authoring mutation already calls for the ownership check.
        title: true,
        subtitle: true,
        description: true,
        isoStandard: true,
        certifiedBy: true,
        certifiedFor: true,
        level: true,
        thumbnail: true,
        basePriceCents: true,
        whatYouLearn: true,
        requirements: true,
        pageContent: true,
      },
    });
  }

  canAuthorCourse(user: RequestUser, course: AuthoredCourse) {
    return canAuthorCourse(this.prisma, user, course);
  }

  countCourseResources(courseId: string) {
    return this.prisma.courseResource.count({ where: { courseId } });
  }

  createCourseResource(data: {
    courseId: string;
    name: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: bigint;
    sizeLabel: string;
    order: number;
  }) {
    return this.prisma.courseResource.create({ data });
  }

  findCourseResource(courseId: string, resourceId: string) {
    return this.prisma.courseResource.findFirst({
      where: { id: resourceId, courseId },
    });
  }

  deleteCourseResource(courseId: string, resourceId: string) {
    return this.prisma.courseResource.delete({
      where: { id: resourceId, courseId },
    });
  }

  /** How many orgs a course is currently assigned to — used to block
   *  unpublishing or un-privatizing a course that's actively in use by an org. */
  /** `exceptOrgId` skips the owning org's own assignment of an org course,
   *  which publishing manages automatically. */
  countOrgAssignments(courseId: string, exceptOrgId?: string | null) {
    return this.prisma.courseOrgAssignment.count({
      where: { courseId, ...(exceptOrgId ? { orgId: { not: exceptOrgId } } : {}) },
    });
  }

  countDeliveryPartnerAssignments(courseId: string) {
    return this.prisma.deliveryPartnerCourseAssignment.count({ where: { courseId } });
  }

  /** Returns lesson content needed to validate a publish transition. */
  findLessonsForPublishValidation(courseId: string) {
    return this.prisma.lesson.findMany({
      where: { section: { courseId } },
      select: {
        title: true,
        section: { select: { title: true } },
        type: true,
        articleContent: true,
        cfVideoUid: true,
        resources: true,
        quiz: {
          select: {
            questions: {
              select: {
                scenario: true,
                prompt: true,
                questionType: true,
                options: { select: { text: true, isCorrect: true } },
              },
            },
          },
        },
      },
    });
  }

  findSectionCourseId(sectionId: string) {
    return this.prisma.section.findUnique({
      where: { id: sectionId },
      select: { courseId: true },
    });
  }

  /** Used only to diff against an incoming edit — see
   *  AuthoringService.updateSection — so the "admin changed your course"
   *  notification fires on real changes, not the builder's unconditional
   *  re-save of every section on each Save click. */
  findSectionForDiff(sectionId: string) {
    return this.prisma.section.findUnique({
      where: { id: sectionId },
      select: { title: true, order: true },
    });
  }

  findLessonCourseId(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { type: true, section: { select: { courseId: true } } },
    });
  }

  /** Same purpose as findSectionForDiff, for AuthoringService.updateLesson. */
  findLessonForDiff(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: {
        title: true,
        type: true,
        durationSec: true,
        preview: true,
        order: true,
        articleContent: true,
        cfVideoUid: true,
      },
    });
  }

  findCourseBySlug(slug: string) {
    return this.prisma.course.findUnique({ where: { slug } });
  }

  findCourseByInstructorAndTitle(
    instructorId: string,
    title: string,
    excludeCourseId?: string,
    ownerOrgId?: string | null,
  ) {
    return this.prisma.course.findFirst({
      where: {
        // An organization's courses share one list, whoever created them.
        ...(ownerOrgId ? { ownerOrgId } : { instructorId }),
        revisionOfId: null,
        title: { equals: title.trim(), mode: "insensitive" },
        ...(excludeCourseId ? { id: { not: excludeCourseId } } : {}),
      },
      select: { id: true },
    });
  }
  findCourseDetailOrThrow(id: string) {
    return this.prisma.course.findUniqueOrThrow({
      where: { id },
      include: COURSE_DETAIL_INCLUDE,
    });
  }

  createCourse(data: Prisma.CourseCreateInput, tx?: Db) {
    return (tx ?? this.prisma).course.create({ data });
  }

  updateCourse(id: string, data: Prisma.CourseUpdateInput) {
    return this.prisma.course.update({ where: { id }, data });
  }

  setCourseArchivedAt(id: string, archivedAt: Date | null) {
    return this.prisma.course.update({ where: { id }, data: { archivedAt } });
  }

  async courseDeletionImpact(courseId: string, tx?: Db) {
    const db = this.db(tx);
    const [orders, enrollments, certificates, reviews, comments, coupons, orgAssignments, partnerAssignments, campaigns, revisions] = await Promise.all([
      db.orderItem.count({ where: { courseId } }),
      db.enrollment.count({ where: { courseId } }),
      db.certificate.count({ where: { OR: [{ enrollment: { courseId } }, { courseId }] } }),
      db.review.count({ where: { courseId } }),
      db.comment.count({ where: { courseId } }),
      db.coupon.count({ where: { courseId } }),
      db.courseOrgAssignment.count({ where: { courseId } }),
      db.deliveryPartnerCourseAssignment.count({ where: { courseId } }),
      db.deliveryPartnerCampaignCourse.count({ where: { courseId } }),
      db.courseRevisionRequest.count({ where: { courseId } }),
    ]);
    return { orders, enrollments, certificates, reviews, comments, coupons, orgAssignments, partnerAssignments, campaigns, revisions };
  }

  findCoursePriorStatus(id: string) {
    return this.prisma.course.findUnique({
      where: { id },
      select: { publishedAt: true, instructorId: true },
    });
  }

  setCourseStatusWithInstructorBump(
    id: string,
    status: Prisma.CourseUpdateInput["status"],
    publishedAt: Date | undefined,
    isFirstPublish: boolean,
    instructorUserId: string | undefined,
    /** An organization's own course: always private, and published = given
     *  to that organization (its admin's course list and its learners). */
    ownerOrgId: string | null = null,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.course.update({
        where: { id },
        data: {
          status,
          publishedAt,
          ...(ownerOrgId ? { visibility: "PRIVATE" as const } : {}),
        },
      });
      if (ownerOrgId && status === "PUBLISHED") {
        await tx.courseOrgAssignment.upsert({
          where: { courseId_orgId: { courseId: id, orgId: ownerOrgId } },
          create: { courseId: id, orgId: ownerOrgId },
          update: {},
        });
      } else if (ownerOrgId) {
        await tx.courseOrgAssignment.deleteMany({ where: { courseId: id, orgId: ownerOrgId } });
      }
      if (isFirstPublish && instructorUserId) {
        await tx.instructorProfile.updateMany({
          where: { userId: instructorUserId },
          data: { courseCount: { increment: 1 } },
        });
      }
    });
  }

  deleteCourse(id: string, tx?: Db) {
    return this.db(tx).course.delete({ where: { id } });
  }

  // ── course deletion requests (instructor-initiated, admin-approved) ─────
  countEnrollments(courseId: string) {
    return this.prisma.enrollment.count({ where: { courseId } });
  }

  /** Legacy count retained for other callers; deletion now blocks every enrollment. */
  countUnfinishedEnrollments(courseId: string) {
    return this.prisma.enrollment.count({
      where: { courseId, status: { not: "COMPLETED" } },
    });
  }

  /** Order items stay linked to their course for receipts and reports. */
  countOrders(courseId: string) {
    return this.prisma.orderItem.count({ where: { courseId } });
  }

  /** Batched version of countEnrollments for a page of requests — one query
   *  instead of one per row. Courses with zero enrollments are simply absent
   *  from the result, not returned as an explicit 0. */
  async countEnrollmentsByCourseIds(courseIds: string[]): Promise<Map<string, number>> {
    if (courseIds.length === 0) return new Map();
    const groups = await this.prisma.enrollment.groupBy({
      by: ["courseId"],
      where: { courseId: { in: courseIds } },
      _count: { id: true },
    });
    return new Map(groups.map((g) => [g.courseId, g._count.id]));
  }

  findPendingDeletionRequest(courseId: string) {
    return this.prisma.courseDeletionRequest.findFirst({
      where: { courseId, status: "PENDING" },
    });
  }

  createDeletionRequest(data: {
    courseId: string;
    courseTitle: string;
    instructorId: string;
    reason: string;
  }) {
    return this.prisma.courseDeletionRequest.create({ data });
  }

  findDeletionRequestById(id: string) {
    return this.prisma.courseDeletionRequest.findUnique({
      where: { id },
      include: { instructor: { select: { name: true } } },
    });
  }

  async findDeletionRequestsPage(
    where: Prisma.CourseDeletionRequestWhereInput,
    page: number,
    pageSize: number,
  ) {
    const [rows, total] = await Promise.all([
      this.prisma.courseDeletionRequest.findMany({
        where,
        include: { instructor: { select: { name: true } } },
        orderBy: { requestedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.courseDeletionRequest.count({ where }),
    ]);
    return [rows, total] as const;
  }

  updateDeletionRequest(
    id: string,
    data: Prisma.CourseDeletionRequestUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).courseDeletionRequest.update({ where: { id }, data });
  }

  findManyCoursesByInstructor(instructorId: string) {
    return this.prisma.course.findMany({
      where: { instructorId, revisionOfId: null },
      include: COURSE_SUMMARY_INCLUDE,
      orderBy: { updatedAt: "desc" },
    });
  }

  /** Every course of an organization, whoever on its team created it, plus
   *  any course of the user's own that belongs to no organization. */
  findManyCoursesByOrg(orgId: string, userId: string) {
    return this.prisma.course.findMany({
      where: { revisionOfId: null, OR: [{ ownerOrgId: orgId }, { ownerOrgId: null, instructorId: userId }] },
      include: COURSE_SUMMARY_INCLUDE,
      orderBy: { updatedAt: "desc" },
    });
  }

  countSections(courseId: string) {
    return this.prisma.section.count({ where: { courseId } });
  }

  createSection(data: Prisma.SectionUncheckedCreateInput) {
    return this.prisma.section.create({ data });
  }

  updateSection(sectionId: string, data: Prisma.SectionUpdateInput) {
    return this.prisma.section.update({ where: { id: sectionId }, data });
  }

  deleteSection(sectionId: string) {
    return this.prisma.section.delete({ where: { id: sectionId } });
  }

  countLessons(sectionId: string) {
    return this.prisma.lesson.count({ where: { sectionId } });
  }

  createLesson(data: Prisma.LessonUncheckedCreateInput) {
    return this.prisma.lesson.create({ data });
  }

  updateLesson(lessonId: string, data: Prisma.LessonUpdateInput, tx?: Db) {
    return this.db(tx).lesson.update({ where: { id: lessonId }, data });
  }

  runTransaction<T>(fn: (tx: Db) => Promise<T>) {
    return this.prisma.$transaction(fn);
  }

  deleteLesson(lessonId: string) {
    return this.prisma.lesson.delete({ where: { id: lessonId } });
  }

  /** Reads the JSON resources column for a lesson via a lightweight select. */
  findLessonResources(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { id: true, resources: true },
    });
  }

  findLessonCfVideoUid(lessonId: string) {
    return this.prisma.lesson.findUnique({
      where: { id: lessonId },
      select: { cfVideoUid: true },
    });
  }

  findCfVideoUidsBySection(sectionId: string) {
    return this.prisma.lesson.findMany({
      where: { sectionId, cfVideoUid: { not: null } },
      select: { cfVideoUid: true },
    });
  }

  findCfVideoUidsByCourse(courseId: string) {
    return this.prisma.lesson.findMany({
      where: { section: { courseId }, cfVideoUid: { not: null } },
      select: { cfVideoUid: true },
    });
  }

  /** Appends a resource to `Lesson.resources` inside a transaction so a
   *  concurrent upload can't overwrite the other. Enforces the shared cap of
   *  20 attachments per lesson. Returns the full resource list post-append. */
  async appendLessonResource(
    lessonId: string,
    resource: LessonResourceInput,
    limit: number,
  ): Promise<LessonResourceInput[]> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.lesson.findUnique({
        where: { id: lessonId },
        select: { resources: true },
      });
      if (!row) throw new NotFoundException("Lesson not found");
      const existing = parseLessonResources(row.resources);
      if (existing.length >= limit) {
        // Surface the cap explicitly; callers translate to 400 for the client.
        throw new Error("RESOURCE_LIMIT_REACHED");
      }
      const next = [...existing, resource];
      await tx.lesson.update({
        where: { id: lessonId },
        data: { resources: next as unknown as Prisma.InputJsonValue },
      });
      return next;
    });
  }

  /** Removes a resource by its storageKey. Returns the removed entry and the
   *  updated list so the caller can `StorageDriver.delete(key)` after commit. */
  async removeLessonResourceByStorageKey(
    lessonId: string,
    storageKey: string,
  ): Promise<{
    removed: LessonResourceInput | null;
    remaining: LessonResourceInput[];
  }> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.lesson.findUnique({
        where: { id: lessonId },
        select: { resources: true },
      });
      if (!row) throw new NotFoundException("Lesson not found");
      const existing = parseLessonResources(row.resources);
      const removed = existing.find((r) => r.storageKey === storageKey) ?? null;
      const remaining = existing.filter((r) => r.storageKey !== storageKey);
      if (removed) {
        await tx.lesson.update({
          where: { id: lessonId },
          data: { resources: remaining as unknown as Prisma.InputJsonValue },
        });
      }
      return { removed, remaining };
    });
  }

  findLessonPptx(lessonId: string) {
    return this.prisma.lesson.findUnique({ where: { id: lessonId }, select: { pptxStorageKey: true, pptxName: true, pptxSizeLabel: true } });
  }

  updateLessonPptx(lessonId: string, data: { pptxStorageKey: string | null; pptxName: string | null; pptxSizeLabel: string | null }) {
    return this.prisma.lesson.update({ where: { id: lessonId }, data });
  }

  reorderSections(ids: string[]) {
    return this.prisma.$transaction(
      ids.map((id, i) =>
        this.prisma.section.update({ where: { id }, data: { order: i } }),
      ),
    );
  }

  reorderLessons(ids: string[]) {
    return this.prisma.$transaction(
      ids.map((id, i) =>
        this.prisma.lesson.update({ where: { id }, data: { order: i } }),
      ),
    );
  }

  findQuizLessonId(quizId: string) {
    return this.prisma.quiz.findUnique({
      where: { id: quizId },
      select: { lessonId: true },
    });
  }

  findQuestionQuizLessonId(questionId: string) {
    return this.prisma.quizQuestion.findUnique({
      where: { id: questionId },
      select: { quiz: { select: { lessonId: true } } },
    });
  }

  findQuizDetailOrThrow(quizId: string) {
    return this.prisma.quiz.findUniqueOrThrow({
      where: { id: quizId },
      include: {
        questions: {
          orderBy: { order: "asc" },
          include: { options: { orderBy: { order: "asc" } }, group: true },
        },
      },
    });
  }

  findQuizByLesson(lessonId: string) {
    return this.prisma.quiz.findUnique({
      where: { lessonId },
      select: { id: true },
    });
  }

  upsertQuiz(lessonId: string, passScore: number) {
    return this.prisma.quiz.upsert({
      where: { lessonId },
      update: { passScore },
      create: { lessonId, passScore },
    });
  }

  updateQuiz(quizId: string, passScore: number) {
    return this.prisma.quiz.update({
      where: { id: quizId },
      data: { passScore },
    });
  }

  deleteQuiz(quizId: string) {
    return this.prisma.quiz.delete({ where: { id: quizId } });
  }

  countQuestions(quizId: string) {
    return this.prisma.quizQuestion.count({ where: { quizId } });
  }

  upsertQuizGroup(
    quizId: string,
    data: { label: string; title?: string | null; scenario?: string | null; marks?: number | null; order: number },
  ) {
    return this.prisma.quizGroup.upsert({
      where: { quizId_label: { quizId, label: data.label } },
      update: data,
      create: { quizId, ...data },
    });
  }

  clearQuizGroups(quizId: string) {
    return this.prisma.quizGroup.deleteMany({ where: { quizId } });
  }

  createQuestion(data: Prisma.QuizQuestionCreateInput) {
    return this.prisma.quizQuestion.create({ data });
  }

  findQuestionQuizIdOrThrow(questionId: string) {
    return this.prisma.quizQuestion.findUniqueOrThrow({
      where: { id: questionId },
      select: { quizId: true },
    });
  }

  updateQuestionWithOptions(
    questionId: string,
    questionData: Prisma.QuizQuestionUpdateInput,
    options:
      | { text: string; isCorrect: boolean; order: number }[]
      | undefined,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.quizQuestion.update({
        where: { id: questionId },
        data: questionData,
      });
      if (options) {
        await tx.quizOption.deleteMany({ where: { questionId } });
        await tx.quizOption.createMany({
          data: options.map((o) => ({
            questionId,
            text: o.text,
            isCorrect: o.isCorrect,
            order: o.order,
          })),
        });
      }
    });
  }

  deleteQuestion(questionId: string) {
    return this.prisma.quizQuestion.delete({ where: { id: questionId } });
  }

  reorderQuestions(ids: string[]) {
    return this.prisma.$transaction(
      ids.map((id, i) =>
        this.prisma.quizQuestion.update({ where: { id }, data: { order: i } }),
      ),
    );
  }
}
