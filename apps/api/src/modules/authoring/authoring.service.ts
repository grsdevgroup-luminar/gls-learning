import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  coursePageContentSchema,
  parseLessonResources,
  type CourseDeletionRequestDto,
  type CourseRevisionRequestDto,
  type CourseDeletionRequestQuery,
  type CreateCourseInput,
  type CourseStatusInput,
  type CreateQuizInput,
  type CreateQuizQuestionInput,
  type LessonInput,
  type Paginated,
  type SectionInput,
  type UpdateCourseInput,
  type UpdateQuizInput,
  type UpdateQuizQuestionInput,
} from "@grslearning/shared";
import { Prisma } from "@prisma/client";
import type { RequestUser } from "../../common/decorators/decorators";
import { PrismaService } from "../../prisma/prisma.service";
import { AuthoringRepository } from "./authoring.repository";
import {
  toCourseDetail,
  toCourseSummary,
} from "../courses/course.mapper";
import { STORAGE_DRIVER } from "../storage/storage.constants";
import type { StorageDriver } from "../storage/storage.driver";
import { signCourseResourceUrls } from "../storage/sign-resources";
import { MediaService } from "../media/media.service";
import { CategoriesService } from "../categories/categories.service";
import { NotificationsService } from "../notifications/notifications.service";
import { randomUUID } from "node:crypto";
import { ORG_SUSPENDED_GROWTH_MESSAGE, isOrgAccessLocked } from "@grslearning/shared";
import { courseSeconds, orgCourseUsage } from "../organizations/org-course-usage";
import { canAuthorCourse, findAuthoringOrg, findOrgTeamMember, owningOrgId } from "../organizations/org-team";
import { lockOrg } from "../billing/org-plan";

type CourseAccess = Awaited<ReturnType<AuthoringRepository["findCourseInstructor"]>>;
// `instructorId` is selected by findCourseInstructor and is present at
// runtime. Keep it explicit here so the service remains type-safe when the
// generated Prisma client is one schema generation behind.
type CourseAccessWithOwner = CourseAccess & { instructorId: string };

/** Maps the fields the course-details form actually submits (see
 *  CourseBuilder's `handleSave`) to the label used in the instructor's
 *  change notification. */
const COURSE_FIELD_LABELS: Record<string, string> = {
  title: "title",
  subtitle: "subtitle",
  description: "description",
  category: "category",
  isoStandard: "ISO standard",
  certifiedBy: "certifying body",
  certifiedFor: "certified training area",
  level: "level",
  thumbnail: "thumbnail",
  basePriceCents: "price",
  visibility: "visibility",
  whatYouLearn: "learning points",
  requirements: "prerequisites",
  pageContent: "course page content",
};

