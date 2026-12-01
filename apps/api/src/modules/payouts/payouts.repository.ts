import { Injectable } from "@nestjs/common";
import { Payout, PayoutStatus, Prisma } from "@prisma/client";
import type { AdminPayoutQuery, PayoutAccountInput } from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import type { Db } from "../../common/types";

@Injectable()
export class PayoutsRepository {
  constructor(private readonly prisma: PrismaService) {}

  private db(tx?: Db) {
    return tx ?? this.prisma;
  }

  findPayeeContext(userId: string) {
    return Promise.all([
      this.prisma.instructorProfile.findUnique({ where: { userId } }),
      this.prisma.deliveryPartner.findUnique({ where: { userId } }),
    ]);
  }

  findPayoutAccount(userId: string) {
    return this.prisma.payoutAccount.findUnique({ where: { userId } });
  }

  findBalanceInputs(userId: string, openStatuses: PayoutStatus[]) {
    return Promise.all([
      this.prisma.payoutAccount.findUnique({ where: { userId } }),
      this.prisma.payout.aggregate({
        where: { payeeUserId: userId, status: "PAID" },
        _sum: { amountCents: true },
      }),
      this.prisma.payout.aggregate({
        where: { payeeUserId: userId, status: { in: openStatuses } },
        _sum: { amountCents: true },
      }),
    ]);
  }

  upsertPayoutAccount(userId: string, input: PayoutAccountInput) {
    return this.prisma.payoutAccount.upsert({
      where: { userId },
      update: input,
      create: { userId, ...input },
    });
  }

  createPayout(data: Prisma.PayoutUncheckedCreateInput) {
    return this.prisma.payout.create({ data });
  }

  /** Looks up the payee's email — needed by the Stripe onboarding flow to
   *  pre-fill the connected-account creation. */
  findUserEmail(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true },
    });
  }

  findMyPayouts(userId: string) {
    return this.prisma.payout.findMany({
      where: { payeeUserId: userId },
      orderBy: { requestedAt: "desc" },
      include: { payee: { select: { name: true, email: true } } },
    });
  }

  findAll(filters: AdminPayoutQuery = {}) {
    const { status, payeeType, q, from, to } = filters;
    const requestedAt =
      from || to
        ? {
            ...(from && { gte: new Date(from) }),
            ...(to && { lte: new Date(to) }),
          }
        : undefined;
    const search = q
      ? {
          OR: [
            { payee: { name: { contains: q, mode: "insensitive" as const } } },
            { payee: { email: { contains: q, mode: "insensitive" as const } } },
            { destination: { contains: q, mode: "insensitive" as const } },
          ],
        }
      : undefined;
    const where: Prisma.PayoutWhereInput = {
      ...(status && { status }),
      ...(payeeType && { payeeType }),
      ...(requestedAt && { requestedAt }),
      ...(search && search),
    };
    return this.prisma.payout.findMany({
      where,
      orderBy: [{ status: "asc" }, { requestedAt: "desc" }],
      include: { payee: { select: { name: true, email: true } } },
    });
  }

  findPayoutById(id: string) {
    return this.prisma.payout.findUnique({ where: { id } });
  }

  /** With `fromStatus`, the update only applies while the row is still in
   *  that status (a compare-and-set claim); otherwise Prisma throws P2025. */
  updatePayoutWithPayee(
    id: string,
    data: Prisma.PayoutUpdateInput,
    tx?: Db,
    fromStatus?: PayoutStatus,
  ) {
    return this.db(tx).payout.update({
      where: { id, ...(fromStatus && { status: fromStatus }) },
      data,
      include: { payee: { select: { name: true, email: true } } },
    });
  }

  findDeliveryPartnerIdByUser(userId: string, tx?: Db) {
    return this.db(tx).deliveryPartner.findUnique({
      where: { userId },
      select: { id: true },
    });
  }

  applyPartnerPayoutSettlement(partnerId: string, amountCents: number, tx?: Db) {
    return this.db(tx).deliveryPartner.update({
      where: { id: partnerId },
      data: {
        pendingEarningsCents: { decrement: amountCents },
        paidEarningsCents: { increment: amountCents },
      },
    });
  }

  /** Referrals that have ever counted toward a payout, oldest first — the
   *  order payouts are allocated against (see `referralIdsCoveredByPayouts`). */
  findPayableReferrals(partnerId: string, tx?: Db) {
    return this.db(tx).deliveryPartnerReferral.findMany({
      where: { partnerId, status: { in: ["CONFIRMED", "PAID"] } },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true, status: true, commissionCents: true, reversedCents: true },
    });
  }

  markReferralsPaid(ids: string[], tx?: Db) {
    return this.db(tx).deliveryPartnerReferral.updateMany({
      where: { id: { in: ids }, status: "CONFIRMED" },
      data: { status: "PAID" },
    });
  }
}
