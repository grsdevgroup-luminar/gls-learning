import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import type {
  AdminCourseAccessGrantDto,
  AdminGrantCourseAccessResultDto,
} from "@grslearning/shared";
import { EnrollmentService } from "../enrollment/enrollment.service";
import { OrdersService } from "../commerce/orders.service";
import { PaymentsService } from "../payment/payments.service";
import { NotificationsService } from "../notifications/notifications.service";
import {
  COURSE_ACCESS_GRANTED,
  COURSE_ACCESS_REMOVED,
  CourseAccessRepository,
} from "./course-access.repository";

/**
 * A platform admin gives a student a course directly, with no order.
 *
 * The grant is an ordinary enrollment created through
 * EnrollmentService.enrollMany (the same path purchases and free enrollments
 * use), so progress, certificates and the access checks all behave as for a
 * bought course. Nothing in checkout, orders, refunds or revenue is touched.
 * Who gave it is recorded in the audit log (written so that a failed write
 * rolls the grant back, never silently skipped), which is also what lets an admin
 * remove it again, and only when the student has no other claim to the course.
 */
@Injectable()
export class AdminCourseAccessService {
  private readonly logger = new Logger(AdminCourseAccessService.name);

  constructor(
    private readonly repo: CourseAccessRepository,
    private readonly enrollment: EnrollmentService,
    private readonly notifications: NotificationsService,
    private readonly payments: PaymentsService,
    private readonly orders: OrdersService,
  ) {}

  /**
   * Settles the student's unpaid orders for this course the same way checkout
   * does before a new purchase: a paid one is fulfilled, an abandoned one is
   * closed. Returns a reason to skip the grant when a payment can still go
   * through, so the student is never charged for a course an admin gave.
   */
  private async pendingPaymentBlock(userId: string, courseId: string): Promise<string | null> {
    const pending = await this.repo.findPendingOrders(userId, courseId);
    let paid = false;
    let open = false;
    for (const order of pending) {
      const resolution = await this.payments.reconcilePendingPayment(order);
      if (resolution.status === "PAID") {
        await this.orders.fulfill(order.id, resolution.providerPaymentId);
        paid = true;
      } else if (resolution.status === "ABANDONED") {
        await this.repo.markOrderFailedIfPending(order.id, userId);
      } else {
        open = true;
      }
    }
    if (paid) return "The student has just paid for this course.";
    if (open)
      return "The student has a payment in progress for this course. Try again once they finish it or it expires.";
    return null;
  }

  private async assertStudent(userId: string) {
    const user = await this.repo.findUser(userId);
    if (!user) throw new NotFoundException("Student not found");
    if (user.role !== "STUDENT")
      throw new BadRequestException("Courses can only be given to student accounts");
  }

  async grant(
    userId: string,
    courseIds: string[],
    adminUserId: string,
  ): Promise<AdminGrantCourseAccessResultDto> {
    await this.assertStudent(userId);
    const ids = [...new Set(courseIds)];
    const [courses, enrollments] = await Promise.all([
      this.repo.findCourses(ids),
      this.repo.findEnrollments(userId, ids),
    ]);
    const courseById = new Map(courses.map((c) => [c.id, c]));
    const enrolled = new Set(enrollments.map((e) => e.courseId));

    const result: AdminGrantCourseAccessResultDto = { granted: [], skipped: [] };
    for (const courseId of ids) {
      const course = courseById.get(courseId);
      const skip = (reason: string) =>
        result.skipped.push({ courseId, courseTitle: course?.title ?? null, reason });

      if (!course || course.revisionOfId || course.status !== "PUBLISHED" || course.archivedAt) {
        skip("Not available: the course isn't published, or it's archived.");
        continue;
      }
      if (course.ownerOrgId) {
        skip("Organization courses can only be given by their own organization.");
        continue;
      }
      if (course.instructorId === userId) {
        skip("The student teaches this course.");
        continue;
      }
      if (enrolled.has(courseId)) {
        skip("The student already has this course.");
        continue;
      }
      const paymentBlock = await this.pendingPaymentBlock(userId, courseId);
      if (paymentBlock) {
        skip(paymentBlock);
        continue;
      }
      const blocked = await this.enrollment.adminGrantBlockReason(userId, courseId);
      if (blocked) {
        skip(`${blocked}. Restore the student's membership under Memberships instead.`);
        continue;
      }

      await this.repo.runTransaction(async (tx) => {
        await this.enrollment.enrollMany(tx, userId, [courseId]);
        await this.repo.recordAccessEvent(
          {
            actorUserId: adminUserId,
            action: COURSE_ACCESS_GRANTED,
            entity: "Course",
            entityId: courseId,
            affectedUserId: userId,
            metadata: { courseTitle: course.title },
          },
          tx,
        );
      });
      result.granted.push({ courseId, courseTitle: course.title });

      // After commit, and never allowed to undo the grant.
      this.notifications
        .notify({
          userId,
          event: "COURSE_ACCESS_GRANTED",
          title: "You have a new course",
          body: `You've been given access to "${course.title}". It's in your dashboard now.`,
          href: "/dashboard",
        })
        .catch((err) => this.logger.warn(`course access notification failed: ${String(err)}`));
    }
    return result;
  }