function slugify(s: string): string {
  return s
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

@Injectable()
export class AuthoringService {
  constructor(
    private readonly repo: AuthoringRepository,
    private readonly prisma: PrismaService,
    @Inject(STORAGE_DRIVER) private readonly storage: StorageDriver,
    private readonly categories: CategoriesService,
    private readonly media: MediaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── ownership ──────────────────────────────────────────────────────────
  private async assertCourseAccess(courseId: string, user: RequestUser) {
    const course = await this.repo.findCourseInstructor(courseId);
    if (!course) throw new NotFoundException("Course not found");
    if (!(await canAuthorCourse(this.prisma, user, course)))
      throw new ForbiddenException("Not your course");
    return course;
  }

  /** Published instructor-owned courses are writable only through an isolated
   * revision. Pending revisions are frozen so admins review the submitted snapshot. */
  private async assertCourseWritable(courseId: string, user: RequestUser) {
    const course = await this.assertCourseAccess(courseId, user);
    if (user.role === "ADMIN") return course;
    if (user.role === "ORG_ADMIN") await this.authoringOrg(user, owningOrgId(course));
    if (course.status === "PUBLISHED" && !course.revisionOfId) {
      throw new ConflictException(
        "Published courses must be edited as a revision and submitted for review",
      );
    }
    if (course.revisionOfId) {
      const pending = await this.prisma.courseRevisionRequest.findFirst({
        where: { revisionCourseId: courseId, status: "PENDING" },
        select: { id: true },
      });
      if (pending) {
        throw new ConflictException(
          "This revision is pending admin review and can no longer be edited",
        );
      }
    }
    return course;
  }
  // ── organization authoring ────────────────────────────────────────────
  /** The org an ORG_ADMIN (its owner or a team user) authors for: the given
   *  one, else their own. Uploads must be switched on by a platform admin,
   *  and a suspended org can't author. */
  private async authoringOrg(user: RequestUser, orgIdOrSlug?: string | null) {
    const org = await findAuthoringOrg(this.prisma, user.id, orgIdOrSlug);
    if (!org)
      throw new ForbiddenException(
        "Course uploads are not enabled for your organization — contact GRS Learning",
      );
    if (isOrgAccessLocked(org))
      throw new ForbiddenException("This organization's access is currently suspended");
    return org;
  }

  /** Org courses share one minutes budget. A revision is counted in place of
   *  its live original. `extraSeconds` is a lesson change not yet saved; with
   *  none (a status change) the course's own added minutes are what's checked.
   *  Only changes that ADD minutes are refused, so an org over its limit
   *  (e.g. after moving to a smaller plan) can still fix or shorten courses. */
  private async assertOrgMinutes(user: RequestUser, courseId: string, extraSeconds = 0) {
    if (user.role !== "ORG_ADMIN") return;
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { instructorId: true, revisionOfId: true, ownerOrgId: true, revisionOf: { select: { ownerOrgId: true } } },
    });
    const org = await this.authoringOrg(user, course && owningOrgId(course));
    let seconds = (await orgCourseUsage(this.prisma, [org.id])).get(org.id)!.seconds + extraSeconds;
    let added = extraSeconds;
    if (course?.revisionOfId) {
      const delta =
        (await courseSeconds(this.prisma, courseId)) -
        (await courseSeconds(this.prisma, course.revisionOfId));
      seconds += delta;
      if (!extraSeconds) added = delta;
    } else if (!extraSeconds) {
      added = await courseSeconds(this.prisma, courseId);
    }
    if (added > 0 && seconds > org.courseMinutesLimit * 60)
      throw new BadRequestException(
        `This exceeds your plan's video minutes (${Math.ceil(seconds / 60)} of ${org.courseMinutesLimit} minutes). Shorten your courses or upgrade your plan.`,
      );
  }

  /** Org courses go live only with fully processed videos: until Bunny
   *  reports a video's real length, the minutes limit can't be checked. */
  private async assertOrgVideosReady(user: RequestUser, lessons: { cfVideoUid: string | null }[]) {
    if (user.role !== "ORG_ADMIN") return;
    const uids = lessons.map((l) => l.cfVideoUid).filter((uid): uid is string => !!uid);
    if (!uids.length) return;
    const pending = await this.prisma.upload.count({
      where: { cloudflareUid: { in: uids }, status: { not: "READY" } },
    });
    if (pending)
      throw new BadRequestException(
        `${pending} video${pending === 1 ? " is" : "s are"} still processing — submit once ${pending === 1 ? "it's" : "they're"} ready.`,
      );
  }

  // ── admin-edit notifications ──────────────────────────────────────────
  /** An admin acting on a course they don't own — the case this whole
   *  section exists to notify the instructor about. */
  private isAdminEditingOthersCourse(user: RequestUser, course: CourseAccess): boolean {
    return user.role === "ADMIN" && !!course && course.instructorId !== user.id;
  }

  /** Field-level "what changed" for the course-details form: compares the
   *  submitted input against the row fetched by `assertCourseAccess` just
   *  before the write. Cheap because that row is already in hand — no extra
   *  query — and it naturally comes out empty (no notification) if an admin
   *  opens the editor and saves without changing anything, since the form
   *  always submits the full field set. */
  private diffCourseFields(prior: CourseAccess, input: UpdateCourseInput): string[] {
    if (!prior) return [];
    const changed: string[] = [];
    for (const [key, label] of Object.entries(COURSE_FIELD_LABELS)) {
      if (!(key in input)) continue;
      const next = (input as Record<string, unknown>)[key];
      const before = (prior as unknown as Record<string, unknown>)[key];
      if (key === "pageContent") {
        const normalize = (value: unknown) => coursePageContentSchema.parse(value ?? {});
        if (JSON.stringify(normalize(next)) !== JSON.stringify(normalize(before))) changed.push(label);
      } else if (JSON.stringify(next) !== JSON.stringify(before)) changed.push(label);
    }
    return changed;
  }

  private sectionChanged(
    prior: Awaited<ReturnType<AuthoringRepository["findSectionForDiff"]>>,
    input: SectionInput,
  ): boolean {
    if (!prior) return false;
    return prior.title !== input.title || (input.order !== undefined && prior.order !== input.order);
  }

  private lessonChanged(
    prior: Awaited<ReturnType<AuthoringRepository["findLessonForDiff"]>>,
    input: LessonInput,
  ): boolean {
    if (!prior) return false;
    return (
      prior.title !== input.title ||
      prior.type !== input.type ||
      prior.durationSec !== input.durationSec ||
      prior.preview !== input.preview ||
      (input.order !== undefined && prior.order !== input.order) ||
      (input.articleContent !== undefined && prior.articleContent !== (input.articleContent ?? null)) ||
      (input.cfVideoUid !== undefined && prior.cfVideoUid !== (input.cfVideoUid ?? null))
    );
  }

  private notifyInstructorOfAdminChange(
    course: Pick<NonNullable<CourseAccess>, "instructorId" | "title"> | null,
    courseId: string,
    summary: string,
    href = `/instructor/courses/${courseId}/edit`,
  ): void {
    if (!course) return;
    void this.notifications
      .notify({
        userId: course.instructorId,
        event: "COURSE_UPDATED_BY_ADMIN",
        title: "Course updated by admin",
        body: `An admin ${summary} on "${course.title}".`,
        href,
        skipEmail: true,
      })
      .catch(() => undefined);
  }

  /** Organization courses skip GRS review, so publishing is the moment
   *  everyone else hears about them: platform admins (oversight) always, and
   *  — when the course newly goes live — the org's members, who can now take
   *  it. Runs after the publish committed; failures never undo the publish. */
  private notifyOrgCoursePublished(
    courseId: string,
    publisherId: string,
    kind: "published" | "updated",
  ): void {
    void (async () => {
      const course = await this.prisma.course.findUnique({
        where: { id: courseId },
        select: {
          title: true,
          ownerOrg: {
            select: {
              name: true,
              slug: true,
              members: {
                where: { removedAt: null, userId: { not: null } },
                select: { userId: true, role: true },
              },
            },
          },
        },
      });
      const org = course?.ownerOrg;
      if (!course || !org) return;

      await this.notifications.notifyAdmins({
        event: "ORG_COURSE_PUBLISHED",
        title: kind === "published" ? "Organization course published" : "Organization course updated",
        body:
          kind === "published"
            ? `${org.name} published "${course.title}" to its learners.`
            : `${org.name} published changes to "${course.title}".`,
        href: "/admin/courses",
      });

      if (kind !== "published") return;
      const notified = new Set<string>([publisherId]);
      for (const member of org.members) {
        if (!member.userId || notified.has(member.userId)) continue;
        notified.add(member.userId);
        await this.notifications.notify({
          userId: member.userId,
          event: "ORG_COURSE_PUBLISHED",
          title: "New course available",
          body: `${org.name} published "${course.title}". It's now in your team courses.`,
          href: member.role !== "MEMBER" ? `/org/${org.slug}/courses` : "/dashboard/team",
        });
      }
    })().catch(() => undefined);
  }

  private async courseIdOfSection(sectionId: string): Promise<string> {
    const s = await this.repo.findSectionCourseId(sectionId);
    if (!s) throw new NotFoundException("Section not found");
    return s.courseId;
  }

  private async courseIdOfLesson(lessonId: string): Promise<string> {
    const l = await this.repo.findLessonCourseId(lessonId);
    if (!l) throw new NotFoundException("Lesson not found");
    return l.section.courseId;
  }

  private async uniqueSlug(base: string): Promise<string> {
    let slug = base || "course";
    let n = 1;
    while (await this.repo.findCourseBySlug(slug)) {
      slug = `${base}-${n++}`;
    }
    return slug;
  }

  private async detail(id: string) {
    const row = await this.repo.findCourseDetailOrThrow(id);
    const detail = toCourseDetail(row, {
      includeArticleContent: true,
      includeLessonResources: true,
      includeCourseResources: true,
    });
    // The builder shows each video's real processing state (and keeps
    // checking it) after a reload, instead of guessing.
    const uidByLesson = new Map<string, string>();
    for (const section of row.sections) {
      for (const lesson of section.lessons) {
        if (lesson.cfVideoUid) uidByLesson.set(lesson.id, lesson.cfVideoUid);
      }
    }
    if (uidByLesson.size > 0) {
      const statuses = await this.media.lessonVideoStatuses([...uidByLesson.values()]);
      for (const section of detail.sections ?? []) {
        for (const lesson of section.lessons) {
          const uid = uidByLesson.get(lesson.id);
          lesson.video = uid ? statuses.get(uid) ?? null : null;
        }
      }
    }
    // Owner builder needs working download links to preview attachments,
    // same as the enrolled learner view — sign every uploaded resource.
    return signCourseResourceUrls(detail, this.storage);
  }

  /** Owner-gated detail so the course builder can edit drafts. */
  async ownerDetail(user: RequestUser, id: string) {
    await this.assertCourseAccess(id, user);
    return this.detail(id);
  }

  // ── isolated revisions for organization-assigned live courses ───────────
  private isRevisionCourse(course: { revisionOfId?: string | null }): boolean {
    return !!course.revisionOfId;
  }

  private async cloneCourseForRevision(sourceId: string, instructorId: string) {
    const source = await this.prisma.course.findUnique({
      where: { id: sourceId },
      include: {
        sections: {
          where: { archivedAt: null },
          orderBy: { order: "asc" },
          include: {
            lessons: {
              where: { archivedAt: null },
              orderBy: { order: "asc" },
              include: {
                quiz: {
                  include: {
                    questions: { orderBy: { order: "asc" }, include: { options: { orderBy: { order: "asc" } }, group: true } },
                    groups: { orderBy: { order: "asc" }, include: { questions: { orderBy: { order: "asc" }, include: { options: { orderBy: { order: "asc" } } } } } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!source) throw new NotFoundException("Course not found");
    const slug = await this.uniqueSlug(`${source.slug}-revision`);
    return this.prisma.$transaction(async (tx) => {
      const revision = await tx.course.create({
        data: {
          courseNumber: `REV-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`,
          slug,
          title: source.title,
          subtitle: source.subtitle,
          description: source.description,
          category: source.category,
          isoStandard: source.isoStandard,
          certifiedBy: source.certifiedBy,
          certifiedFor: source.certifiedFor,
          level: source.level,
          thumbnail: source.thumbnail,
          instructorId,
          basePriceCents: source.basePriceCents,
          originalPriceCents: source.originalPriceCents,
          language: source.language,
          status: "DRAFT",
          visibility: source.visibility,
          whatYouLearn: source.whatYouLearn,
          requirements: source.requirements,
          pageContent: source.pageContent as Prisma.InputJsonValue,
          revisionOfId: source.id,
        },
      });
      for (const section of source.sections) {
        const copiedSection = await tx.section.create({
          data: { courseId: revision.id, title: section.title, order: section.order, sourceSectionId: section.id },
        });
        for (const lesson of section.lessons) {
          await tx.lesson.create({
            data: {
              sectionId: copiedSection.id,
              title: lesson.title,
              durationSec: lesson.durationSec,
              type: lesson.type,
              preview: lesson.preview,
              order: lesson.order,
              articleContent: lesson.articleContent,
              resources: lesson.resources as Prisma.InputJsonValue,
              cfVideoUid: lesson.cfVideoUid,
              pptxStorageKey: lesson.pptxStorageKey,
              pptxName: lesson.pptxName,
              pptxSizeLabel: lesson.pptxSizeLabel,
              pptxDurationSec: lesson.pptxDurationSec,
              sourceLessonId: lesson.id,
              ...(lesson.quiz
                ? {
                    quiz: {
                      create: {
                        passScore: lesson.quiz.passScore,
                        questions: {
                          create: lesson.quiz.questions.map((question) => ({
                            scenario: question.scenario,
                            questionType: question.questionType,
                            marks: question.marks,
                            wordLimitMin: question.wordLimitMin,
                            wordLimitMax: question.wordLimitMax,
                            modelAnswer: question.modelAnswer,
                            gradingRubric: question.gradingRubric,
                            prompt: question.prompt,
                            explanation: question.explanation,
                            order: question.order,
                            options: { create: question.options.map((option) => ({ text: option.text, isCorrect: option.isCorrect, order: option.order })) },
                          })),
                        },
                      },
                    },
                  }
                : {}),
            },
          });
        }
      }
      return revision;
    });
  }

  async ensureCourseRevision(user: RequestUser, courseId: string) {
    const course = await this.assertCourseAccess(courseId, user);
    if (user.role === "ADMIN" || course.status !== "PUBLISHED") {
      return { courseId, isRevision: false as const, request: null };
    }
    // An organization's team shares one working copy; otherwise two people
    // editing the same live course would overwrite each other on submit.
    const mine = course.ownerOrgId ? {} : { instructorId: user.id };
    const pending = await this.prisma.courseRevisionRequest.findFirst({
      where: { courseId, ...mine, status: "PENDING" },
      select: { revisionCourseId: true, id: true, status: true },
    });
    if (pending) return { courseId: pending.revisionCourseId, isRevision: true as const, request: pending };
    const draft = await this.prisma.course.findFirst({
      where: { revisionOfId: courseId, ...mine, editRequest: null },
      orderBy: { updatedAt: "desc" },
      select: { id: true },
    });
    const revision = draft ?? (await this.cloneCourseForRevision(courseId, user.id));
    return { courseId: revision.id, isRevision: true as const, request: null };
  }

  async submitCourseRevision(user: RequestUser, revisionCourseId: string) {
    const revision = await this.prisma.course.findUnique({
      where: { id: revisionCourseId },
      select: {
        id: true,
        revisionOfId: true,
        instructorId: true,
        status: true,
        category: true,
        instructor: { select: { name: true } },
        revisionOf: { select: { title: true, ownerOrgId: true } },
      },
    });
    if (!revision?.revisionOfId || !revision.revisionOf)
      throw new BadRequestException("This course is not an editable revision");
    const liveCourseId = revision.revisionOfId;
    const liveCourseTitle = revision.revisionOf.title;
    if (!(await canAuthorCourse(this.prisma, user, revision)))
      throw new ForbiddenException("Not your course revision");
    const existing = await this.prisma.courseRevisionRequest.findFirst({
      where: { revisionCourseId, status: "PENDING" },
    });
    if (existing) return this.detail(revisionCourseId);

    // Organization courses need no GRS review: the org admin's changes go
    // live as soon as they submit them (same apply step as an approval).
    const ownerOrgId = revision.revisionOf.ownerOrgId;
    const selfPublish = user.role === "ORG_ADMIN" && !!ownerOrgId;
    if (selfPublish) {
      const org = await this.authoringOrg(user, ownerOrgId);
      if (org.id !== ownerOrgId) throw new ForbiddenException("Not your organization's course");
    }

    await this.validateStatusChange(
      user,
      { category: revision.category, status: revision.status },
      revisionCourseId,
      "REVIEW",
    );

    const requestId = await this.prisma.$transaction(async (tx) => {
      await tx.course.update({
        where: { id: revisionCourseId },
        data: { status: "REVIEW" },
      });
      const request = await tx.courseRevisionRequest.create({
        data: {
          courseId: liveCourseId,
          revisionCourseId,
          instructorId: revision.instructorId,
        },
      });
      if (selfPublish) return request.id;
      await this.notifications.notifyAdmins(
        {
          event: "COURSE_REVISION_REQUESTED",
          title: "Course changes need review",
          body: revision.instructor.name + " submitted changes to course " + liveCourseTitle + " for review.",
          href: "/admin/courses?tab=revision-requests",
          skipEmail: true,
        },
        tx,
      );
      return null;
    });
    if (selfPublish && requestId) {
      try {
        await this.approveCourseRevision(user, requestId);
      } catch (err) {
        // Couldn't go live (e.g. a duplicate title): withdraw the request so
        // the revision is editable again instead of stuck "pending review".
        await this.prisma.$transaction([
          this.prisma.courseRevisionRequest.delete({ where: { id: requestId } }),
          this.prisma.course.update({ where: { id: revisionCourseId }, data: { status: "DRAFT" } }),
        ]);
        throw err;
      }
      this.notifyOrgCoursePublished(liveCourseId, user.id, "updated");
    }
    return this.detail(revisionCourseId);
  }

  private toRevisionRequestDto(row: {
    id: string; courseId: string; revisionCourseId: string; instructorId: string; status: "PENDING" | "APPROVED" | "REJECTED"; requestedAt: Date; reviewedAt: Date | null; reviewedBy: string | null; reviewNote: string | null; course: { title: string }; instructor: { name: string };
  }): CourseRevisionRequestDto {
    return { id: row.id, courseId: row.courseId, revisionCourseId: row.revisionCourseId, courseTitle: row.course.title, instructorId: row.instructorId, instructorName: row.instructor.name, status: row.status, requestedAt: row.requestedAt.toISOString(), reviewedAt: row.reviewedAt?.toISOString() ?? null, reviewedBy: row.reviewedBy, reviewNote: row.reviewNote };
  }
  async listCourseRevisionRequests(query: { status?: "PENDING" | "APPROVED" | "REJECTED" }) {
    const rows = await this.prisma.courseRevisionRequest.findMany({
      where: query.status ? { status: query.status } : undefined,
      include: { course: { select: { title: true } }, instructor: { select: { name: true } } },
      orderBy: { requestedAt: "desc" },
    });
    return rows.map((row) => this.toRevisionRequestDto(row));
  }

  async approveCourseRevision(admin: RequestUser, requestId: string) {
    const request = await this.prisma.courseRevisionRequest.findUnique({
      where: { id: requestId },
      include: {
        course: true,
        revisionCourse: {
          include: {
            sections: {
              where: { archivedAt: null },
              orderBy: { order: "asc" },
              include: {
                lessons: {
                  where: { archivedAt: null },
                  orderBy: { order: "asc" },
                  include: {
                    quiz: {
                      include: {
                        questions: {
                          include: { options: true },
                        },
                        groups: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!request) throw new NotFoundException("Revision request not found");
    if (request.status !== "PENDING")
      throw new BadRequestException("This revision request has already been reviewed");

    await this.validateStatusChange(
      admin,
      {
        category: request.revisionCourse.category,
        status: request.revisionCourse.status,
      },
      request.revisionCourseId,
      "PUBLISHED",
    );
    await this.assertUniqueCourseTitle(
      request.course.instructorId,
      request.revisionCourse.title,
      request.courseId,
      request.course.ownerOrgId,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.course.update({
        where: { id: request.courseId },
        data: {
          title: request.revisionCourse.title,
          subtitle: request.revisionCourse.subtitle,
          description: request.revisionCourse.description,
          category: request.revisionCourse.category,
          isoStandard: request.revisionCourse.isoStandard,
          certifiedBy: request.revisionCourse.certifiedBy,
          certifiedFor: request.revisionCourse.certifiedFor,
          level: request.revisionCourse.level,
          thumbnail: request.revisionCourse.thumbnail,
          basePriceCents: request.revisionCourse.basePriceCents,
          originalPriceCents: request.revisionCourse.originalPriceCents,
          language: request.revisionCourse.language,
          whatYouLearn: request.revisionCourse.whatYouLearn,
          requirements: request.revisionCourse.requirements,
          pageContent: request.revisionCourse.pageContent as Prisma.InputJsonValue,
        },
      });

      // Track the actual live IDs retained by this revision. Source IDs alone
      // omit newly added sections/lessons, which previously caused those new
      // records to be archived at the end of the approval transaction.
      const retainedSectionIds = new Set<string>();
      const retainedLessonIds = new Set<string>();

      for (const revisionSection of request.revisionCourse.sections) {
        const liveSection = revisionSection.sourceSectionId
          ? await tx.section.findFirst({
              where: {
                id: revisionSection.sourceSectionId,
                courseId: request.courseId,
              },
            })
          : null;
        const targetSection = liveSection
          ? await tx.section.update({
              where: { id: liveSection.id },
              data: {
                title: revisionSection.title,
                order: revisionSection.order,
                archivedAt: null,
              },
            })
          : await tx.section.create({
              data: {
                courseId: request.courseId,
                title: revisionSection.title,
                order: revisionSection.order,
              },
            });
        retainedSectionIds.add(targetSection.id);

        for (const revisionLesson of revisionSection.lessons) {
          const liveLesson = revisionLesson.sourceLessonId
            ? await tx.lesson.findFirst({
                where: {
                  id: revisionLesson.sourceLessonId,
                  section: { courseId: request.courseId },
                },
              })
            : null;
          const lessonData = {
            title: revisionLesson.title,
            durationSec: revisionLesson.durationSec,
            type: revisionLesson.type,
            preview: revisionLesson.preview,
            order: revisionLesson.order,
            articleContent: revisionLesson.articleContent,
            resources: revisionLesson.resources as Prisma.InputJsonValue,
            cfVideoUid: revisionLesson.cfVideoUid,
            pptxStorageKey: revisionLesson.pptxStorageKey,
            pptxName: revisionLesson.pptxName,
            pptxSizeLabel: revisionLesson.pptxSizeLabel,
            pptxDurationSec: revisionLesson.pptxDurationSec,
            archivedAt: null,
          };
          const targetLesson = liveLesson
            ? await tx.lesson.update({
                where: { id: liveLesson.id },
                data: lessonData,
              })
            : await tx.lesson.create({
                data: { ...lessonData, sectionId: targetSection.id },
              });
          retainedLessonIds.add(targetLesson.id);

          if (revisionLesson.quiz) {
            const quiz = await tx.quiz.upsert({
              where: { lessonId: targetLesson.id },
              update: { passScore: revisionLesson.quiz.passScore },
              create: {
                lessonId: targetLesson.id,
                passScore: revisionLesson.quiz.passScore,
              },
            });
            // Keep live questions (and the students' written answers that
            // hang off them) by updating them in place. Deleting and
            // re-creating every question cascaded away all written answers.
            const liveQuestions = await tx.quizQuestion.findMany({
              where: { quizId: quiz.id },
              orderBy: { order: "asc" },
              select: { id: true, prompt: true, questionType: true },
            });
            const matchedLiveIds = matchRevisionQuestions(
              liveQuestions,
              revisionLesson.quiz.questions,
            );
            await tx.quizGroup.deleteMany({ where: { quizId: quiz.id } });
            const groupIds = new Map<string, string>();
            for (const group of revisionLesson.quiz.groups) {
              const createdGroup = await tx.quizGroup.create({
                data: {
                  quizId: quiz.id,
                  label: group.label,
                  title: group.title,
                  scenario: group.scenario,
                  marks: group.marks,
                  order: group.order,
                },
              });
              groupIds.set(group.id, createdGroup.id);
            }
            for (const [index, question] of revisionLesson.quiz.questions.entries()) {
              const questionData = {
                groupId:
                  question.groupId && groupIds.has(question.groupId)
                    ? groupIds.get(question.groupId)!
                    : null,
                scenario: question.scenario,
                questionType: question.questionType,
                marks: question.marks,
                wordLimitMin: question.wordLimitMin,
                wordLimitMax: question.wordLimitMax,
                modelAnswer: question.modelAnswer,
                gradingRubric: question.gradingRubric,
                prompt: question.prompt,
                explanation: question.explanation,
                order: question.order,
              };
              const optionRows = question.options.map((option) => ({
                text: option.text,
                isCorrect: option.isCorrect,
                order: option.order,
              }));
              const liveId = matchedLiveIds[index];
              if (liveId) {
                await tx.quizQuestion.update({ where: { id: liveId }, data: questionData });
                await tx.quizOption.deleteMany({ where: { questionId: liveId } });
                await tx.quizOption.createMany({
                  data: optionRows.map((o) => ({ ...o, questionId: liveId })),
                });
                continue;
              }
              await tx.quizQuestion.create({
                data: {
                  quizId: quiz.id,
                  ...(question.groupId && groupIds.has(question.groupId)
                    ? { groupId: groupIds.get(question.groupId) }
                    : {}),
                  scenario: question.scenario,
                  questionType: question.questionType,
                  marks: question.marks,
                  wordLimitMin: question.wordLimitMin,
                  wordLimitMax: question.wordLimitMax,
                  modelAnswer: question.modelAnswer,
                  gradingRubric: question.gradingRubric,
                  prompt: question.prompt,
                  explanation: question.explanation,
                  order: question.order,
                  options: {
                    create: question.options.map((option) => ({
                      text: option.text,
                      isCorrect: option.isCorrect,
                      order: option.order,
                    })),
                  },
                },
              });
            }
            const keptIds = new Set(matchedLiveIds.filter(Boolean));
            const removedIds = liveQuestions.map((q) => q.id).filter((id) => !keptIds.has(id));
            if (removedIds.length > 0) {
              await tx.quizQuestion.deleteMany({ where: { id: { in: removedIds } } });
            }
          } else {
            await tx.quiz.deleteMany({ where: { lessonId: targetLesson.id } });
          }
        }
      }

      const liveSections = await tx.section.findMany({
        where: { courseId: request.courseId },
        include: { lessons: { select: { id: true } } },
      });
      for (const liveSection of liveSections) {
        if (!retainedSectionIds.has(liveSection.id)) {
          await tx.section.update({
            where: { id: liveSection.id },
            data: { archivedAt: new Date() },
          });
          await tx.lesson.updateMany({
            where: { sectionId: liveSection.id, archivedAt: null },
            data: { archivedAt: new Date() },
          });
          continue;
        }
        const removedLessonIds = liveSection.lessons
          .map((lesson) => lesson.id)
          .filter((id) => !retainedLessonIds.has(id));
        if (removedLessonIds.length > 0) {
          await tx.lesson.updateMany({
            where: { id: { in: removedLessonIds }, archivedAt: null },
            data: { archivedAt: new Date() },
          });
        }
      }

      await tx.course.update({
        where: { id: request.courseId },
        data: {
          status: "PUBLISHED",
          publishedAt: request.course.publishedAt ?? new Date(),
        },
      });
      await tx.courseRevisionRequest.update({
        where: { id: request.id },
        data: {
          status: "APPROVED",
          reviewedAt: new Date(),
          reviewedBy: admin.id,
        },
      });
    });

    // An organization's team publishing its own changes also lands here; no
    // GRS admin approved anything then.
    if (admin.role === "ADMIN")
      this.notifyInstructorOfAdminChange(request.course, request.courseId, "approved the requested course changes");
    return { ok: true as const };
  }
  async rejectCourseRevision(admin: RequestUser, requestId: string, note?: string) {
    const request = await this.prisma.courseRevisionRequest.findUnique({ where: { id: requestId }, include: { course: true } });
    if (!request) throw new NotFoundException("Revision request not found");
    if (request.status !== "PENDING") throw new BadRequestException("This revision request has already been reviewed");
    await this.prisma.courseRevisionRequest.update({ where: { id: requestId }, data: { status: "REJECTED", reviewedAt: new Date(), reviewedBy: admin.id, reviewNote: note?.trim() || null } });
    this.notifyInstructorOfAdminChange(request.course, request.courseId, "rejected the requested course changes");
    return { ok: true as const };
  }
  // ── courses ────────────────────────────────────────────────────────────
  private async assertUniqueCourseTitle(
    instructorId: string,
    title: string,
    excludeCourseId?: string,
    ownerOrgId?: string | null,
  ): Promise<void> {
    const duplicate = await this.repo.findCourseByInstructorAndTitle(
      instructorId,
      title,
      excludeCourseId,
      ownerOrgId,
    );
    if (duplicate) {
      throw new ConflictException(
        `${ownerOrgId ? "Your organization already has" : "You already have"} a course with this name. Choose a different course name.`,
      );
    }
  }
  /** `orgSlug`: the organization portal the course is created from. */
  async create(user: RequestUser, input: CreateCourseInput, orgSlug?: string) {
    const org = user.role === "ORG_ADMIN" ? await this.authoringOrg(user, orgSlug) : null;
    // Suspended (grace period): existing courses can be edited, no new ones.
    if (org?.status === "SUSPENDED") throw new ForbiddenException(ORG_SUSPENDED_GROWTH_MESSAGE);
    const ownerOrgId = org?.id;
    await this.assertUniqueCourseTitle(user.id, input.title, undefined, ownerOrgId);
    const category = await this.categories.ensureForAuthor(input.category, user);
    const slug = await this.uniqueSlug(input.slug ?? slugify(input.title));
    const course = await this.prisma.$transaction(async (tx) => {
      if (org) {
        // Count under the org row lock so two parallel creates can't both
        // take the last course slot.
        await lockOrg(tx, org.id);
        const { courses } = (await orgCourseUsage(tx, [org.id])).get(org.id)!;
        if (courses >= org.courseLimit)
          throw new BadRequestException(
            `Your organization has reached its plan's course limit (${org.courseLimit}). Upgrade your plan to add more.`,
          );
      }
      return this.repo.createCourse({
      courseNumber: `CRS-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`,
      slug,
      title: input.title,
      subtitle: input.subtitle,
      description: input.description,
      category,
      isoStandard: input.isoStandard,
      certifiedBy: input.certifiedBy,
      certifiedFor: input.certifiedFor,
      level: input.level,
      thumbnail: input.thumbnail,
      language: input.language,
      basePriceCents: input.basePriceCents,
      originalPriceCents: input.originalPriceCents ?? null,
      whatYouLearn: input.whatYouLearn,
      requirements: input.requirements,
      pageContent: input.pageContent ?? {},
      instructor: { connect: { id: user.id } },
      // Organization courses are private to their organization, always.
      ...(ownerOrgId ? { ownerOrg: { connect: { id: ownerOrgId } }, visibility: "PRIVATE" as const } : {}),
      status: "DRAFT",
    }, tx);
    });
    return this.detail(course.id);
  }

  async update(user: RequestUser, id: string, input: UpdateCourseInput) {
    const course = await this.assertCourseWritable(id, user);
    if (input.visibility !== undefined) {
      // Which orgs a course is assigned to is a platform-admin distribution
      // decision (see OrganizationsService.assertPlatformAdmin) — visibility
      // gets the same restriction, for the same reason: a customer's own
      // instructor shouldn't be able to pull a course out of (or into) the
      // public catalog unilaterally.
      if (user.role !== "ADMIN")
        throw new ForbiddenException(
          "Course visibility is managed by GRS Learning — contact support",
        );
      if (course.ownerOrgId && input.visibility !== "PRIVATE")
        throw new BadRequestException("Organization courses are always private to their organization");
      if (input.visibility === "PRIVATE" && course.status !== "PUBLISHED")
        throw new BadRequestException("Publish this course before making it private");
      if (input.visibility === "PUBLIC" && (await this.repo.countOrgAssignments(id)) > 0)
        throw new BadRequestException(
          "Unassign this course from its organization(s) before making it public",
        );
    }
    if (input.title !== undefined && !course.revisionOfId)
      await this.assertUniqueCourseTitle(course.instructorId, input.title, id, course.ownerOrgId);
    const category = input.category
      ? await this.categories.ensureForAuthor(input.category, user)
      : undefined;
    const changedFields = this.isAdminEditingOthersCourse(user, course)
      ? this.diffCourseFields(course, input)
      : [];
    await this.repo.updateCourse(id, {
      ...input,
      ...(category ? { category } : {}),
      originalPriceCents: input.originalPriceCents ?? undefined,
    });
    if (changedFields.length) {
      this.notifyInstructorOfAdminChange(course, id, `updated the ${changedFields.join(", ")}`);
    }
    return this.detail(id);
  }

  async setStatus(user: RequestUser, id: string, input: CourseStatusInput) {
    const course = await this.assertCourseWritable(id, user);
    await this.validateStatusChange(user, course, id, input.status);
    // Check prior state BEFORE update to detect first publish.
    const prior = await this.repo.findCoursePriorStatus(id);
    const isFirstPublish = input.status === "PUBLISHED" && !prior?.publishedAt;
    await this.repo.setCourseStatusWithInstructorBump(
      id,
      input.status,
      input.status === "PUBLISHED" || (course.status === "PUBLISHED" && !prior?.publishedAt)
        ? new Date()
        : undefined,
      isFirstPublish,
      prior?.instructorId,
      course.ownerOrgId,
    );
    if (this.isAdminEditingOthersCourse(user, course) && input.status !== course.status) {
      this.notifyInstructorOfAdminChange(course, id, `changed the status to ${input.status}`);
    }
    if (course.ownerOrgId && input.status === "PUBLISHED" && course.status !== "PUBLISHED") {
      this.notifyOrgCoursePublished(id, user.id, "published");
    }
    return this.detail(id);
  }

  async archive(user: RequestUser, id: string, reason: string) {
    const course = await this.assertCourseAccess(id, user);
    if (user.role !== "ADMIN") throw new ForbiddenException("Only admins can archive courses");
    if (course.status !== "PUBLISHED")
      throw new BadRequestException("Only published courses can be archived");
    if (course.archivedAt) return this.detail(id);
    await this.repo.setCourseArchivedAt(id, new Date());
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, id, `archived the course — reason: ${reason}`);
    }
    return this.detail(id);
  }

  async restoreArchived(user: RequestUser, id: string) {
    const course = await this.assertCourseAccess(id, user);
    if (user.role !== "ADMIN") throw new ForbiddenException("Only admins can restore courses");
    if (course.status !== "PUBLISHED")
      throw new BadRequestException("Publish this course before restoring it to the catalog");
    if (!course.archivedAt) return this.detail(id);
    await this.repo.setCourseArchivedAt(id, null);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, id, "restored the course to the catalog");
    }
    return this.detail(id);
  }

  async deletionEligibility(user: RequestUser, id: string) {
    await this.assertCourseAccess(id, user);
    const impact = await this.repo.courseDeletionImpact(id);
    return { canDelete: Object.values(impact).every((count) => count === 0), ...impact };
  }

  /** Validate without changing data so the builder can fail before saving fields. */
  async validateStatus(user: RequestUser, id: string, input: CourseStatusInput) {
    const course = await this.assertCourseWritable(id, user);
    await this.validateStatusChange(user, course, id, input.status);
    return { ok: true as const };
  }

  private async validateStatusChange(
    user: RequestUser,
    course: { category: string; status: string; archivedAt?: Date | null; revisionOfId?: string | null; ownerOrgId?: string | null },
    id: string,
    status: CourseStatusInput["status"],
  ) {
    // An organization admin publishes their organization's own courses
    // directly — no GRS review. The course stays private to that org.
    const orgSelfPublish = user.role === "ORG_ADMIN" && !!course.ownerOrgId;
    if (orgSelfPublish) {
      const org = await this.authoringOrg(user, course.ownerOrgId);
      if (org.id !== course.ownerOrgId) throw new ForbiddenException("Not your organization's course");
    }
    if (course.archivedAt && status !== course.status)
      throw new BadRequestException("Restore this archived course before changing its publication status");
    if (course.status === "PUBLISHED" && status === "DRAFT") {
      const { orders, enrollments, certificates } = await this.repo.courseDeletionImpact(id);
      if (orders || enrollments || certificates)
        throw new BadRequestException("This course has orders or learners. Archive it to stop new sales while keeping existing student access.");
    }
    if (course.revisionOfId && status === "PUBLISHED") {
      throw new BadRequestException("Approve this revision request instead of publishing the private copy");
    }

    // Drafts owned by an instructor must go through instructor review before
    // an admin can approve them. An admin-created course is owned by that
    // admin, so the admin must be able to publish it directly.
    const isAdminOwnedCourse =
      user.role === "ADMIN" &&
      (course as CourseAccessWithOwner).instructorId === user.id;
    if (
      user.role === "ADMIN" &&
      !isAdminOwnedCourse &&
      course.status === "DRAFT" &&
      status !== "DRAFT"
    ) {
      throw new BadRequestException(
        "The instructor must submit this course for review before admin approval",
      );
    }

    // Publishing is only valid after the instructor has submitted the course
    // for review. Re-publishing an already published course remains allowed.
    if (
      status === "PUBLISHED" &&
      !isAdminOwnedCourse &&
      !orgSelfPublish &&
      course.status !== "REVIEW" &&
      course.status !== "PUBLISHED"
    ) {
      throw new BadRequestException(
        "The instructor must submit this course for review before it can be published",
      );
    }

    if (status === "REVIEW" || (orgSelfPublish && status === "PUBLISHED" && course.status !== "PUBLISHED"))
      await this.assertOrgMinutes(user, id);
    if (status === "REVIEW" || status === "PUBLISHED") {
      if (status === "PUBLISHED") await this.categories.assertActive(course.category);
      const lessons = await this.repo.findLessonsForPublishValidation(id);
      if (lessons.length === 0)
        throw new BadRequestException("Add at least one lesson before submitting this course");
      await this.assertOrgVideosReady(user, lessons);

      const incomplete = lessons.filter((lesson) => {
        const hasResource = parseLessonResources(lesson.resources).length > 0;
        if (lesson.type === "VIDEO") return !lesson.cfVideoUid;
        if (lesson.type === "QUIZ") {
          return !lesson.quiz?.questions.some(
            (question) =>
              question.prompt.trim().length > 0 &&
              (question.questionType === "WRITTEN" || (
                question.options.filter((option) => option.text.trim()).length >= 2 &&
                question.options.some((option) => option.text.trim() && option.isCorrect)
              )),
          );
        }
        return !(lesson.articleContent?.trim() || hasResource);
      });
      if (incomplete.length > 0)
        throw new BadRequestException(
          `Complete all lessons before submitting. ${incomplete.length} lesson${incomplete.length === 1 ? "" : "s"} still needs content. First: ${incomplete[0].section?.title ?? "Section"} → ${incomplete[0].title || "Untitled lesson"} (${incomplete[0].type === "VIDEO" ? "upload a video" : incomplete[0].type === "QUIZ" ? "add a valid quiz question" : "add article content or a resource"}).`,
        );
    }
    if (
      status !== "PUBLISHED" &&
      // The owning org's own assignment is removed with the unpublish.
      ((await this.repo.countOrgAssignments(id, course.ownerOrgId)) > 0 ||
        (await this.repo.countDeliveryPartnerAssignments(id)) > 0)
    )
      throw new BadRequestException(
        "Unassign this course from its organization(s) or delivery partner(s) before unpublishing it",
      );
  }

  async remove(user: RequestUser, id: string, reason: string) {
    const course = await this.assertCourseAccess(id, user);
    const eligibility = await this.deletionEligibility(user, id);
    if (!eligibility.canDelete)
      throw new BadRequestException("This course has historical records or assignments. Archive it instead to preserve them.");
    const videoLessons = await this.repo.findCfVideoUidsByCourse(id);
    // An admin deleting directly (rather than through the approval flow)
    // still resolves any pending instructor deletion request for this course
    // — otherwise it would sit PENDING forever pointing at a course that's
    // already gone. Same transaction as the delete itself: if deleteCourse
    // fails (e.g. the FK-restrict guard below), the request must stay PENDING
    // too, not get marked APPROVED for a deletion that never happened.
    const pendingRequest = await this.repo.findPendingDeletionRequest(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Course" WHERE "id" = ${id} FOR UPDATE`);
      const impact = await this.repo.courseDeletionImpact(id, tx);
      if (Object.values(impact).some((count) => count > 0))
        throw new BadRequestException("This course gained orders, learners or other historical records. Archive it instead.");
      if (pendingRequest) {
        await this.repo.updateDeletionRequest(
          pendingRequest.id,
          { status: "APPROVED", reviewedAt: new Date(), reviewedBy: user.id, reviewNote: reason },
          tx,
        );
      }
      await this.repo.deleteCourse(id, tx);
    });
    await this.releaseLessonVideoUids(videoLessons);
    if (this.isAdminEditingOthersCourse(user, course)) {
      // Unlike a field edit (notifyInstructorOfAdminChange, in-app only), a
      // deletion is significant enough to also email the instructor — and it
      // always carries the admin's reason, not just "deleted your course".
      void this.notifications
        .notify({
          userId: course.instructorId,
          event: "COURSE_DELETED_BY_ADMIN",
          title: "Course deleted by admin",
          body: `An admin deleted your course "${course.title}" — reason: ${reason}`,
          // The edit page is gone along with the course — send the instructor
          // to their course list instead of a link that would 404.
          href: "/instructor/courses",
        })
        .catch(() => undefined);
    }
    return { ok: true as const };
  }

  // ── course deletion requests (instructor-initiated, admin-approved) ─────
  // Deleting a course can strand enrolled students and revenue, so an
  // instructor can only ever request it — the course itself is only removed
  // once an admin approves. Direct admin deletion uses the same history guard.
  private toDeletionRequestDto(
    row: {
      id: string;
      courseId: string | null;
      courseTitle: string;
      instructorId: string;
      instructor: { name: string };
      reason: string;
      status: "PENDING" | "APPROVED" | "REJECTED";
      requestedAt: Date;
      reviewedAt: Date | null;
      reviewedBy: string | null;
      reviewNote: string | null;
    },
    enrollmentCount = 0,
  ): CourseDeletionRequestDto {
    return {
      id: row.id,
      courseId: row.courseId,
      courseTitle: row.courseTitle,
      instructorId: row.instructorId,
      instructorName: row.instructor.name,
      reason: row.reason,
      status: row.status,
      requestedAt: row.requestedAt.toISOString(),
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      reviewedBy: row.reviewedBy,
      reviewNote: row.reviewNote,
      enrollmentCount,
    };
  }

  /** Keep every learner and financial record. An admin can archive a course
   *  with history; permanent deletion is reserved for unused courses. */
  private async assertCourseDeletable(courseId: string, courseTitle: string): Promise<void> {
    const impact = await this.repo.courseDeletionImpact(courseId);
    if (impact.enrollments > 0)
      throw new BadRequestException(
        `"${courseTitle}" has ${impact.enrollments} enrolled student${impact.enrollments === 1 ? "" : "s"}. Archive it to preserve progress and certificates.`,
      );
    if (impact.orders > 0)
      throw new BadRequestException(
        `"${courseTitle}" has ${impact.orders} order item${impact.orders === 1 ? "" : "s"}. Ask an admin to archive it and keep its order history.`,
      );
    if (Object.values(impact).some((count) => count > 0))
      throw new BadRequestException(`"${courseTitle}" has certificates, reviews or assignments. Ask an admin to archive it instead.`);
  }

  async requestDeletion(
    user: RequestUser,
    id: string,
    reason: string,
  ): Promise<CourseDeletionRequestDto> {
    const course = await this.assertCourseAccess(id, user);
    if (user.role === "ADMIN")
      throw new BadRequestException("Admins delete courses directly — see DELETE /courses/:id");
    // Team users edit an organization's courses, but only its owner deletes them.
    const orgId = owningOrgId(course);
    if (orgId && (await findOrgTeamMember(this.prisma, user.id, orgId))?.role !== "ADMIN")
      throw new ForbiddenException("Only the organization's owner can delete a course");
    const pending = await this.repo.findPendingDeletionRequest(id);
    if (pending) throw new BadRequestException("A deletion request for this course is already pending");
    await this.assertCourseDeletable(id, course.title);
    const created = await this.repo.createDeletionRequest({
      courseId: id,
      courseTitle: course.title,
      instructorId: user.id,
      reason,
    });
    void this.notifications
      .notifyAdmins({
        event: "COURSE_DELETION_REQUESTED",
        title: "Course deletion requested",
        body: `An instructor requested deletion of "${course.title}" — reason: ${reason}`,
        href: "/admin/courses?tab=deletion-requests",
      })
      .catch(() => undefined);
    // Re-fetch with the instructor include — createDeletionRequest's plain
    // .create() doesn't carry it, and the DTO mapper needs instructor.name.
    const request = await this.repo.findDeletionRequestById(created.id);
    const enrollmentCount = await this.repo.countEnrollments(id);
    return this.toDeletionRequestDto(request!, enrollmentCount);
  }

  /** Batches the enrollment-count lookup across a page of requests rather
   *  than one query per row. */
  private async toDeletionRequestDtos(
    rows: Parameters<typeof this.toDeletionRequestDto>[0][],
  ): Promise<CourseDeletionRequestDto[]> {
    const courseIds = rows.flatMap((r) => (r.courseId ? [r.courseId] : []));
    const counts = await this.repo.countEnrollmentsByCourseIds(courseIds);
    return rows.map((r) => this.toDeletionRequestDto(r, r.courseId ? (counts.get(r.courseId) ?? 0) : 0));
  }

  async myDeletionRequests(user: RequestUser): Promise<CourseDeletionRequestDto[]> {
    const [rows] = await this.repo.findDeletionRequestsPage(
      { instructorId: user.id },
      1,
      50,
    );
    return this.toDeletionRequestDtos(rows);
  }

  async listDeletionRequests(
    query: CourseDeletionRequestQuery,
  ): Promise<Paginated<CourseDeletionRequestDto>> {
    const where: Prisma.CourseDeletionRequestWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.q
        ? {
            OR: [
              { courseTitle: { contains: query.q, mode: "insensitive" } },
              { instructor: { name: { contains: query.q, mode: "insensitive" } } },
              { instructor: { email: { contains: query.q, mode: "insensitive" } } },
            ],
          }
        : {}),
    };
    const [rows, total] = await this.repo.findDeletionRequestsPage(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: await this.toDeletionRequestDtos(rows),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  async approveDeletionRequest(
    admin: RequestUser,
    id: string,
  ): Promise<CourseDeletionRequestDto> {
    const request = await this.repo.findDeletionRequestById(id);
    if (!request) throw new NotFoundException("Deletion request not found");
    if (request.status !== "PENDING")
      throw new BadRequestException("This request has already been reviewed");
    if (!request.courseId)
      throw new BadRequestException("The course no longer exists — reject this request instead");
    // Re-checked here, not just trusted from request time: an enrollment or
    // order can appear in the gap between the instructor's request and the
    // admin's approval. Same two conditions as requestDeletion, so a request
    // that was valid to create is (short of that race) still valid to
    // approve — see assertCourseDeletable.
    await this.assertCourseDeletable(request.courseId, request.courseTitle);
    const videoLessons = await this.repo.findCfVideoUidsByCourse(request.courseId);
    // One transaction: if deleteCourse still fails for some other reason
    // (e.g. a real order placed after the check above, a rare race), the
    // request must stay PENDING, not get marked APPROVED for a deletion that
    // never actually happened.
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Course" WHERE "id" = ${request.courseId!} FOR UPDATE`);
      const impact = await this.repo.courseDeletionImpact(request.courseId!, tx);
      if (Object.values(impact).some((count) => count > 0))
        throw new BadRequestException("This course gained historical records. Archive it instead.");
      const row = await this.repo.updateDeletionRequest(
        id,
        { status: "APPROVED", reviewedAt: new Date(), reviewedBy: admin.id },
        tx,
      );
      await this.repo.deleteCourse(request.courseId!, tx);
      return row;
    });
    await this.releaseLessonVideoUids(videoLessons);
    void this.notifications
      .notify({
        userId: request.instructorId,
        event: "COURSE_DELETION_REQUEST_APPROVED",
        title: "Course deletion approved",
        body: `Your request to delete "${request.courseTitle}" was approved — the course has been removed.`,
        href: "/instructor/courses",
      })
      .catch(() => undefined);
    return this.toDeletionRequestDto({ ...updated, instructor: request.instructor });
  }

  async rejectDeletionRequest(
    id: string,
    note: string,
  ): Promise<CourseDeletionRequestDto> {
    const request = await this.repo.findDeletionRequestById(id);
    if (!request) throw new NotFoundException("Deletion request not found");
    if (request.status !== "PENDING")
      throw new BadRequestException("This request has already been reviewed");
    const updated = await this.repo.updateDeletionRequest(id, {
      status: "REJECTED",
      reviewedAt: new Date(),
      reviewNote: note,
    });
    void this.notifications
      .notify({
        userId: request.instructorId,
        event: "COURSE_DELETION_REQUEST_REJECTED",
        title: "Course deletion rejected",
        body: `Your request to delete "${request.courseTitle}" was rejected — reason: ${note}`,
        href: "/instructor/courses",
      })
      .catch(() => undefined);
    return this.toDeletionRequestDto({ ...updated, instructor: request.instructor });
  }

  private async releaseLessonVideoUids(
    rows: { cfVideoUid: string | null }[],
  ): Promise<void> {
    const uids = [
      ...new Set(
        rows.map((row) => row.cfVideoUid).filter((uid): uid is string => !!uid),
      ),
    ];
    await Promise.all(uids.map((uid) => this.media.onCloudflareUidReleased(uid)));
  }

  /** An instructor's courses, or for an organization's team all of that
   *  organization's courses. */
  async myCourses(user: RequestUser, orgSlug?: string) {
    const org = user.role === "ORG_ADMIN" ? await findAuthoringOrg(this.prisma, user.id, orgSlug) : null;
    if (orgSlug && !org) throw new ForbiddenException("Not your organization");
    const rows = org
      ? await this.repo.findManyCoursesByOrg(org.id, user.id)
      : await this.repo.findManyCoursesByInstructor(user.id);
    // Organization courses beyond the plan's course limit (counted in creation
    // order, like EnrollmentRepository.isCourseOnHold) are on hold for learners.
    const held = new Set<string>();
    for (const orgId of new Set(rows.map((r) => r.ownerOrgId).filter((id): id is string => !!id))) {
      const org = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { courseLimit: true } });
      const ordered = await this.prisma.course.findMany({
        where: { ownerOrgId: orgId, revisionOfId: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true },
      });
      ordered.slice(org?.courseLimit ?? ordered.length).forEach((c) => held.add(c.id));
    }
    // Owners also get their own revenue figure (not part of the public summary).
    return rows.map((r) => ({ ...toCourseSummary(r), revenueCents: r.revenueCents, onHold: held.has(r.id) }));
  }

  // ── sections ───────────────────────────────────────────────────────────
  async addSection(user: RequestUser, courseId: string, input: SectionInput) {
    const course = await this.assertCourseWritable(courseId, user);
    const count = await this.repo.countSections(courseId);
    await this.repo.createSection({
      courseId,
      title: input.title,
      order: input.order ?? count,
    });
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "added a section");
    }
    return this.detail(courseId);
  }

  async updateSection(user: RequestUser, sectionId: string, input: SectionInput) {
    const courseId = await this.courseIdOfSection(sectionId);
    const course = await this.assertCourseWritable(courseId, user);
    const notifyAdminEdit = this.isAdminEditingOthersCourse(user, course);
    // The builder resends every section unconditionally on each Save — only
    // fetch the prior row (and only notify) when it's actually worth diffing.
    const prior = notifyAdminEdit ? await this.repo.findSectionForDiff(sectionId) : null;
    await this.repo.updateSection(sectionId, {
      title: input.title,
      order: input.order,
    });
    if (notifyAdminEdit && this.sectionChanged(prior, input)) {
      this.notifyInstructorOfAdminChange(course, courseId, "updated a section");
    }
    return this.detail(courseId);
  }

  async removeSection(user: RequestUser, sectionId: string) {
    const courseId = await this.courseIdOfSection(sectionId);
    const course = await this.assertCourseWritable(courseId, user);
    const videoLessons = await this.repo.findCfVideoUidsBySection(sectionId);
    await this.repo.deleteSection(sectionId);
    await this.releaseLessonVideoUids(videoLessons);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "removed a section");
    }
    return this.detail(courseId);
  }

  // ── lessons ────────────────────────────────────────────────────────────
  async addLesson(user: RequestUser, sectionId: string, input: LessonInput) {
    const courseId = await this.courseIdOfSection(sectionId);
    const course = await this.assertCourseWritable(courseId, user);
    // Only video lessons count toward the plan's course video minutes.
    if (input.type === "VIDEO" && input.durationSec > 0)
      await this.assertOrgMinutes(user, courseId, input.durationSec);
    if (input.cfVideoUid) {
      await this.media.assertAttachableUpload({
        uid: input.cfVideoUid,
        userId: user.id,
        courseId,
      });
    }
    const count = await this.repo.countLessons(sectionId);
    const lesson = await this.repo.createLesson({
      sectionId,
      title: input.title,
      type: input.type,
      durationSec: input.durationSec,
      preview: input.preview,
      order: input.order ?? count,
      articleContent: input.articleContent ?? null,
      cfVideoUid: input.cfVideoUid ?? null,
      resources: input.resources ?? [],
    });
    if (input.cfVideoUid) {
      await this.media.attachUploadToLesson(input.cfVideoUid, lesson.id, courseId);
    }
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "added a lesson");
    }
    return this.detail(courseId);
  }

  async updateLesson(user: RequestUser, lessonId: string, input: LessonInput) {
    const courseId = await this.courseIdOfLesson(lessonId);
    const course = await this.assertCourseWritable(courseId, user);
    const notifyAdminEdit = this.isAdminEditingOthersCourse(user, course);
    // Same reasoning as updateSection: the builder resends every lesson
    // unconditionally on each Save, so only diff (and only notify) when it's
    // actually an admin editing someone else's course.
    const priorLesson = notifyAdminEdit ? await this.repo.findLessonForDiff(lessonId) : null;

    const priorVideo = await this.repo.findLessonCfVideoUid(lessonId);
    const priorUid = priorVideo?.cfVideoUid ?? null;

    if (user.role === "ORG_ADMIN" && input.durationSec !== undefined) {
      const prior = await this.prisma.lesson.findUnique({ where: { id: lessonId }, select: { durationSec: true, type: true } });
      // Only video lessons count toward the plan's course video minutes.
      const videoSeconds = (type: string | undefined, sec: number) => (type === "VIDEO" ? sec : 0);
      const delta =
        videoSeconds(input.type ?? prior?.type, input.durationSec) -
        videoSeconds(prior?.type, prior?.durationSec ?? 0);
      if (delta > 0) await this.assertOrgMinutes(user, courseId, delta);
    }

    if (input.cfVideoUid) {
      if (input.cfVideoUid !== priorUid) {
        await this.media.assertAttachableUpload({
          uid: input.cfVideoUid,
          userId: user.id,
          courseId,
          lessonId,
        });
      }
    }

    // If the caller sent a new `resources` array, any previously-uploaded
    // resource (has `storageKey`) that no longer appears has been removed —
    // best-effort delete from storage so we don't leak orphan objects.
    let removedKeys: string[] = [];
    if (input.resources !== undefined) {
      const before = await this.repo.findLessonResources(lessonId);
      if (before) {
        const priorResources = parseLessonResources(before.resources);
        const nextKeys = new Set(
          (input.resources ?? [])
            .map((r) => r.storageKey)
            .filter((k): k is string => !!k),
        );
        removedKeys = priorResources
          .map((r) => r.storageKey)
          .filter((k): k is string => !!k && !nextKeys.has(k));
      }
    }

    const releasedUid = await this.repo.runTransaction(async (tx) => {
      let released: string | null = null;

      if (input.cfVideoUid !== undefined) {
        const replacing = !!input.cfVideoUid && input.cfVideoUid !== priorUid;
        const clearing = !input.cfVideoUid && !!priorUid;
        if ((replacing || clearing) && priorUid) {
          await this.media.detachUploadFromLesson(priorUid, tx, lessonId);
          released = priorUid;
        }
      }

      await this.repo.updateLesson(
        lessonId,
        {
          title: input.title,
          type: input.type,
          durationSec: input.durationSec,
          preview: input.preview,
          order: input.order,
          articleContent: input.articleContent ?? undefined,
          cfVideoUid: input.cfVideoUid ?? undefined,
          resources: input.resources ?? undefined,
        },
        tx,
      );

      if (
        input.cfVideoUid !== undefined &&
        input.cfVideoUid &&
        input.cfVideoUid !== priorUid
      ) {
        await this.media.attachUploadToLesson(
          input.cfVideoUid,
          lessonId,
          courseId,
          tx,
        );
      }

      return released;
    });

    if (releasedUid) {
      await this.media.onCloudflareUidReleased(releasedUid);
    }

    // Post-commit: DB is authoritative, so a failed storage delete just leaks
    // an object — never blocks the API response.
    await Promise.all(
      (course.revisionOfId ? [] : removedKeys).map((k) => this.storage.delete(k).catch(() => undefined)),
    );

    if (notifyAdminEdit && this.lessonChanged(priorLesson, input)) {
      this.notifyInstructorOfAdminChange(course, courseId, "updated a lesson");
    }
    return this.detail(courseId);
  }

  async removeLesson(user: RequestUser, lessonId: string) {
    const courseId = await this.courseIdOfLesson(lessonId);
    const course = await this.assertCourseWritable(courseId, user);
    const priorVideo = await this.repo.findLessonCfVideoUid(lessonId);
    const priorUid = priorVideo?.cfVideoUid ?? null;
    // Collect uploaded resource keys BEFORE the row cascades away so we can
    // clean up bucket objects — Prisma won't tell us the JSON contents after.
    const before = await this.repo.findLessonResources(lessonId);
    const keys = before
      ? parseLessonResources(before.resources)
          .map((r) => r.storageKey)
          .filter((k): k is string => !!k)
      : [];
    await this.repo.deleteLesson(lessonId);
    if (priorUid) {
      await this.media.onCloudflareUidReleased(priorUid);
    }
    await Promise.all(
      (course.revisionOfId ? [] : keys).map((k) => this.storage.delete(k).catch(() => undefined)),
    );
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "removed a lesson");
    }
    return this.detail(courseId);
  }

  // ── reorder ────────────────────────────────────────────────────────────
  async reorderSections(user: RequestUser, courseId: string, ids: string[]) {
    const course = await this.assertCourseWritable(courseId, user);
    await this.repo.reorderSections(ids);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "reordered the curriculum");
    }
    return this.detail(courseId);
  }

  async reorderLessons(user: RequestUser, sectionId: string, ids: string[]) {
    const courseId = await this.courseIdOfSection(sectionId);
    const course = await this.assertCourseWritable(courseId, user);
    await this.repo.reorderLessons(ids);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "reordered the curriculum");
    }
    return this.detail(courseId);
  }

  // ── quiz authoring ──────────────────────────────────────────────────────────

  private async assertLessonAccess(lessonId: string, user: RequestUser, forWrite = false) {
    const lesson = await this.repo.findLessonCourseId(lessonId);
    if (!lesson) throw new NotFoundException("Lesson not found");
    const course = forWrite
      ? await this.assertCourseWritable(lesson.section.courseId, user)
      : await this.assertCourseAccess(lesson.section.courseId, user);
    return { lesson, course, courseId: lesson.section.courseId };
  }

  private async assertQuizAccess(quizId: string, user: RequestUser, forWrite = false) {
    const quiz = await this.repo.findQuizLessonId(quizId);
    if (!quiz) throw new NotFoundException("Quiz not found");
    const { course, courseId } = await this.assertLessonAccess(quiz.lessonId, user, forWrite);
    return { quiz, course, courseId };
  }

  private async assertQuestionAccess(questionId: string, user: RequestUser, forWrite = false) {
    const q = await this.repo.findQuestionQuizLessonId(questionId);
    if (!q) throw new NotFoundException("Question not found");
    const { course, courseId } = await this.assertLessonAccess(q.quiz.lessonId, user, forWrite);
    return { question: q, course, courseId };
  }

  private quizDetail(quizId: string) {
    return this.repo.findQuizDetailOrThrow(quizId).then((quiz) => ({
      ...quiz,
      questions: quiz.questions.map((question) => ({
        ...question,
        multipleAnswers: question.options.filter((option) => option.isCorrect).length > 1,
      })),
    }));
  }

  /** Owner-gated quiz content (with answers) for the course builder. */
  async ownerQuiz(user: RequestUser, lessonId: string) {
    await this.assertLessonAccess(lessonId, user);
    const quiz = await this.repo.findQuizByLesson(lessonId);
    return quiz ? this.quizDetail(quiz.id) : null;
  }

  async createQuiz(user: RequestUser, lessonId: string, input: CreateQuizInput) {
    const { course, courseId } = await this.assertLessonAccess(lessonId, user, true);
    const quiz = await this.repo.upsertQuiz(lessonId, input.passScore);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "added a quiz");
    }
    return this.quizDetail(quiz.id);
  }

  async updateQuiz(user: RequestUser, quizId: string, input: UpdateQuizInput) {
    const { course, courseId } = await this.assertQuizAccess(quizId, user, true);
    await this.repo.updateQuiz(quizId, input.passScore);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "updated a quiz");
    }
    return this.quizDetail(quizId);
  }

  async deleteQuiz(user: RequestUser, quizId: string) {
    const { course, courseId } = await this.assertQuizAccess(quizId, user, true);
    await this.repo.deleteQuiz(quizId);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "deleted a quiz");
    }
    return { ok: true as const };
  }

  async addQuestion(user: RequestUser, quizId: string, input: CreateQuizQuestionInput) {
    const { course, courseId } = await this.assertQuizAccess(quizId, user, true);
    const count = await this.repo.countQuestions(quizId);
    const group = input.groupLabel
      ? await this.repo.upsertQuizGroup(quizId, {
          label: input.groupLabel,
          title: input.groupTitle || null,
          scenario: input.groupScenario || null,
          marks: input.groupMarks ?? null,
          order: input.groupOrder ?? 0,
        })
      : null;
    await this.repo.createQuestion({
      quiz: { connect: { id: quizId } },
      ...(group ? { group: { connect: { id: group.id } } } : {}),
      questionType: input.questionType,
      marks: input.marks,
      wordLimitMin: input.wordLimitMin ?? null,
      wordLimitMax: input.wordLimitMax ?? null,
      modelAnswer: input.modelAnswer ?? null,
      gradingRubric: input.gradingRubric ?? null,
      scenario: input.scenario ?? null,
      prompt: input.prompt,
      explanation: input.explanation ?? null,
      order: input.order ?? count,
      options: {
        create: input.options.map((o, i) => ({
          text: o.text,
          isCorrect: o.isCorrect,
          order: o.order ?? i,
        })),
      },
    });
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "added a quiz question");
    }
    return this.quizDetail(quizId);
  }

  async updateQuestion(
    user: RequestUser,
    questionId: string,
    input: UpdateQuizQuestionInput,
  ) {
    const { course, courseId } = await this.assertQuestionAccess(questionId, user, true);
    const quizId = await this.repo
      .findQuestionQuizIdOrThrow(questionId)
      .then((r) => r.quizId);

    // groupLabel: a string moves the question into that group (created if
    // needed), null takes it out of any group, undefined leaves it alone.
    const group =
      typeof input.groupLabel === "string"
        ? await this.repo.upsertQuizGroup(quizId, {
            label: input.groupLabel,
            title: input.groupTitle || null,
            scenario: input.groupScenario || null,
            marks: input.groupMarks ?? null,
            order: input.groupOrder ?? 0,
          })
        : null;

    // null clears a field, undefined leaves it unchanged.
    await this.repo.updateQuestionWithOptions(
      questionId,
      {
        scenario: input.scenario,
        questionType: input.questionType,
        marks: input.marks,
        wordLimitMin: input.wordLimitMin,
        wordLimitMax: input.wordLimitMax,
        modelAnswer: input.modelAnswer,
        gradingRubric: input.gradingRubric,
        prompt: input.prompt,
        explanation: input.explanation,
        order: input.order,
        ...(group
          ? { group: { connect: { id: group.id } } }
          : input.groupLabel === null
            ? { group: { disconnect: true } }
            : {}),
      },
      input.options?.map((o, i) => ({
        text: o.text,
        isCorrect: o.isCorrect,
        order: o.order ?? i,
      })),
    );
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "updated a quiz question");
    }
    return this.quizDetail(quizId);
  }

  async deleteQuestion(user: RequestUser, questionId: string) {
    const { course, courseId } = await this.assertQuestionAccess(questionId, user, true);
    const quizId = await this.repo
      .findQuestionQuizIdOrThrow(questionId)
      .then((r) => r.quizId);
    await this.repo.deleteQuestion(questionId);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "deleted a quiz question");
    }
    return this.quizDetail(quizId);
  }

  async reorderQuestions(user: RequestUser, quizId: string, ids: string[]) {
    const { course, courseId } = await this.assertQuizAccess(quizId, user, true);
    await this.repo.reorderQuestions(ids);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "reordered quiz questions");
    }
    return this.quizDetail(quizId);
  }

  async clearQuizGroups(user: RequestUser, quizId: string) {
    const { course, courseId } = await this.assertQuizAccess(quizId, user, true);
    await this.repo.clearQuizGroups(quizId);
    if (this.isAdminEditingOthersCourse(user, course)) {
      this.notifyInstructorOfAdminChange(course, courseId, "reset quiz sections");
    }
    return this.quizDetail(quizId);
  }
}

/**
 * Pairs each revision question with the live question it came from, so
 * approving course changes updates questions in place instead of deleting
 * them (which would cascade-delete students' written answers). Revisions
 * don't store a source question id, so match an unused live question of the
 * same type with the same prompt first, then fall back to the one at the same
 * position. Returns the live id per revision question, or null to create one.
 */
export function matchRevisionQuestions(
  live: { id: string; prompt: string; questionType: string }[],
  revision: { prompt: string; questionType: string }[],
): (string | null)[] {
  const used = new Set<string>();
  const result: (string | null)[] = revision.map((q) => {
    const exact = live.find(
      (l) => !used.has(l.id) && l.questionType === q.questionType && l.prompt === q.prompt,
    );
    if (exact) used.add(exact.id);
    return exact?.id ?? null;
  });
  revision.forEach((q, i) => {
    if (result[i]) return;
    const samePosition = live[i];
    if (samePosition && !used.has(samePosition.id) && samePosition.questionType === q.questionType) {
      used.add(samePosition.id);
      result[i] = samePosition.id;
    }
  });
  return result;
}
