import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";
import { orderInclude } from "../commerce/orders.repository";

/** Audit actions that mark a platform admin's direct course grant. The latest
 *  of the two for a (student, course) pair says whether the grant is still in
 *  place, so no extra column is needed on Enrollment. */
export const COURSE_ACCESS_GRANTED = "COURSE_ACCESS_GRANTED";
export const COURSE_ACCESS_REMOVED = "COURSE_ACCESS_REMOVED";

@Injectable()
export class CourseAccessRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  runTransaction<T>(fn: (tx: Db) => Promise<T>) {
    return this.prisma.$transaction(fn);
  }

  findUser(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
  }

  findCourses(courseIds: string[]) {
    return this.prisma.course.findMany({
      where: { id: { in: courseIds } },
      select: {
        id: true,
        title: true,
        status: true,
        archivedAt: true,
        ownerOrgId: true,
        instructorId: true,
        revisionOfId: true,
      },
    });
  }

  findEnrollments(userId: string, courseIds: string[]) {
    return this.prisma.enrollment.findMany({
      where: { userId, courseId: { in: courseIds }, type: "ONLINE" },
      select: { id: true, courseId: true, certificate: { select: { id: true } } },
    });
  }

  /** Grant/removal audit rows for this student, newest first. */
  findGrantEvents(userId: string, courseId?: string) {
    return this.prisma.auditLog.findMany({
      where: {
        affectedUserId: userId,
        entity: "Course",
        action: { in: [COURSE_ACCESS_GRANTED, COURSE_ACCESS_REMOVED] },
        ...(courseId ? { entityId: courseId } : {}),
      },
      orderBy: { createdAt: "desc" },
      select: { action: true, entityId: true, actorUserId: true, createdAt: true },
    });
  }

  /** The student's unpaid orders that include this course, newest first. */
  findPendingOrders(userId: string, courseId: string) {
    return this.prisma.order.findMany({
      where: { userId, status: "PENDING", items: { some: { courseId } } },
      include: orderInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  /** Same as checkout: close an unpaid order whose payment session is gone,
   *  without racing a webhook that is marking it paid. */
  markOrderFailedIfPending(orderId: string, userId: string) {
    return this.prisma.order.updateMany({
      where: { id: orderId, userId, status: "PENDING" },
      data: { status: "FAILED" },
    });
  }

  /** Writes the grant/removal record in the caller's transaction. Unlike
   *  AuditService.record this does NOT swallow errors: the record is what the
   *  Courses tab and "Remove access" rely on, so if it can't be written the
   *  whole grant or removal must fail and roll back with it. */
  recordAccessEvent(
    input: {
      actorUserId: string;
      action: typeof COURSE_ACCESS_GRANTED | typeof COURSE_ACCESS_REMOVED;
      entity: "Course";
      entityId: string;
      affectedUserId: string;
      metadata: { courseTitle: string | null };
    },
    tx: Db,
  ) {
    return tx.auditLog.create({ data: input });
  }

  findUsersByIds(ids: string[]) {
    return this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
  }

  /** Whether the student currently holds this course through an active
   *  (not removed) organization or delivery-partner membership. */
  async hasActiveOrgOrPartnerPath(userId: string, courseId: string): Promise<boolean> {
    const [org, partner] = await Promise.all([
      this.prisma.courseOrgAssignment.count({
        where: { courseId, org: { members: { some: { userId, removedAt: null } } } },
      }),
      this.prisma.deliveryPartnerCourseAssignment.count({
        where: { courseId, members: { some: { userId, removedAt: null } } },
      }),
    ]);
    return org + partner > 0;
  }

  /** Removes the enrollment (its lesson progress cascades) and reverses the
   *  student counters that EnrollmentService.enrollMany incremented. */
  async deleteEnrollment(enrollmentId: string, courseId: string, tx: Db) {
    const { count } = await tx.enrollment.deleteMany({ where: { id: enrollmentId } });
    if (!count) return 0;
    const course = await tx.course.findUnique({
      where: { id: courseId },
      select: { instructorId: true },
    });
    await tx.course.updateMany({
      where: { id: courseId, studentCount: { gt: 0 } },
      data: { studentCount: { decrement: 1 } },
    });
    if (course) {
      await this.db(tx).instructorProfile.updateMany({
        where: { userId: course.instructorId, studentCount: { gt: 0 } },
        data: { studentCount: { decrement: 1 } },
      });
    }
    return count;
  }
}
