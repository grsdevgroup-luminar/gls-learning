import { Injectable } from "@nestjs/common";
import { InstructorStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";
import { saleSelect } from "./instructor-sales";

@Injectable()
export class InstructorRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findUserByIdOrThrow(userId: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });
  }

  /** One open role application per account: a pending delivery partner
   *  application blocks applying to teach until an admin reviews it. */
  findPendingDeliveryPartnerApplication(userId: string) {
    return this.prisma.deliveryPartnerApplication.findFirst({
      where: { userId, status: "PENDING" },
      select: { id: true },
    });
  }

  findPendingApplication(userId: string) {
    return this.prisma.instructorApplication.findFirst({
      where: { userId, status: "PENDING" },
    });
  }

  /** Most recent application regardless of status — lets `myProfile()`
   *  reflect a pending or rejected application before any InstructorProfile
   *  row exists (that row is only created on approval). */
  findLatestApplicationByUser(userId: string) {
    return this.prisma.instructorApplication.findFirst({
      where: { userId },
      orderBy: { appliedAt: "desc" },
    });
  }

  createApplication(data: Prisma.InstructorApplicationUncheckedCreateInput) {
    return this.prisma.instructorApplication.create({ data });
  }

  attachPendingCv(
    applicationId: string,
    userId: string,
    data: Pick<Prisma.InstructorApplicationUpdateManyMutationInput, "cvKey" | "cvName" | "cvSizeLabel">,
  ) {
    return this.prisma.instructorApplication.updateMany({
      where: { id: applicationId, userId, status: "PENDING" },
      data,
    });
  }

  findPendingNameChangeRequest(userId: string, tx?: Db) {
    return this.db(tx).instructorNameChangeRequest.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { requestedAt: "desc" },
      include: { user: { select: { email: true } } },
    });
  }

  findPendingExpertiseChangeRequest(userId: string, tx?: Db) {
    return this.db(tx).instructorExpertiseChangeRequest.findFirst({
      where: { userId, status: "PENDING" },
      orderBy: { requestedAt: "desc" },
      include: { user: { select: { email: true } } },
    });
  }

  findLastRejectedExpertiseChangeRequest(userId: string) {
    return this.prisma.instructorExpertiseChangeRequest.findFirst({
      where: { userId, status: "REJECTED" },
      orderBy: { reviewedAt: "desc" },
      include: { user: { select: { email: true } } },
    });
  }

  createExpertiseChangeRequest(
    data: Prisma.InstructorExpertiseChangeRequestUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorExpertiseChangeRequest.create({
      data,
      include: { user: { select: { email: true } } },
    });
  }

  findExpertiseChangeRequestById(id: string) {
    return this.prisma.instructorExpertiseChangeRequest.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
  }

  findExpertiseChangeRequestsPage(
    where: Prisma.InstructorExpertiseChangeRequestWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.instructorExpertiseChangeRequest.findMany({
        where,
        include: { user: { select: { email: true } } },
        orderBy: { requestedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.instructorExpertiseChangeRequest.count({ where }),
    ]);
  }

  updateExpertiseChangeRequest(
    id: string,
    data: Prisma.InstructorExpertiseChangeRequestUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorExpertiseChangeRequest.update({
      where: { id },
      data,
      include: { user: { select: { email: true } } },
    });
  }
  findLastRejectedNameChangeRequest(userId: string) {
    return this.prisma.instructorNameChangeRequest.findFirst({
      where: { userId, status: "REJECTED" },
      orderBy: { reviewedAt: "desc" },
      include: { user: { select: { email: true } } },
    });
  }

  createNameChangeRequest(
    data: Prisma.InstructorNameChangeRequestUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorNameChangeRequest.create({
      data,
      include: { user: { select: { email: true } } },
    });
  }

  findNameChangeRequestById(id: string) {
    return this.prisma.instructorNameChangeRequest.findUnique({
      where: { id },
      include: { user: { select: { email: true } } },
    });
  }

  findNameChangeRequestsPage(
    where: Prisma.InstructorNameChangeRequestWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.instructorNameChangeRequest.findMany({
        where,
        include: { user: { select: { email: true } } },
        orderBy: { requestedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.instructorNameChangeRequest.count({ where }),
    ]);
  }

  updateNameChangeRequest(
    id: string,
    data: Prisma.InstructorNameChangeRequestUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorNameChangeRequest.update({
      where: { id },
      data,
      include: { user: { select: { email: true } } },
    });
  }

  updateUserName(userId: string, name: string, tx?: Db) {
    return this.db(tx).user.update({
      where: { id: userId },
      data: { name, nameChangeCount: { increment: 1 } },
    });
  }
  findApprovedInstructorsRoster() {
    return this.prisma.user.findMany({
      where: { instructorProfile: { status: InstructorStatus.APPROVED } },
      include: { instructorProfile: true },
      orderBy: { instructorProfile: { ratingAvg: "desc" } },
    });
  }

  findPublishedCourseStatsByInstructorIds(instructorIds: string[]) {
    return this.prisma.course.findMany({
      where: { instructorId: { in: instructorIds }, status: "PUBLISHED", archivedAt: null },
      select: {
        instructorId: true,
        studentCount: true,
        ratingAvg: true,
        reviewCount: true,
        ratingWeightedCount: true,
      },
    });
  }
  findApprovedProfileByUserId(userId: string) {
    return this.prisma.user.findFirst({
      where: {
        id: userId,
        instructorProfile: { status: InstructorStatus.APPROVED },
      },
      include: { instructorProfile: true },
    });
  }

  findInstructorProfilesPage(
    where: Prisma.UserWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        include: { instructorProfile: true },
        orderBy: { instructorProfile: { ratingAvg: "desc" } },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.user.count({ where }),
    ]);
  }

  findUserWithProfile(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      include: { instructorProfile: true },
    });
  }

  updateUserAvatar(userId: string, avatar: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { avatar },
    });
  }

  updateInstructorProfile(
    userId: string,
    data: Prisma.InstructorProfileUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorProfile.update({
      where: { userId },
      data,
    });
  }

  findLatestApplicationByUserWithDb(userId: string, tx?: Db) {
    return this.db(tx).instructorApplication.findFirst({
      where: { userId },
      orderBy: { appliedAt: "desc" },
    });
  }
  findApplicationsPage(
    where: Prisma.InstructorApplicationWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.instructorApplication.findMany({
        where,
        orderBy: { appliedAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.instructorApplication.count({ where }),
    ]);
  }

  applicationStatusCounts() {
    return this.prisma.$transaction([
      this.prisma.instructorApplication.count({ where: { status: "PENDING" } }),
      this.prisma.instructorApplication.count({
        where: { status: "APPROVED" },
      }),
      this.prisma.instructorApplication.count({
        where: { status: "REJECTED" },
      }),
    ]);
  }

  findApplicationById(appId: string) {
    return this.prisma.instructorApplication.findUnique({
      where: { id: appId },
    });
  }

  updateApplication(
    appId: string,
    data: Prisma.InstructorApplicationUpdateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorApplication.update({
      where: { id: appId },
      data,
    });
  }

  updateUserRole(userId: string, role: "INSTRUCTOR", tx?: Db) {
    return this.db(tx).user.update({
      where: { id: userId },
      data: { role },
    });
  }

  /** Live instructor rollup. Public profiles can request only courses visible in
   * the public catalog; authenticated instructor views include all published
   * courses. Learners are distinct across courses and exclude abandoned enrollments. */
  async computeInstructorStats(instructorId: string, publicOnly = false) {
    const courseWhere = {
      instructorId,
      status: "PUBLISHED" as const,
      archivedAt: null,
      ...(publicOnly ? { visibility: "PUBLIC" as const } : {}),
    };
    const [courses, learners] = await Promise.all([
      this.prisma.course.findMany({
        where: courseWhere,
        select: {
          ratingAvg: true,
          reviewCount: true,
          ratingWeightedCount: true,
        },
      }),
      this.prisma.enrollment.findMany({
        where: {
          status: { in: ["IN_PROGRESS", "COMPLETED"] },
          course: courseWhere,
        },
        select: { userId: true },
        distinct: ["userId"],
      }),
    ]);
    let ratingSum = 0;
    let reviewSum = 0;
    for (const c of courses) {
      const weight =
        c.ratingWeightedCount > 0 ? c.ratingWeightedCount : c.reviewCount;
      ratingSum += c.ratingAvg * weight;
      reviewSum += weight;
    }
    return {
      courseCount: courses.length,
      studentCount: learners.length,
      ratingAvg: reviewSum > 0 ? ratingSum / reviewSum : 0,
    };
  }
  upsertInstructorProfile(
    userId: string,
    update: Prisma.InstructorProfileUpdateInput,
    create: Prisma.InstructorProfileUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).instructorProfile.upsert({
      where: { userId },
      update,
      create,
    });
  }

  // ── sales history ─────────────────────────────────────────────────────────
  findSalesPage(where: Prisma.OrderItemWhereInput, skip: number, take: number) {
    return this.prisma.$transaction([
      this.prisma.orderItem.findMany({
        where,
        select: saleSelect,
        orderBy: [
          { order: { paidAt: { sort: "desc", nulls: "last" } } },
          { order: { createdAt: "desc" } },
          { id: "desc" },
        ],
        skip,
        take,
      }),
      this.prisma.orderItem.count({ where }),
    ]);
  }

  /** The instructor's courses, for labelling the per-course breakdown. */
  findCourseLabels(instructorId: string) {
    return this.prisma.course.findMany({
      where: { instructorId },
      select: { id: true, title: true, status: true, archivedAt: true },
    });
  }

  /** Every matching sale, for totals and the monthly breakdown. */
  findAllSales(where: Prisma.OrderItemWhereInput) {
    return this.prisma.orderItem.findMany({ where, select: saleSelect });
  }
}