  /** Why "Remove access" isn't allowed for this course, or null. */
  private async removeBlockedReason(
    userId: string,
    courseId: string,
    hasCertificate: boolean,
  ): Promise<string | null> {
    if (hasCertificate) return "The student has a certificate for this course.";
    if (await this.enrollment.hasUnrefundedPurchase(userId, courseId))
      return "The student paid for this course.";
    if (await this.repo.hasActiveOrgOrPartnerPath(userId, courseId))
      return "The student also has this course through an organization or delivery partner.";
    return null;
  }

  /** Courses an admin gave this student that they still have, newest first. */
  async list(userId: string): Promise<AdminCourseAccessGrantDto[]> {
    await this.assertStudent(userId);
    const events = await this.repo.findGrantEvents(userId);
    // Newest event per course decides whether the grant is still in place.
    const latest = new Map<string, (typeof events)[number]>();
    for (const e of events) if (e.entityId && !latest.has(e.entityId)) latest.set(e.entityId, e);
    const grants = [...latest.values()].filter((e) => e.action === COURSE_ACCESS_GRANTED);
    if (!grants.length) return [];

    const courseIds = grants.map((g) => g.entityId as string);
    const [courses, enrollments, actors] = await Promise.all([
      this.repo.findCourses(courseIds),
      this.repo.findEnrollments(userId, courseIds),
      this.repo.findUsersByIds(
        [...new Set(grants.map((g) => g.actorUserId).filter((id): id is string => !!id))],
      ),
    ]);
    const titleById = new Map(courses.map((c) => [c.id, c.title]));
    const enrollmentByCourse = new Map(enrollments.map((e) => [e.courseId, e]));
    const actorById = new Map(actors.map((a) => [a.id, a.name]));

    const rows: AdminCourseAccessGrantDto[] = [];
    for (const g of grants) {
      const courseId = g.entityId as string;
      const enrollment = enrollmentByCourse.get(courseId);
      // Enrollment gone (course deleted, or removed another way): nothing to show.
      if (!enrollment || !titleById.has(courseId)) continue;
      rows.push({
        courseId,
        courseTitle: titleById.get(courseId) as string,
        grantedAt: g.createdAt.toISOString(),
        grantedBy: g.actorUserId
          ? { id: g.actorUserId, name: actorById.get(g.actorUserId) ?? "Unknown" }
          : null,
        removeBlockedReason: await this.removeBlockedReason(
          userId,
          courseId,
          !!enrollment.certificate,
        ),
      });
    }
    return rows;
  }

  async remove(userId: string, courseId: string, adminUserId: string): Promise<{ ok: true }> {
    await this.assertStudent(userId);
    const [enrollment] = await this.repo.findEnrollments(userId, [courseId]);
    if (!enrollment) throw new NotFoundException("The student doesn't have this course");

    const [latest] = await this.repo.findGrantEvents(userId, courseId);
    if (latest?.action !== COURSE_ACCESS_GRANTED)
      throw new ConflictException("Only courses an admin gave can be removed here");

    const blocked = await this.removeBlockedReason(userId, courseId, !!enrollment.certificate);
    if (blocked) throw new ConflictException(`Access can't be removed. ${blocked}`);

    const [course] = await this.repo.findCourses([courseId]);
    await this.repo.runTransaction(async (tx) => {
      await this.repo.deleteEnrollment(enrollment.id, courseId, tx);
      await this.repo.recordAccessEvent(
        {
          actorUserId: adminUserId,
          action: COURSE_ACCESS_REMOVED,
          entity: "Course",
          entityId: courseId,
          affectedUserId: userId,
          metadata: { courseTitle: course?.title ?? null },
        },
        tx,
      );
    });
    return { ok: true };
  }
}
