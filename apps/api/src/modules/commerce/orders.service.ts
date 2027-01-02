import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { PaymentGateway, Prisma } from "@prisma/client";
import {
  BASE_CURRENCY,
  formatMoney,
  toBaseCents,
  type MyOrderStatsDto,
  type OrderDto,
  type Paginated,
  type SearchQuery,
} from "@grslearning/shared";
import { PrismaService } from "../../prisma/prisma.service";
import { receiptPdf } from "../../common/utils/pdf";
import { EmailService } from "../email/email.service";
import { EnrollmentService } from "../enrollment/enrollment.service";
import {
  DeliveryPartnerService,
  type ReferralConfirmedNotice,
} from "../delivery-partner/delivery-partner.service";
import {
  NotificationsService,
  type NotifyInput,
} from "../notifications/notifications.service";
import { CreditsService } from "../credits/credits.service";
import { OrdersRepository, type OrderRow } from "./orders.repository";
import { CartService } from "./cart.service";
import { OrgSubscriptionActivator, type SubscriptionReversal } from "../billing/org-subscription.activator";
import type { SavedCard } from "../payment/interfaces/payment-gateway.interface";

export interface CreateOrderInput {
  userId: string;
  country?: string;
  gateway: PaymentGateway;
  couponCode: string | null;
  subtotalCents: number;
  discountCents: number;
  creditAppliedCents?: number;
  totalCents: number;
  currency: string;
  items: { courseId: string; title: string; priceCents: number; netPriceCents: number; creditPriceCents: number }[];
  /** Client-supplied Idempotency-Key from POST /checkout/session, if any. */
  idempotencyKey?: string | null;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: OrdersRepository,
    private readonly enrollment: EnrollmentService,
    private readonly deliveryPartners: DeliveryPartnerService,
    private readonly email: EmailService,
    private readonly cart: CartService,
    private readonly notifications: NotificationsService,
    private readonly credits: CreditsService,
    private readonly orgSubscriptions: OrgSubscriptionActivator,
  ) {}

  private toDto(row: OrderRow): OrderDto {
    return {
      id: row.id,
      status: row.status,
      gateway: row.gateway,
      subtotalCents: row.subtotalCents,
      discountCents: row.discountCents,
      creditAppliedCents: row.creditAppliedCents,
      totalCents: row.totalCents,
      currency: row.currency,
      couponCode: row.couponCode,
      items: row.items.map((i) => ({
        id: i.id,
        courseId: i.courseId,
        title: i.titleSnapshot,
        priceCents: i.priceCents,
        netPriceCents: i.netPriceCents,
        creditPriceCents: i.creditPriceCents,
        creditRestoredCents: i.creditRestoredCents,
        refundedCents: i.refundedCents,
      })),
      refundedCents: row.refundedCents,
      createdAt: row.createdAt.toISOString(),
      paidAt: row.paidAt?.toISOString() ?? null,
      partnerCampaignCode: row.campaignCode,
    };
  }

  async createPending(input: CreateOrderInput): Promise<OrderRow> {
    return this.repo.createOrder({
      userId: input.userId,
      country: input.country,
      gateway: input.gateway,
      couponCode: input.couponCode,
      subtotalCents: input.subtotalCents,
      discountCents: input.discountCents,
      creditAppliedCents: input.creditAppliedCents ?? 0,
      totalCents: input.totalCents,
      currency: input.currency,
      status: "PENDING",
      idempotencyKey: input.idempotencyKey ?? null,
      items: {
        create: input.items.map((i) => ({
          courseId: i.courseId,
          titleSnapshot: i.title,
          priceCents: i.priceCents,
          netPriceCents: i.netPriceCents,
          creditPriceCents: i.creditPriceCents,
        })),
      },
    });
  }

  async findById(orderId: string): Promise<OrderRow | null> {
    return this.repo.findById(orderId);
  }

  /**
   * Receipt PDF for one of the caller's own orders. Scoped by `userId` in the
   * query itself — an id from another account is a 404, never a leak — and
   * only settled orders get one (a PENDING order was never charged).
   */
  async receiptPdf(userId: string, orderId: string): Promise<Buffer> {
    const order = await this.repo.findByIdAndUserWithUser(orderId, userId);
    if (!order) throw new NotFoundException("Order not found");
    if (
      order.status !== "PAID" &&
      order.status !== "REFUNDED" &&
      order.status !== "PARTIALLY_REFUNDED"
    )
      throw new BadRequestException("No receipt for an unpaid order");

    return await receiptPdf({
      orderId: order.id,
      buyerName: order.user.name,
      buyerEmail: order.user.email,
      createdAt: order.createdAt,
      paidAt: order.paidAt,
      status: order.status,
      gateway: order.gateway,
      currency: order.currency,
      couponCode: order.couponCode,
      subtotalCents: order.subtotalCents,
      discountCents: order.discountCents,
      creditAppliedCents: order.creditAppliedCents,
      totalCents: order.totalCents,
      refundedCents: order.refundedCents,
      items: order.items.map((i) => ({
        title: i.titleSnapshot,
        priceCents: i.priceCents,
        refundedCents: i.refundedCents,
      })),
    });
  }

  async myOrders(
    userId: string,
    query: SearchQuery,
  ): Promise<Paginated<OrderDto>> {
    const q = query.q?.trim();
    // Restrict to caller's own orders and, when a search term is present,
    // match against the case-sensitive order id or a case-insensitive
    // purchased course title (order items). Order IDs are identifiers, so
    // their letter casing must be preserved during search.
    const where: Prisma.OrderWhereInput = {
      userId,
      ...(q
        ? {
            OR: [
              { id: { contains: q } },
              {
                items: {
                  some: {
                    titleSnapshot: { contains: q, mode: "insensitive" },
                  },
                },
              },
            ],
          }
        : {}),
    };

    const [rows, total] = await this.repo.findOrdersPageByUser(
      where,
      query.page,
      query.pageSize,
    );
    return {
      items: rows.map((r) => this.toDto(r)),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / query.pageSize)),
    };
  }

  /** A single order, scoped to its owner — 404 for another account's order,
   *  never a leak. Powers the checkout success page's fast poll for
   *  payment confirmation (see NOTIFICATION_SYSTEM_PLAN.md). */
  async myOrder(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.repo.findByIdAndUserWithUser(orderId, userId);
    if (!order) throw new NotFoundException("Order not found");
    return this.toDto(order);
  }

  /**
   * Records an explicit provider cancellation. A payment webhook can arrive
   * concurrently, so the repository only changes an order that is still
   * PENDING; a settled order remains settled.
   */
  async cancelPending(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.repo.findByIdAndUserWithUser(orderId, userId);
    if (!order) throw new NotFoundException("Order not found");
    if (order.status === "PENDING") {
      await this.repo.markFailedIfPending(orderId, userId);
    }
    const updated = await this.repo.findById(orderId);
    if (!updated) throw new NotFoundException("Order not found");
    return this.toDto(updated);
  }

  /** Lifetime spend in AUD: legacy USD orders converted at the cutover rate,
   *  partial refunds netted out. */
  async myOrderStats(userId: string): Promise<MyOrderStatsDto> {
    const groups = await this.repo.aggregatePaidByUser(userId);
    return {
      totalSpentCents: groups.reduce(
        (sum, g) =>
          sum +
          toBaseCents((g._sum.totalCents ?? 0) - (g._sum.refundedCents ?? 0), g.currency),
        0,
      ),
      paidCount: groups.reduce((sum, g) => sum + g._count._all, 0),
    };
  }

  /** Org plan payments: take back what a refunded or disputed payment bought. */
  reverseSubscription(order: OrderRow, reversal: SubscriptionReversal): Promise<void> {
    return this.orgSubscriptions.reverse(order, reversal);
  }

  /** The buyer of a paid plan order saved this card for renewals. Returns the
   *  cards that are no longer needed, to remove at the provider. */
  startAutoRenew(order: OrderRow, card: SavedCard): Promise<string[]> {
    return this.orgSubscriptions.startAutoRenew(order, card);
  }

  flagSubscriptionForReview(order: OrderRow, what: string): Promise<void> {
    return this.orgSubscriptions.flagForReview(order, what);
  }

  /**
   * Marks an order paid and grants access. Idempotent and race-safe: the
   * PENDING|FAILED → PAID transition is an atomic claim inside the
   * transaction, so of two concurrent callers (webhook + settle/reconcile)
   * exactly one runs the side effects; PAID/REFUNDED/PARTIALLY_REFUNDED
   * orders are a no-op. A FAILED order is claimable so a late real payment on
   * an abandoned checkout still delivers. This is the ONLY path that creates
   * paid enrollments — invoked exclusively by verified payment signals (or the
   * dev-simulate endpoint).
   *
   * Balances (earnings, revenue, totalSpent, store credit) are held in AUD;
   * a pre-cutover USD order is converted with toBaseCents. Instructor
   * earnings and course revenue are credited at item list price — the
   * platform absorbs coupon/credit discounts (existing revenue-share policy).
   */
  async fulfill(orderId: string, providerPaymentId?: string): Promise<OrderDto> {
    const order = await this.findById(orderId);
    if (!order) throw new NotFoundException("Order not found");
    if (order.status !== "PENDING" && order.status !== "FAILED") return this.toDto(order);
    // Org plan payments have no course items — never run course fulfilment
    // on them (it would treat the empty order as a duplicate and refund it
    // as store credit).
    if (order.purpose === "ORG_SUBSCRIPTION") {
      await this.orgSubscriptions.activate(order, providerPaymentId);
      return this.toDto((await this.findById(orderId))!);
    }

    const base = (cents: number) => toBaseCents(cents, order.currency);
    const courseNames = order.items.map((i) => i.titleSnapshot).join(", ");
    let notifyInput: NotifyInput = {
      userId: order.userId,
      event: "ORDER_PAID",
      title: "Payment confirmed",
      body: `Your order for ${courseNames} is paid — you're enrolled.`,
      href: "/dashboard/billing",
    };

    let referralNotice: ReferralConfirmedNotice | null = null;
    const outcome = await this.prisma.$transaction(async (tx) => {
      const claim = await this.repo.claimForPayment(orderId, providerPaymentId, tx);
      if (claim.count === 0) return "noop" as const;

      // Every course already paid for through another order (e.g. the buyer
      // switched gateway, then also completed the abandoned session): keep
      // the money as AUD store credit instead of silently pocketing it.
      const courseIds = order.items.map((i) => i.courseId);
      const paidElsewhere = await this.repo.findCoursesPaidElsewhere(
        order.userId,
        courseIds,
        order.id,
        tx,
      );
      if (courseIds.every((id) => paidElsewhere.has(id))) {
        await this.repo.updateOrder(
          orderId,
          { status: "REFUNDED", refundedCents: order.totalCents },
          tx,
        );
        if (order.totalCents > 0) {
          await this.credits.grantDuplicatePayment(
            {
              userId: order.userId,
              amountCents: base(order.totalCents),
              currency: BASE_CURRENCY,
              orderId: order.id,
              comment: `Duplicate payment of ${order.currency} ${(order.totalCents / 100).toFixed(2)} for already-owned course(s) — returned as store credit`,
            },
            tx,
          );
        }
        notifyInput = {
          userId: order.userId,
          event: "ORDER_REFUNDED",
          title: "Duplicate payment credited",
          body: `You already own ${courseNames}, so your payment of ${formatMoney(order.totalCents, order.currency)} was added to your store credit.`,
          href: "/dashboard/credits",
        };
        await this.notifications.notify(notifyInput, tx);
        // Nothing was sold, so an attributed partner commission can never be earned.
        await this.deliveryPartners.closeUnearnedReferral(order.id, tx);
        return "duplicate" as const;
      }

      await this.enrollment.enrollMany(tx, order.userId, courseIds);

      // In-app write only — enqueuing the email here (inside the transaction)
      // risks a send before/without a commit, since BullMQ writes to Redis
      // immediately. The email fan-out happens after this block resolves.
      await this.notifications.notify(notifyInput, tx);

      for (const item of order.items) {
        const course = await this.repo.incrementCourseRevenue(
          item.courseId,
           base(item.netPriceCents ?? item.priceCents),
          tx,
        );
        await this.repo.incrementInstructorEarnings(
          course.instructorId,
           base(item.netPriceCents ?? item.priceCents),
          tx,
        );
        // In-app only (P3, no email) — see NOTIFICATION_SYSTEM_PLAN.md's
        // Phase 3 taxonomy. Never fanned out post-commit, unlike ORDER_PAID.
        await this.notifications.notify(
          {
            userId: course.instructorId,
            event: "COURSE_NEW_ENROLLMENT",
            title: "New enrollment",
            body: `A student enrolled in "${item.titleSnapshot}".`,
            // The sale itself, not the course editor: earnings → sales history
            // filtered to this course.
            href: `/instructor/earnings?course=${encodeURIComponent(item.courseId)}#sales-history`,
            skipEmail: true,
          },
          tx,
        );
      }

      // In-app only, no email — same Phase 3 ambient pattern as
      // COURSE_NEW_ENROLLMENT above. Admins already have an opt-in email
      // alert for new enrollments (AdminAlertsService.newEnrollment); this is
      // the in-app feed the admin notification bell was missing entirely.
      await this.notifications.notifyAdmins(
        {
          event: "ORDER_NEW_PURCHASE",
          title: "New course purchase",
          body: `A student purchased ${courseNames} for ${formatMoney(order.totalCents, order.currency)}.`,
          href: "/admin/orders",
          skipEmail: true,
        },
        tx,
      );

      await this.repo.incrementStudentTotalSpent(
        order.userId,
        base(order.totalCents),
        tx,
      );

      if (order.couponCode) {
        await this.repo.incrementCouponUsed(order.couponCode, tx);
        await this.repo.createCouponRedemption(
          {
            couponCode: order.couponCode,
            orderId: order.id,
            userId: order.userId,
          },
          tx,
        );
      }

      // Debit store credit in the same tx as the →PAID transition, so a
      // rollback keeps the ledger in sync with the order. Credit is held in
      // AUD only. Always debit the FULL amount the order was discounted by:
      // capping at the current balance let a FAILED order paid late (its
      // gateway session still open) ride on credit another order already
      // spent. A shortfall leaves a negative balance — a debt that future
      // grants pay down; checkout's availableCredit floors it at 0.
      if (order.creditAppliedCents > 0) {
        await this.credits.spendAtCheckout(
          {
            userId: order.userId,
            amountCents: base(order.creditAppliedCents),
            currency: BASE_CURRENCY,
            orderId: order.id,
          },
          tx,
        );
      }

      // Payment settled — the cart that produced this order is no longer valid.
      // Same transaction as fulfilment so a rollback keeps the cart intact.
      await this.cart.resetOnFulfilled(order.userId, tx);

      // Credit the attributed delivery-partner commission in the same
      // transaction: confirming it afterwards could be lost to a crash or
      // error, and a retried webhook finds the order already PAID (no-op).
      referralNotice = await this.deliveryPartners.confirmReferralInTx(order.id, tx);
      return "paid" as const;
    });

    if (outcome === "noop") {
      const current = await this.findById(orderId);
      return this.toDto(current!);
    }

    // The commission was credited inside the transaction; tell the partner now it has committed.
    this.deliveryPartners.notifyReferralConfirmed(referralNotice);

    const updated = await this.findById(orderId);

    // Receipt email and the notification email — both fire-and-forget now
    // that the transaction has actually committed: the purchase is already
    // complete and neither send failing should turn a paid order into an
    // error response. (emailReceipt skips non-PAID orders.)
    void this.emailReceipt(orderId).catch(() => undefined);
    void this.notifications.notifyEmailAfterCommit(notifyInput).catch(() => undefined);

    return this.toDto(updated!);
  }

  private async emailReceipt(orderId: string): Promise<void> {
    const order = await this.repo.findByIdWithUser(orderId);
    if (!order || order.status !== "PAID") return;
    const pdf = await this.receiptPdf(order.userId, orderId);
    await this.email.sendReceipt(
      order.user.email,
      order.user.name,
      {
        id: order.id,
        totalCents: order.totalCents,
        currency: order.currency,
        items: order.items.map((i) => ({ title: i.titleSnapshot })),
      },
      pdf,
    );
  }
}
