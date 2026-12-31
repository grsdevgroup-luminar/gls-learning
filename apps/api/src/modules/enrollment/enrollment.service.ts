import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomBytes, randomUUID } from "node:crypto";
import {
  completionPct,
  isLessonSequentiallyAccessible,
  isOrgAccessLocked,
  isCourseComplete,
  type CertificateDto,
  type EnrollmentDto,
  type EnrollmentStatus,
  type ToggleLessonResultDto,
  type ActivityDayDto,
  type ActivityPeriod,
  type WatchTimeResultDto,
  type OrgStatus,
  type IssueInPersonCertificatesInput,
  type IssueInPersonCertificatesResultDto,
  type InPersonAccountDto,
  type InPersonLearner,
  type InPersonPreviewDto,
} from "@grslearning/shared";
import { ConfigService } from "@nestjs/config";
import { AdminAlertsService } from "../email/admin-alerts.service";
import { EmailService } from "../email/email.service";
import {
  NotificationsService,
  type NotifyInput,
} from "../notifications/notifications.service";
import type { Db } from "../../common/types";
import { apiBaseUrl, certificatePdfUrl } from "../../common/utils/urls";
import type { Env } from "../../config/env";
import { PrismaService } from "../../prisma/prisma.service";
import { UsersService } from "../users/users.service";
import { toCourseSummary } from "../courses/course.mapper";
import { toIssuer } from "../certificates/certificate-issuer";
import {
  EnrollmentRepository,
  type EnrollmentRow,
} from "./enrollment.repository";

const MAX_CERTIFICATE_SERIAL_RETRIES = 3;
const ALREADY_CERTIFIED = "Already has a certificate for this course";

function countLessons(course: EnrollmentRow["course"]): number {
  return course.sections.reduce((n, s) => n + s.lessons.length, 0);
}

