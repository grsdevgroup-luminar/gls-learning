import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";

export const cartInclude = {
  items: {
    orderBy: { createdAt: "asc" as const },
    // Pulled so CartService#toDto can drop an item whose course has since
    // been archived/unpublished/made org-private — otherwise it lingers
    // forever as a "ghost" entry: invisible to any catalog-based lookup
    // (so the cart page shows it as 0 items) while still counted raw by
    // the header badge (which just reads item count, not availability).
    include: {
      course: { select: { status: true, archivedAt: true, visibility: true } },
    },
  },
} satisfies Prisma.CartInclude;

export type CartRow = Prisma.CartGetPayload<{ include: typeof cartInclude }>;

@Injectable()
export class CartRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findByUserId(userId: string, tx?: Db): Promise<CartRow | null> {
    return this.db(tx).cart.findUnique({
      where: { userId },
      include: cartInclude,
    });
  }

  createEmpty(userId: string, tx?: Db): Promise<CartRow> {
    return this.db(tx).cart.create({
      data: { userId },
      include: cartInclude,
    });
  }

  /** Idempotent — @@unique([cartId, courseId]) makes duplicate add a no-op. */
  addItem(cartId: string, courseId: string, tx?: Db) {
    return this.db(tx).cartItem.upsert({
      where: { cartId_courseId: { cartId, courseId } },
      create: { cartId, courseId },
      update: {},
    });
  }

  removeItem(cartId: string, courseId: string, tx?: Db) {
    return this.db(tx).cartItem.deleteMany({ where: { cartId, courseId } });
  }

  clearItems(cartId: string, tx?: Db) {
    return this.db(tx).cartItem.deleteMany({ where: { cartId } });
  }

  setCoupon(cartId: string, couponCode: string | null, tx?: Db) {
    return this.db(tx).cart.update({
      where: { id: cartId },
      data: { couponCode },
      include: cartInclude,
    });
  }

  /** Mirrors setCoupon — mutually exclusive at the service layer (setting one
   *  clears the other), not enforced by the schema itself. */
  setCampaign(cartId: string, campaignCode: string | null, tx?: Db) {
    return this.db(tx).cart.update({
      where: { id: cartId },
      data: { campaignCode },
      include: cartInclude,
    });
  }

  /** Called after checkout success — wipes items + coupon/campaign but keeps
   *  the row. */
  reset(userId: string, tx?: Db) {
    return this.db(tx).cart.update({
      where: { userId },
      data: { couponCode: null, campaignCode: null, items: { deleteMany: {} } },
    });
  }
}
