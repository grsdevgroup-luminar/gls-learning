import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";

export const orderInclude = { items: true } satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

@Injectable()
export class OrdersRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  // Org-private courses are seat-gated, not for sale — access comes only from
  // a paid org seat (see FEATURE_FLOWS.md §6.5), never a storefront purchase.
  findPublishedCoursesByIds(ids: string[]) {
    return this.prisma.course.findMany({
      where: { id: { in: ids }, status: "PUBLISHED", archivedAt: null, visibility: "PUBLIC" },
      select: { id: true, title: true, basePriceCents: true },
    });
  }

  findPublishedCourseOwnersByIds(ids: string[]) {
    return this.prisma.course.findMany({
      where: { id: { in: ids }, status: "PUBLISHED", archivedAt: null, visibility: "PUBLIC" },
      select: { id: true, instructorId: true },
    });
  }

  findPlatformSettings() {
    return this.prisma.platformSettings.findUnique({
      where: { id: "singleton" },
    });
  }

  findOwnedEnrollments(userId: string, courseIds: string[]) {
    return this.prisma.enrollment.findMany({
      where: { userId, courseId: { in: courseIds } },
      select: { courseId: true },
    });
  }

  createOrder(
    data: Prisma.OrderCreateInput | Prisma.OrderUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).order.create({
      include: orderInclude,
      data,
    });
  }

  /**
   * Idempotency lookup for POST /checkout/session. Scoped to `userId` so two
   * accounts submitting the same client-side key don't collide (the composite
   * unique index enforces this at the DB level as well).
   */
  findOrderByIdempotencyKey(userId: string, idempotencyKey: string) {
    return this.prisma.order.findUnique({
      where: { user_idempotency_key: { userId, idempotencyKey } },
      include: orderInclude,
    });
  }

  findById(orderId: string, tx?: Db) {
    return this.db(tx).order.findUnique({
      where: { id: orderId },
      include: orderInclude,
    });
  }

  findByIdAndUserWithUser(orderId: string, userId: string) {
    return this.prisma.order.findFirst({
      where: { id: orderId, userId },
      include: { ...orderInclude, user: { select: { name: true, email: true } } },
    });
  }

  findByIdWithUser(orderId: string) {
    return this.prisma.order.findUnique({
      where: { id: orderId },
      include: { ...orderInclude, user: { select: { name: true, email: true } } },
    });
  }

  findManyByUser(userId: string) {
    return this.prisma.order.findMany({
      where: { userId },
      include: orderInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  findOrdersPageByUser(
    where: Prisma.OrderWhereInput,
    page: number,
    pageSize: number,
  ) {
    return this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        include: orderInclude,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where }),
    ]);
  }

  aggregatePaidByUser(userId: string) {
    return this.prisma.order.aggregate({
      where: { userId, status: "PAID" },
      _sum: { totalCents: true },
      _count: { _all: true },
    });
  }

  updateOrder(orderId: string, data: Prisma.OrderUpdateInput, tx?: Db) {
    return this.db(tx).order.update({
      where: { id: orderId },
      data,
    });
  }

  findPendingOrdersByUserAndCourseIds(userId: string, courseIds: string[]) {
    return this.prisma.order.findMany({
      where: {
        userId,
        status: "PENDING",
        items: { some: { courseId: { in: courseIds } } },
      },
      include: orderInclude,
      orderBy: { createdAt: "desc" },
    });
  }

  /** Mark an unpaid order abandoned, without racing a successful webhook. */
  markFailedIfPending(orderId: string, userId: string) {
    return this.prisma.order.updateMany({
      where: { id: orderId, userId, status: "PENDING" },
      data: { status: "FAILED" },
    });
  }

  incrementCourseRevenue(courseId: string, priceCents: number, tx?: Db) {
    return this.db(tx).course.update({
      where: { id: courseId },
      data: { revenueCents: { increment: priceCents } },
      select: { instructorId: true },
    });
  }

  incrementInstructorEarnings(instructorUserId: string, priceCents: number, tx?: Db) {
    return this.db(tx).instructorProfile.updateMany({
      where: { userId: instructorUserId },
      data: { earningsCents: { increment: priceCents } },
    });
  }

  incrementStudentTotalSpent(userId: string, totalCents: number, tx?: Db) {
    return this.db(tx).studentProfile.updateMany({
      where: { userId },
      data: { totalSpentCents: { increment: totalCents } },
    });
  }

  incrementCouponUsed(couponCode: string, tx?: Db) {
    return this.db(tx).coupon.update({
      where: { code: couponCode },
      data: { used: { increment: 1 } },
    });
  }

  createCouponRedemption(
    data: Prisma.CouponRedemptionUncheckedCreateInput,
    tx?: Db,
  ) {
    return this.db(tx).couponRedemption.create({ data });
  }
}