/** 48 bits of randomness — the serial is the only public credential. */
function generateCertificateSerial(): string {
  return `CERT-${randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
}

function generateCertificateUniqueId(): string {
  // Exactly 12 characters / 60 random bits. Older UID-prefixed IDs stay valid.
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let value = BigInt(`0x${randomBytes(8).toString("hex")}`) >> 4n;
  let suffix = "";
  for (let i = 0; i < 12; i++) {
    suffix = alphabet[Number(value & 31n)] + suffix;
    value >>= 5n;
  }
  return suffix;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

/** `pdfUrl` falls back to the API's on-the-fly renderer, so every certificate
 *  is downloadable even though no file is stored. */
function mapCertificate(
  cert: EnrollmentRow["certificate"],
  apiBase: string,
): CertificateDto | null {
  // Revoked: hidden from the learner. The row still exists, so
  // manageCertificate finds it and never issues a replacement.
  if (!cert || cert.revokedAt) return null;
  return {
    serial: cert.serial,
    uniqueId: cert.uniqueId,
    learnerName: cert.learnerName,
    courseNumber: cert.courseNumber,
    pdfUrl: cert.pdfUrl ?? certificatePdfUrl(apiBase, cert.serial),
    issuedAt: cert.issuedAt.toISOString(),
  };
}

/** Shown to a learner beyond their organization's plan seats. */
export const COURSE_ON_HOLD_MESSAGE =
  "This course is on hold because your organization's current plan includes fewer courses. Your progress and certificates are safe; ask your organization to upgrade to continue.";
export const SEAT_PAUSED_MESSAGE =
  "Your organization's current plan doesn't include your seat right now. Your progress and certificates are safe; ask your organization to upgrade to continue.";

@Injectable()
export class EnrollmentService {
  constructor(
    private readonly repo: EnrollmentRepository,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly alerts: AdminAlertsService,
    private readonly notifications: NotificationsService,
    private readonly users: UsersService,
    private readonly email: EmailService,
  ) { }

  private get apiBase(): string {
    return apiBaseUrl(this.config);
  }

  private toDto(row: EnrollmentRow, accessBlock: string | null = null, passedQuizLessonIds: readonly string[] = [], pendingReviewLessonIds: readonly string[] = []): EnrollmentDto {
    const lessonCount = countLessons(row.course);
    // Quiz completion comes from grading, never the manually toggled progress
    // row. This also corrects the view for quiz rows marked before that rule.
    const credited = new Set([
      ...row.lessonProgress.filter((p) => p.completed && p.lesson.type !== "QUIZ").map((p) => p.lessonId),
      ...passedQuizLessonIds,
    ]);
    // Count each actual completion independently. A preceding quiz can still
    // block navigation, but it must not erase valid work done later in the
    // course. Only passed quizzes (never pending review or legacy flags) count.
    const completedLessonIds = row.course.sections
      .flatMap((section) => section.lessons)
      .filter((lesson) => credited.has(lesson.id))
      .map((lesson) => lesson.id);
    const completedCount = completedLessonIds.length;
    const status = row.status === "COMPLETED" && completedCount < lessonCount
      ? "IN_PROGRESS"
      : row.status;
    // Lifetime credit: any lesson that has ever been completed, including
    // ones later unchecked. Progress % still uses currently-complete only.
    const timeLearnedSec = row.lessonProgress.reduce(
      // completedAt is retained when a lesson is unchecked, so lifetime
      // learning credit must use the retained progress row rather than the
      // current completion toggle.
      (sum, p) => sum + (p.completedAt ? p.lesson.durationSec : 0),
      0,
    );
    return {
      id: row.id,
      courseId: row.courseId,
      course: toCourseSummary(row.course),
      status,
      completedLessonIds,
      progressionLessonIds: [...new Set([...credited, ...pendingReviewLessonIds])],
      pendingReviewLessonIds: [...pendingReviewLessonIds],
      lessonCount,
      completedCount,
      progressPct: completionPct(completedCount, lessonCount),
      timeLearnedSec,
      watchTimeSec: row.watchTimeSec,
      enrolledAt: row.enrolledAt.toISOString(),
      lastActivityAt: row.lastActivityAt.toISOString(),
      completedAt: status === "COMPLETED" ? row.completedAt?.toISOString() ?? null : null,
      certificate: mapCertificate(row.certificate, this.apiBase),
      accessRevoked: accessBlock !== null,
      accessPaused: accessBlock === SEAT_PAUSED_MESSAGE || accessBlock === COURSE_ON_HOLD_MESSAGE,
    };
  }

  /** Minutes engaged per day over the last 7 days, derived from lessons the
   * student actually completed (lesson duration counted on its completion
   * day) — a real signal, not a placeholder. */
  async activity(userId: string, period: ActivityPeriod = "weekly"): Promise<ActivityDayDto[]> {
    const daysInPeriod = period === "daily" ? 1 : period === "monthly" ? 30 : 7;
    const since = new Date();
    since.setHours(0, 0, 0, 0);
    since.setDate(since.getDate() - (daysInPeriod - 1));

    const rows = await this.repo.findLessonProgressSince(userId, since);

    const minutesByDate = new Map<string, number>();
    for (const r of rows) {
      const key = r.completedAt.toISOString().slice(0, 10);
      minutesByDate.set(
        key,
        (minutesByDate.get(key) ?? 0) + Math.round((r.completed ? r.lesson.durationSec : 0) / 60),
      );
    }

    const days: ActivityDayDto[] = [];
    for (let i = 0; i < daysInPeriod; i++) {
      const d = new Date(since);
      d.setDate(since.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      days.push({ date: key, minutes: minutesByDate.get(key) ?? 0 });
    }
    return days;
  }

  async myCertificates(userId: string): Promise<CertificateDto[]> {
    const certs = await this.repo.findCertificatesByUser(userId);
    // Found through the learner's enrollments, so `e` is always set.
    return certs.map(({ enrollment: e, ...c }) => ({
      serial: c.serial,
      uniqueId: c.uniqueId,
      learnerName: c.learnerName,
      courseNumber: c.courseNumber,
      pdfUrl: c.pdfUrl ?? certificatePdfUrl(this.apiBase, c.serial),
      issuedAt: c.issuedAt.toISOString(),
      courseId: e!.courseId,
      courseTitle: e!.course.title,
      isoStandard: e!.course.isoStandard,
      certifiedBy: e!.course.certifiedBy,
      certifiedFor: e!.course.certifiedFor,
      issuer: toIssuer(c.branding),
      courseSlug: e!.course.slug,
      courseStartDate: (c.courseStartDate ?? e!.enrolledAt).toISOString(),
      courseEndDate: (c.courseEndDate ?? e!.completedAt ?? c.issuedAt).toISOString(),
    }));
  }

  async myEnrollments(userId: string): Promise<EnrollmentDto[]> {
    const rows = await this.repo.findManyByUser(userId);
    const passed = rows.length
      ? await this.repo.findPassedQuizLessons(userId, rows.map((row) => row.courseId))
      : [];
    const pending = rows.length
      ? await this.repo.findPendingReviewQuizLessons(userId, rows.map((row) => row.courseId))
      : [];
    const passedByCourse = new Map<string, string[]>();
    for (const result of passed) {
      const id = result.lesson.section.courseId;
      passedByCourse.set(id, [...(passedByCourse.get(id) ?? []), result.lessonId]);
    }
    const pendingByCourse = new Map<string, string[]>();
    for (const result of pending) {
      const id = result.lesson.section.courseId;
      pendingByCourse.set(id, [...(pendingByCourse.get(id) ?? []), result.lessonId]);
    }
    const blocks = await Promise.all(
      rows.map((r) => this.courseAccessBlock(userId, r.courseId)),
    );
    return rows.map((r, i) => this.toDto(r, blocks[i], passedByCourse.get(r.courseId), pendingByCourse.get(r.courseId)));
  }

  async getOne(userId: string, courseId: string): Promise<EnrollmentDto> {
    const row = await this.repo.findByUserAndCourse(userId, courseId);
    if (!row) throw new NotFoundException("Not enrolled in this course");
    const passed = await this.repo.findPassedQuizLessons(userId, [courseId]);
    const pending = await this.repo.findPendingReviewQuizLessons(userId, [courseId]);
    const block = await this.courseAccessBlock(userId, courseId);
    return this.toDto(row, block, passed.map((result) => result.lessonId), pending.map((result) => result.lessonId));
  }

  async isEnrolled(userId: string, courseId: string): Promise<boolean> {
    const n = await this.repo.countByUserAndCourse(userId, courseId);
    return n > 0;
  }
  
  async canReview(userId: string, courseId: string): Promise<boolean> {
    const enrollment = await this.repo.findActiveByUserAndCourse(
      userId,
      courseId,
    );

    return Boolean(enrollment);
  }

  /** Server-authoritative review context; the client cannot choose its rating stage. */
  async reviewContext(userId: string, courseId: string): Promise<{ progressPercent: number; status: EnrollmentStatus } | null> {
    const enrollment = await this.repo.findByUserAndCourse(userId, courseId);
    if (!enrollment || !['IN_PROGRESS', 'COMPLETED'].includes(enrollment.status)) return null;
    const lessonCount = countLessons(enrollment.course);
    const completedCount = enrollment.lessonProgress.filter((p) => p.completed).length;
    return {
      progressPercent: completionPct(completedCount, lessonCount),
      status: enrollment.status,
    };
  }

  /** True when the user is an active member of at least one of these orgs AND
   *  holds a seat there (not paused by a smaller plan). CoursesService uses it
   *  to decide whether to offer "Enroll" for an organization course. */
  async hasOrgSeatInAny(orgIds: string[], userId: string): Promise<boolean> {
    if (orgIds.length === 0) return false;
    const member = await this.repo.findActiveOrgMembershipIds(orgIds, userId);
    if (member.length === 0) return false;
    const paused = await this.repo.findSeatPausedOrgIds(userId, member);
    return member.some((id) => !paused.has(id));
  }

  /** Thin wrapper so other modules (e.g. CoursesService) can check org
   *  membership without taking a dependency on the organizations module. */
  async isOrgMember(orgId: string, userId: string): Promise<boolean> {
    return !!(await this.repo.findOrgMembership(orgId, userId));
  }

  /** A course can now be assigned to several orgs — this is "is the user a
   *  member of at least one of them," in a single query rather than looping
   *  `isOrgMember` per org. */
  async isOrgMemberOfAny(orgIds: string[], userId: string): Promise<boolean> {
    if (orgIds.length === 0) return false;
    return !!(await this.repo.findAnyOrgMembership(orgIds, userId));
  }

  /** Organization admins do not have learner enrollments, but can follow a
   *  course link or request a public preview directly. Keep those paths from
   *  bypassing a locked organization assignment. Multiple org assignments
   *  remain valid when the admin has another unlocked org path. */
  async assertOrgAdminCourseNotSuspended(
    userId: string,
    courseId: string,
  ): Promise<void> {
    const course = await this.repo.findCourseAccess(courseId, userId);
    if (!course) return;

    const memberOrgs = course.orgAssignments
      .map(({ org }) => org)
      .filter((org) => org.members.some((member) => !member.removedAt));
    if (memberOrgs.length > 0 && memberOrgs.every((org) => isOrgAccessLocked(org))) {
      throw new ForbiddenException(
        "This organization's access to the course is currently suspended",
      );
    }
  }

  /** Grants an organization admin read-only access to a course assigned to
   * one of their active organizations. This deliberately does not create or
   * modify an enrollment. */
  async assertOrgAdminAssignedCourseAccess(
    userId: string,
    courseId: string,
  ): Promise<void> {
    const course = await this.repo.findCourseAccess(courseId, userId);
    const activeAssignedOrgs = course?.orgAssignments
      .map(({ org }) => org)
      .filter((org) => org.members.some((member) => member.role !== "MEMBER" && !member.removedAt)) ?? [];
    if (!course || course.status !== "PUBLISHED" || course.archivedAt || activeAssignedOrgs.length === 0) {
      throw new ForbiddenException("This course is not assigned to your organization");
    }
    if (activeAssignedOrgs.every((org) => isOrgAccessLocked(org))) {
      throw new ForbiddenException(
        "This organization's access to the course is currently suspended",
      );
    }
  }

  async canPreviewPartnerCourse(userId: string, courseId: string): Promise<boolean> {
    if (await this.repo.findPartnerPreviewAssignment(courseId, userId)) return true;
    return !!(await this.repo.findPublicPartnerPreviewCourse(courseId, userId));
  }

  async assertPartnerCoursePreviewAccess(userId: string, courseId: string): Promise<void> {
    if (!(await this.canPreviewPartnerCourse(userId, courseId))) {
      throw new ForbiddenException("This course is not available to your approved delivery partner account");
    }
  }

  /** Thin wrapper so CoursesService can check delivery-partner course access
   *  without taking a dependency on the delivery-partner module — mirrors
   *  isOrgMemberOfAny, one level deeper (per course-assignment). */
  async isPartnerMemberOfCourse(courseId: string, userId: string): Promise<boolean> {
    return !!(await this.repo.findAnyPartnerMembershipForCourse(courseId, userId));
  }

  /** Existing learners retain course-page access after the course is made private.
   * This recognizes an existing enrollment only; it does not grant enrollment. */
  async hasActiveEnrollment(userId: string, courseId: string): Promise<boolean> {
    return !!(await this.repo.findActiveByUserAndCourse(userId, courseId));
  }
  /** Completed ids for an enrolled learner, used to build the gated learner
   * course view without exposing attachment URLs for locked lessons. */
  async completedLessonIds(userId: string, courseId: string): Promise<string[]> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) throw new ForbiddenException("Not enrolled in this course");
    const rows = await this.repo.findCompletedLessonIds(enrollment.id);
    const passed = await this.repo.findPassedQuizLessons(userId, [courseId]);
    return [...new Set([
      ...rows.filter((row) => row.lesson?.type !== "QUIZ").map((row) => row.lessonId),
      ...passed.map((result) => result.lessonId),
    ])];
  }

  /** Navigation may proceed past submitted written work; completion still requires a pass. */
  async progressionLessonIds(userId: string, courseId: string): Promise<string[]> {
    const completed = await this.completedLessonIds(userId, courseId);
    const pending = await this.repo.findPendingReviewQuizLessons(userId, [courseId]);
    return [...new Set([...completed, ...pending.map((result) => result.lessonId)])];
  }

  /** Shared by assertLessonAccessible, isCourseAccessRevoked, and
   *  CoursesService.learning — returns the reason access is blocked, or null
   *  if it isn't. Gated the same way as enrollFree: an org/partner
   *  course-assignment isn't limited to PRIVATE courses, so this must also
   *  run for a PUBLIC+paid course (access was only free because of that
   *  grant). A free PUBLIC course is skipped even if some org/partner
   *  assignment happens to also exist on it — that assignment isn't why
   *  access is free, so its suspension status can't revoke it. A learner
   *  with their own unrefunded purchase of the course is also exempt — an
   *  org/partner grant being suspended or revoked can't take away access
   *  they separately paid for. */
  private resolveCourseAccessBlock(
    course: {
      visibility: string;
      basePriceCents: number;
      orgAssignments: {
        org: { id: string; status: OrgStatus; accessLocksAt: Date | null; members: { removedAt: Date | null }[] };
      }[];
      deliveryPartnerAssignments: {
        partner: { status: string };
        members: { removedAt: Date | null }[];
      }[];
    },
    hasUnrefundedPurchase: boolean,
    seatPausedOrgIds: Set<string> = new Set(),
    onHold = false,
  ): string | null {
    // An org course beyond the plan's course limit is held for everyone,
    // whatever path they came through.
    if (onHold) return COURSE_ON_HOLD_MESSAGE;
    const needsGrant = course.visibility === "PRIVATE" || course.basePriceCents > 0;
    if (!needsGrant || hasUnrefundedPurchase) return null;

    // Every org this course is assigned to that the user is *currently* an
    // active member of (a soft-removed row doesn't count as membership —
    // see findLessonAccessContext). Otherwise, access continues as long as
    // *any* one of those orgs isn't currently locked (grace period
    // respected).
    const memberOrgs = course.orgAssignments
      .map((a) => a.org)
      .filter((org) => org.members.some((m) => !m.removedAt));
    // Same idea for delivery-partner access, one level deeper (per
    // course-assignment, not per-partner) — no grace period, a partner is
    // simply APPROVED or not.
    const memberPartnerAssignments = course.deliveryPartnerAssignments.filter((a) =>
      a.members.some((m) => !m.removedAt),
    );
    // A learner whose seat is paused (the org moved to a plan with fewer seats
    // than learners) has no working path through that org, like a lock.
    const orgLocked =
      memberOrgs.length > 0 &&
      memberOrgs.every((org) => isOrgAccessLocked(org) || seatPausedOrgIds.has(org.id));
    const partnerLocked =
      memberPartnerAssignments.length > 0 &&
      memberPartnerAssignments.every((a) => a.partner.status !== "APPROVED");
    // Only block if *every* active path this user has to this course is
    // locked — someone with both an active org seat and a suspended
    // partner grant (or vice versa) should still get in through whichever
    // path works.
    const hasAnyActivePath = memberOrgs.length > 0 || memberPartnerAssignments.length > 0;
    const allActivePathsLocked =
      (memberOrgs.length === 0 || orgLocked) &&
      (memberPartnerAssignments.length === 0 || partnerLocked);
    if (hasAnyActivePath && allActivePathsLocked) {
      return memberOrgs.some((org) => seatPausedOrgIds.has(org.id) && !isOrgAccessLocked(org))
        ? SEAT_PAUSED_MESSAGE
        : "Access to this course is currently suspended";
    }
    // No currently-active path — either this user was never granted access
    // through any of the course's orgs/assignments (predates the
    // relationship, e.g. unassigned since they enrolled — allow through,
    // unchanged from the original behavior), or a grant they *did* have
    // was explicitly revoked (an org/partner removed them) — that must
    // block, even though nothing else in this function would otherwise
    // catch it once the active-membership filter drops the row.
    if (!hasAnyActivePath) {
      const hadRevokedOrgMembership = course.orgAssignments.some((a) =>
        a.org.members.some((m) => !!m.removedAt),
      );
      const hadRevokedPartnerMembership = course.deliveryPartnerAssignments.some((a) =>
        a.members.some((m) => !!m.removedAt),
      );
      if (hadRevokedOrgMembership || hadRevokedPartnerMembership) {
        return "Access to this course was revoked";
      }
    }
    return null;
  }

  /** True if this user is enrolled in the course but the org/partner grant
   *  that gave them access has since been revoked or suspended, with no
   *  other active path — used by the dashboard list and the course-detail
   *  page to gate a course that `assertLessonAccessible` would also reject.
   *  False for courses that never needed a grant (free public) or where the
   *  user isn't enrolled at all. */
  async isCourseAccessRevoked(userId: string, courseId: string): Promise<boolean> {
    return (await this.courseAccessBlock(userId, courseId)) !== null;
  }

  /** Why an enrolled user can't open this course right now, or null. */
  private async courseAccessBlock(userId: string, courseId: string): Promise<string | null> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) return null;
    const course = await this.repo.findCourseAccessContext(courseId, userId);
    if (!course) return null;
    const needsGrant = course.visibility === "PRIVATE" || course.basePriceCents > 0;
    const hasUnrefundedPurchase = needsGrant
      ? await this.repo.hasUnrefundedPurchase(userId, courseId)
      : false;
    return this.resolveCourseAccessBlock(course, hasUnrefundedPurchase, await this.seatPaused(userId, course), await this.onHold(course));
  }

  /** True when this org-made course is beyond its org's plan course limit. */
  private onHold(course: { id: string; ownerOrgId: string | null }): Promise<boolean> {
    return course.ownerOrgId ? this.repo.isCourseOnHold(course.id) : Promise.resolve(false);
  }

  /** Public form for other modules (e.g. CoursesService). */
  isCourseOnHold(courseId: string, ownerOrgId: string | null): Promise<boolean> {
    return this.onHold({ id: courseId, ownerOrgId });
  }

  /** Orgs on this course where the user's learner seat is paused. Only
   *  looked up when the course needs a grant and the user is an active
   *  member of at least one assigned org. */
  private async seatPaused(
    userId: string,
    course: {
      visibility: string;
      basePriceCents: number;
      orgAssignments: { org: { id: string; members: { removedAt: Date | null }[] } }[];
    },
  ): Promise<Set<string>> {
    if (course.visibility !== "PRIVATE" && course.basePriceCents <= 0) return new Set();
    const orgIds = course.orgAssignments
      .filter((a) => a.org.members.some((m) => !m.removedAt))
      .map((a) => a.org.id);
    return orgIds.length ? this.repo.findSeatPausedOrgIds(userId, orgIds) : new Set();
  }

  /** Why a platform admin's direct grant of this course wouldn't give the
   *  learner working access, or null. The access check above would still
   *  block them when an organization or delivery partner removed them from
   *  the course, or every org/partner path they have is suspended, so
   *  AdminCourseAccessService checks this first and never creates an
   *  enrollment the learner can't open. */
  async adminGrantBlockReason(userId: string, courseId: string): Promise<string | null> {
    const course = await this.repo.findCourseAccessContext(courseId, userId);
    if (!course) return "Course not found";
    return this.resolveCourseAccessBlock(course, false, await this.seatPaused(userId, course), await this.onHold(course));
  }

  /** True if the learner paid for this course and it wasn't fully refunded. */
  hasUnrefundedPurchase(userId: string, courseId: string): Promise<boolean> {
    return this.repo.hasUnrefundedPurchase(userId, courseId);
  }

  /** Throws unless enrolled and each preceding lesson is done or awaits written review. */
  async assertLessonAccessible(userId: string, lessonId: string): Promise<void> {
    const lesson = await this.repo.findLessonAccessContext(lessonId, userId);
    if (!lesson) throw new NotFoundException("Lesson not found");

    const enrollment = await this.repo.findIdByUserAndCourse(
      userId,
      lesson.section.courseId,
    );
    if (!enrollment) throw new ForbiddenException("Not enrolled in this course");

    const course = lesson.section.course;
    const needsGrant = course.visibility === "PRIVATE" || course.basePriceCents > 0;
    const hasUnrefundedPurchase = needsGrant
      ? await this.repo.hasUnrefundedPurchase(userId, lesson.section.courseId)
      : false;
    const block = this.resolveCourseAccessBlock(course, hasUnrefundedPurchase, await this.seatPaused(userId, course), await this.onHold(course));
    if (block) throw new ForbiddenException(block);

    const completed = await this.progressionLessonIds(userId, lesson.section.courseId);
    const orderedLessonIds = lesson.section.course.sections.flatMap((section) =>
      section.lessons.map((courseLesson) => courseLesson.id),
    );

    if (
      !isLessonSequentiallyAccessible(
        orderedLessonIds,
        completed,
        lessonId,
      )
    ) {
      throw new ForbiddenException("Complete the previous lesson first");
    }
  }

  /**
   * Free self-enroll. Allowed for: free PUBLIC courses, org courses the user
   * has a seat for (org-paid), or delivery-partner courses the user was
   * invited to (see DELIVERY_PARTNER_MEMBER_FLOW_PLAN.md §6.3) — an org/partner
   * course-assignment isn't limited to PRIVATE courses (an admin can assign
   * any published course, §4.1), so a grant must bypass the purchase
   * requirement on a PUBLIC+paid course too, not just gate a PRIVATE one.
   * A free PUBLIC course stays open to everyone regardless of any org/partner
   * assignment that happens to also exist on it — that assignment isn't the
   * reason access is free, so its suspension status is irrelevant here. Paid
   * public courses with no grant must go through checkout.
   */
  async enrollFree(userId: string, courseId: string): Promise<EnrollmentDto> {
    if (await this.users.hasDeliveryPartnerApplicantStatus(userId)) {
      throw new ForbiddenException("Course enrollment is unavailable for delivery partner applicants");
    }
    if (await this.users.hasPendingRoleApplication(userId)) {
      throw new ForbiddenException(
        "Course enrollment is unavailable while your application is pending",
      );
    }
    const user = await this.repo.findUserRole(userId);
    if (!user || (user.role !== "STUDENT" && user.role !== "ADMIN")) {
      throw new ForbiddenException("Only student accounts can enroll in courses");
    }
    const course = await this.repo.findCourseAccess(courseId, userId);
    if (!course || course.status !== "PUBLISHED" || course.archivedAt)
      throw new NotFoundException("Course not found");
    // The instructor who owns/manages a course can't self-enroll in it —
    // completing your own course would let you certify yourself, which is
    // a data-integrity problem regardless of how the enrollment was reached
    // (direct purchase page, an org/partner grant, ...). See also the
    // matching guard in manageCertificate below.
    if (course.instructorId === userId)
      throw new ForbiddenException("You can't enroll in a course you manage");
    if (await this.onHold({ id: courseId, ownerOrgId: course.ownerOrgId }))
      throw new ForbiddenException(COURSE_ON_HOLD_MESSAGE);

    const needsGrant = course.visibility === "PRIVATE" || course.basePriceCents > 0;
    if (needsGrant) {
      // Org-assigned course: membership in any org it's assigned to grants
      // seat-based access — a course can now be shared across several orgs.
      const memberOrgs = course.orgAssignments
        .map((a) => a.org)
        .filter((org) => org.members.some((member) => !member.removedAt));
      // Delivery-partner-assigned course: same idea, one level deeper — access
      // is per course-assignment (not per-partner), so only the assignments
      // this user was actually invited to count.
      const memberPartnerAssignments = course.deliveryPartnerAssignments.filter(
        (a) => a.members.length > 0,
      );

      if (memberOrgs.length === 0 && memberPartnerAssignments.length === 0) {
        throw new ForbiddenException(
          course.visibility === "PRIVATE"
            ? "This course is restricted to its organization"
            : "This course requires purchase",
        );
      }
      // New enrollments are blocked immediately once *every* path this user
      // could enroll through is suspended (mode-agnostic for orgs — a grace
      // period only preserves access already granted, never a fresh
      // enrollment). At least one active org or approved partner is enough.
      const orgsAllSuspended =
        memberOrgs.length > 0 && memberOrgs.every((org) => org.status === "SUSPENDED");
      const partnersAllSuspended =
        memberPartnerAssignments.length > 0 &&
        memberPartnerAssignments.every((a) => a.partner.status !== "APPROVED");
      // A paused seat (more learners than the plan's seats) can't start a course.
      const paused = memberOrgs.length
        ? await this.repo.findSeatPausedOrgIds(userId, memberOrgs.map((org) => org.id))
        : new Set<string>();
      const seatedOrgs = memberOrgs.filter((org) => org.status !== "SUSPENDED" && !paused.has(org.id));
      const hasActiveOrgPath = seatedOrgs.length > 0;
      const hasActivePartnerPath = memberPartnerAssignments.length > 0 && !partnersAllSuspended;
      if (!hasActiveOrgPath && !hasActivePartnerPath) {
        throw new ForbiddenException(
          !orgsAllSuspended && memberOrgs.some((org) => paused.has(org.id))
            ? SEAT_PAUSED_MESSAGE
            : "Access to this course is currently suspended",
        );
      }
    }

    await this.enrollMany(undefined, userId, [courseId]);
    return this.getOne(userId, courseId);
  }

  /**
   * Idempotently enroll a user in courses. Called by the free-enroll path and
   * by the payments webhook after a verified purchase. Safe to call within a
   * transaction (pass `tx`).
   */
  async enrollMany(
    tx: Db | undefined,
    userId: string,
    courseIds: string[],
  ): Promise<void> {
    for (const courseId of courseIds) {
      const existing = await this.repo.findIdByUserAndCourse(
        userId,
        courseId,
        tx,
      );
      await this.repo.upsertEnrollment(userId, courseId, tx);
      // Only increment counters for genuinely new enrollments.
      if (!existing) {
        const course = await this.repo.incrementCourseStudentCount(courseId, tx);
        await this.repo.incrementInstructorStudentCount(course.instructorId, tx);
        // Fire-and-forget: an alert must never roll back the enrollment. Read
        // the learner name outside `tx` — the caller's transaction may still be
        // open, and this is not part of it.
        void this.repo
          .findUserName(userId)
          .then((u) => this.alerts.newEnrollment(u?.name ?? "A learner", course.title))
          .catch(() => undefined);
      }
    }
  }

  /** In-person class, issued by an instructor or an admin. A student account
   *  gets a completed IN_PERSON enrollment plus the normal certificate (same
   *  notification, email and verification); it never opens the online course —
   *  every access lookup filters to ONLINE. Anyone else gets the same
   *  certificate without an enrollment, emailed when an address was given. */
  async issueInPerson(input: IssueInPersonCertificatesInput, issuedById: string): Promise<IssueInPersonCertificatesResultDto> {
    const { course, start, end } = await this.inPersonClass(input);
    const result: IssueInPersonCertificatesResultDto = { issued: [], skipped: [] };
    const seen = new Set<string>();
    for (const raw of input.learners) {
      const plan = await this.planInPerson(raw, course, start, end, seen);
      const { learner } = plan;
      const skip = (reason: string) => result.skipped.push({ ...learner, reason });
      if (plan.outcome === "skip") { skip(plan.reason); continue; }
      if (plan.outcome === "guest") {
        const serial = await this.issueGuestCertificate(learner, course, start, end, input.soldPriceCents, issuedById);
        if (serial) result.issued.push({ ...learner, serial });
        else skip(ALREADY_CERTIFIED);
        continue;
      }
      let enrollmentId = plan.enrollmentId;
      if (!enrollmentId) {
        try {
          enrollmentId = (await this.repo.createInPersonEnrollment(plan.userId, course.id, start, end, input.soldPriceCents)).id;
        } catch (e) {
          if (!isUniqueViolation(e)) throw e;
          skip("Already enrolled"); continue;
        }
      }
      const cert = await this.manageCertificate(plan.userId, enrollmentId, course.id, true, issuedById);
      if (cert) result.issued.push({ ...learner, name: cert.learnerName, serial: cert.serial });
      else skip("Certificate could not be issued");
    }
    return result;
  }

  /** Says only whether there is a student account, never whose it is. */
  async inPersonAccount(email: string): Promise<InPersonAccountDto> {
    return { hasAccount: (await this.users.findByEmail(email))?.role === "STUDENT" };
  }

  /** What issueInPerson would do for each learner; writes nothing. */
  async previewInPerson(input: IssueInPersonCertificatesInput): Promise<InPersonPreviewDto> {
    const { course, start, end } = await this.inPersonClass(input);
    const seen = new Set<string>();
    const rows: InPersonPreviewDto = [];
    for (const raw of input.learners) {
      const plan = await this.planInPerson(raw, course, start, end, seen);
      rows.push({ ...plan.learner, outcome: plan.outcome, ...(plan.outcome === "skip" ? { reason: plan.reason } : {}) });
    }
    return rows;
  }

  private async inPersonClass(input: IssueInPersonCertificatesInput) {
    const course = await this.repo.findInPersonCourse(input.courseId);
    if (!course) throw new BadRequestException("Course is not published");
    return {
      course,
      start: new Date(`${input.courseStartDate}T00:00:00.000Z`),
      end: new Date(`${input.courseEndDate}T00:00:00.000Z`),
    };
  }

  /** Decides how one learner is handled. `seen` spots repeats within a list. */
  private async planInPerson(
    raw: IssueInPersonCertificatesInput["learners"][number],
    course: { id: string; instructorId: string },
    start: Date,
    end: Date,
    seen: Set<string>,
  ) {
    const learner = { name: raw.name.replace(/\s+/g, " ").trim(), email: raw.email ?? null };
    const skip = (reason: string) => ({ learner, outcome: "skip" as const, reason });
    const key = learner.email ?? `name:${learner.name.toLowerCase()}`;
    if (seen.has(key)) return skip("Listed more than once");
    seen.add(key);

    const user = learner.email ? await this.users.findByEmail(learner.email) : null;
    if (user?.id === course.instructorId) return skip("This is the course's own instructor");
    if (user?.role === "STUDENT") {
      const existing = await this.repo.findEnrollmentWithCertificate(user.id, course.id);
      if (existing?.certificate || (await this.repo.findGuestCertificate(course.id, learner, start, end)))
        return skip(ALREADY_CERTIFIED);
      if (existing?.type === "ONLINE") return skip("Already enrolled online");
      // The account's name is printed, so don't echo a different typed one.
      return { learner: { ...learner, name: "" }, outcome: "account" as const, userId: user.id, enrollmentId: existing?.id };
    }
    if (!learner.name) return skip("No student account with this email. Add their name to issue without one");
    if (await this.repo.findGuestCertificate(course.id, learner, start, end))
      return skip(learner.email ? ALREADY_CERTIFIED : "Someone with this name already has a certificate for this class. Add an email to tell them apart");
    return { learner, outcome: "guest" as const };
  }

  /** Null when the same email and course was issued at the same moment. */
  private async issueGuestCertificate(
    learner: InPersonLearner,
    course: { id: string; title: string; courseNumber: string },
    start: Date,
    end: Date,
    soldPriceCents: number,
    issuedById: string,
  ): Promise<string | null> {
    for (let attempt = 0; attempt < MAX_CERTIFICATE_SERIAL_RETRIES; attempt++) {
      try {
        const { serial } = await this.repo.createGuestCertificate({
          courseId: course.id,
          courseNumber: course.courseNumber,
          serial: generateCertificateSerial(),
          uniqueId: generateCertificateUniqueId(),
          learnerName: learner.name,
          learnerEmail: learner.email,
          courseStartDate: start,
          courseEndDate: end,
          soldPriceCents,
          issuedById,
        });
        if (learner.email)
          void this.email.sendGuestCertificateIssued(learner.email, learner.name, course.title, serial).catch(() => undefined);
        return serial;
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        if (learner.email && (await this.repo.findGuestCertificate(course.id, learner, start, end))) return null;
      }
    }
    throw new Error("Could not allocate certificate serial");
  }

  /** Puts certificates issued to this email before the account existed onto
   *  the learner's dashboard. The caller must have verified the email. */
  async claimCertificates(userId: string, email: string): Promise<void> {
    for (const cert of await this.repo.findUnclaimedCertificates(email)) {
      const courseId = cert.courseId;
      // Already on this course some other way: leave it as it is, still verifiable.
      if (!courseId || (await this.repo.findEnrollmentWithCertificate(userId, courseId))) continue;
      await this.prisma.$transaction(async (tx) => {
        const enrollment = await this.repo.createInPersonEnrollment(
          userId, courseId, cert.courseStartDate ?? cert.issuedAt, cert.courseEndDate ?? cert.issuedAt, cert.soldPriceCents, tx,
        );
        const { count } = await this.repo.attachCertificate(cert.id, enrollment.id, tx);
        if (!count) throw new Error("Certificate was already claimed");
        // They were emailed when it was issued, so in-app only (a tx never emails).
        if (!cert.revokedAt)
          await this.notifications.notify({
            userId,
            event: "CERTIFICATE_ISSUED",
            title: "Certificate added",
            body: `Your certificate for "${cert.course?.title}" has been added to your dashboard.`,
            href: "/dashboard/certificates",
            skipEmail: true,
          }, tx);
      });
    }
  }

  async toggleLesson(
    userId: string,
    courseId: string,
    lessonId: string,
  ): Promise<ToggleLessonResultDto> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) throw new ForbiddenException("Not enrolled in this course");

    // Lesson must belong to this course.
    const lesson = await this.repo.findLessonCourseId(lessonId);
    if (!lesson || lesson.section.courseId !== courseId)
      throw new BadRequestException("Lesson does not belong to this course");
    if (lesson.type === "QUIZ")
      throw new BadRequestException("Quiz lessons are completed only after a passing grade");

    await this.assertLessonAccessible(userId, lessonId);

    const existing = await this.repo.findLessonProgress(enrollment.id, lessonId);

    if (existing?.completed) {
      await this.repo.uncompleteLessonProgress(existing.id);
      return this.recompute(userId, courseId, enrollment.id, lessonId, false);
    }

    await this.repo.upsertLessonProgress(enrollment.id, lessonId);
    return this.recompute(userId, courseId, enrollment.id, lessonId, true);
  }

  /**
   * Records a player heartbeat's worth of actively-watched video time.
   * Additive and never deduplicated by position — rewatching a segment
   * reports again, by design (this is "watch time", not "coverage").
   */
  async recordWatchTime(
    userId: string,
    courseId: string,
    lessonId: string,
    watchedSec: number,
  ): Promise<WatchTimeResultDto> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) throw new ForbiddenException("Not enrolled in this course");

    const lesson = await this.repo.findLessonForWatchTime(lessonId);
    if (!lesson || lesson.section.courseId !== courseId)
      throw new BadRequestException("Lesson does not belong to this course");
    if (lesson.type !== "VIDEO")
      throw new BadRequestException("Only video lessons accrue watch time");

    const { watchTimeSec } = await this.repo.incrementWatchTime(enrollment.id, watchedSec);
    return { watchTimeSec };
  }

  /** Issues the completion status and certificate for a learner whose course
   *  became complete without them completing anything new — e.g. a quiz's
   *  pass mark was removed after they had already submitted it. Called when
   *  the learner opens the course; writes nothing when there's nothing to do. */
  async reconcileCompletion(userId: string, courseId: string): Promise<void> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) return;
    if (await this.repo.findCertificateByEnrollment(enrollment.id)) return;
    const [lessonCount] = await this.repo.countLessonsAndCompleted(courseId, enrollment.id);
    const completedCount = (await this.completedLessonIds(userId, courseId)).length;
    if (!isCourseComplete(completedCount, lessonCount)) return;
    await this.updateStatus(enrollment.id, true);
    await this.manageCertificate(userId, enrollment.id, courseId, true);
  }

  /** Mark a lesson complete (used when a quiz is passed). Idempotent. */
  async markLessonComplete(
    userId: string,
    courseId: string,
    lessonId: string,
  ): Promise<void> {
    const enrollment = await this.repo.findIdByUserAndCourse(userId, courseId);
    if (!enrollment) return;
    await this.assertLessonAccessible(userId, lessonId);
    await this.repo.upsertLessonProgress(enrollment.id, lessonId);
    await this.recompute(userId, courseId, enrollment.id, lessonId, true);
  }

  private async recompute(
    userId: string,
    courseId: string,
    enrollmentId: string,
    lessonId: string,
    completed: boolean,
  ): Promise<ToggleLessonResultDto> {
    const [lessonCount] =
      await this.repo.countLessonsAndCompleted(courseId, enrollmentId);
    const completedCount = (await this.completedLessonIds(userId, courseId)).length;
    const done = isCourseComplete(completedCount, lessonCount);
    await this.updateStatus(enrollmentId, done);
    const certificate = await this.manageCertificate(userId, enrollmentId, courseId, done);
    return this.buildResult(lessonId, completed, lessonCount, completedCount, done, certificate);
  }

  private async updateStatus(enrollmentId: string, done: boolean): Promise<void> {
    const data: Prisma.EnrollmentUpdateInput = {
      lastActivityAt: new Date(),
      status: done ? "COMPLETED" : "IN_PROGRESS",
      completedAt: done ? new Date() : null,
    };
    await this.repo.updateEnrollment(enrollmentId, data);
  }

  /**
   * Certificates are issued once per enrollment and never revoked by progress
   * changes. Both public identifiers and issue details are immutable after creation.
   */
  private async manageCertificate(
    userId: string,
    enrollmentId: string,
    courseId: string,
    done: boolean,
    issuedById: string | null = null,
  ): Promise<CertificateDto | null> {
    const existing = await this.repo.findCertificateByEnrollment(enrollmentId);
    if (existing) return mapCertificate(existing, this.apiBase);

    if (!done) return null;

    const user = await this.repo.findUserName(userId);
    const course = await this.repo.findCourseNumber(courseId);
    if (!user || !course) return null;
    // Defense in depth: enrollFree already blocks a course's own instructor
    // from enrolling, so this path shouldn't be reachable for them — but a
    // certificate is a permanent, user-facing artifact, so it's worth a
    // second guard here rather than trusting that invariant alone.
    if (course.instructorId === userId) return null;

    const notifyInput: NotifyInput = {
      userId,
      event: "CERTIFICATE_ISSUED",
      title: "Certificate issued",
      body: course.title
        ? `You completed "${course.title}" — your certificate is ready.`
        : "You completed a course — your certificate is ready.",
      href: "/dashboard/certificates",
    };

    // Org-owned course with saved branding → issue with that branding
    // version, whatever the org's plan. Otherwise (incl. not set up) GRS's.
    const brandingId = course.ownerOrg?.certificateBrandings[0]?.id ?? null;

    let serial = generateCertificateSerial();
    let uniqueId = generateCertificateUniqueId();

    for (let attempt = 0; attempt < MAX_CERTIFICATE_SERIAL_RETRIES; attempt++) {
      try {
        const cert = await this.prisma.$transaction(async (tx) => {
          const created = await this.repo.createCertificate(
            enrollmentId,
            serial,
            uniqueId,
            user.name,
            course.courseNumber,
            tx,
            brandingId,
            issuedById,
          );
          await this.notifications.notify(notifyInput, tx);
          return created;
        });
        void this.notifications
          .notifyEmailAfterCommit(notifyInput)
          .catch(() => undefined);
        return mapCertificate(cert, this.apiBase);
      } catch (e) {
        if (!isUniqueViolation(e)) throw e;
        const raced = await this.repo.findCertificateByEnrollment(enrollmentId);
        if (raced) return mapCertificate(raced, this.apiBase);
        serial = generateCertificateSerial();
        uniqueId = generateCertificateUniqueId();
      }
    }

    throw new Error("Could not allocate certificate serial");
  }

  private buildResult(
    lessonId: string,
    completed: boolean,
    lessonCount: number,
    completedCount: number,
    done: boolean,
    certificate: CertificateDto | null,
  ): ToggleLessonResultDto {
    return {
      lessonId,
      completed,
      completedCount,
      lessonCount,
      progressPct: completionPct(completedCount, lessonCount),
      courseCompleted: done,
      certificate,
    };
  }
}
