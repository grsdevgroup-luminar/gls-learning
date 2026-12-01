import {
  BadRequestException, ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  BASE_CURRENCY,
  nameFor,
  toBaseCents,
  type CheckoutQuoteInput,
  type CheckoutSessionInput,
  type CheckoutSessionDto,
  type PaymentGatewayAvailabilityDto,
  type QuoteDto,
  type QuoteLineDto,
  type RegionRow,
} from "@grslearning/shared";
import { UsersService } from "../users/users.service";
import { GeoIpService } from "../geoip/geoip.service";
import { PricingService } from "./pricing.service";
import { CouponsService } from "./coupons.service";
import { OrdersService } from "./orders.service";
import { OrdersRepository, type OrderRow } from "./orders.repository";
import { PaymentsService } from "../payment/payments.service";
import { DeliveryPartnerService } from "../delivery-partner/delivery-partner.service";
import { CreditsService } from "../credits/credits.service";
import { CodeResolverService } from "./code-resolver.service";

/** Only `[A-Za-z0-9_-]{1,128}` allowed. Anything else is a client bug or an
 *  attempt to abuse the unique index with pathological inputs. */
const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{1,128}$/;

/** Card networks/Stripe refuse charges below A$0.50. */
const MIN_CHARGE_CENTS = 50;

@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly repo: OrdersRepository,
    private readonly pricing: PricingService,
    private readonly coupons: CouponsService,
    private readonly orders: OrdersService,
    private readonly payments: PaymentsService,
    private readonly deliveryPartners: DeliveryPartnerService,
    private readonly users: UsersService,
    private readonly geoIp: GeoIpService,
    private readonly credits: CreditsService,
    private readonly codeResolver: CodeResolverService,
  ) {}

  async checkCode(code: string): Promise<{ exists: boolean }> {
    const type = await this.codeResolver.resolveType(code.trim().toUpperCase());
    return { exists: type !== "unknown" };
  }

  private async buildLines(courseIds: string[], region: RegionRow): Promise<QuoteLineDto[]> {
    const courses = await this.repo.findPublishedCoursesByIds(courseIds);
    const lines = courses.map((c) => ({
      courseId: c.id,
      title: c.title,
      basePriceCents: c.basePriceCents,
      priceCents: this.pricing.priceForCourse(c.basePriceCents, region),
    }));
    return lines;
  }

  /** Public quote. The pricing region is always resolved server-side (profile
   *  country, else GeoIP of `ip`, else AU) — never taken from the client. */
  async quote(input: CheckoutQuoteInput, userId: string | undefined, ip: string | null): Promise<QuoteDto> {
    const ctx = await this.pricing.resolveContext({ userId, ip });
    // Price the same course set createSession will charge: owned courses are
    // dropped there, so quoting them would make expectedTotalCents 409 forever.
    if (userId) {
      const owned = new Set(
        (await this.repo.findOwnedEnrollments(userId, input.courseIds)).map((o) => o.courseId),
      );
      if (owned.size) input = { ...input, courseIds: input.courseIds.filter((id) => !owned.has(id)) };
    }
    return this.buildQuote(input, userId, ctx.region);
  }

  private async buildQuote(
    input: CheckoutQuoteInput,
    userId: string | undefined,
    region: RegionRow,
  ): Promise<QuoteDto> {
    if (userId) await this.assertCanPurchase(userId, input.courseIds);

    const lines = await this.buildLines(input.courseIds, region);
    const subtotalCents = lines.reduce((s, l) => s + l.priceCents, 0);
    const lineInputs = lines.map((l) => ({ courseId: l.courseId, priceCents: l.priceCents }));

    let discountCents = 0;
    let appliedCode: QuoteDto["appliedCode"] = null;
    const code = input.code?.trim().toUpperCase();
    if (code) {
      // Resolved once here so CheckoutService and CartService never disagree
      // about a code's type — see CodeResolverService's doc comment.
      const type = await this.codeResolver.resolveType(code);
      if (type === "campaign") {
        const ev = await this.deliveryPartners.evaluateCampaign(code, lineInputs);
        discountCents = ev.discountCents;
        appliedCode = {
          type: "CAMPAIGN",
          code,
          valid: ev.result.ok,
          message: ev.result.message,
          discountCents: ev.discountCents,
          partnerName: ev.result.campaign?.partnerName ?? null,
          scope: (ev.result.campaign?.scope ?? "GLOBAL") as "GLOBAL" | "SPECIFIC",
          eligibleCourseIds: ev.eligibleCourseIds,
        };
      } else {
        // Unresolved codes fall through here too, so an invalid code still
        // surfaces the existing "that code isn't valid" coupon message.
        const ev = await this.coupons.evaluate(code, lineInputs);
        discountCents = ev.discountCents;
        appliedCode = {
          type: "COUPON",
          code,
          valid: ev.result.ok,
          message: ev.result.message,
          discountCents: ev.discountCents,
        };
      }
    }

    const currency = BASE_CURRENCY;
    const afterCoupon = Math.max(0, subtotalCents - discountCents);

    // Store credit is only meaningful for authenticated callers. Balance is
    // aggregated over the ledger — SUM of signed rows. Anonymous quotes always
    // report zero balance and cannot apply credit.
    const availableCreditCents = userId
      ? await this.availableCredit(userId, input.courseIds)
      : 0;
    const creditAppliedCents =
      input.applyCredit && userId
        ? Math.min(availableCreditCents, afterCoupon)
        : 0;
    const totalCents = Math.max(0, afterCoupon - creditAppliedCents);

    return {
      lines,
      subtotalCents,
      discountCents,
      creditAppliedCents,
      availableCreditCents,
      totalCents,
      currency,
      regionCode: region.code,
      appliedCode,
    };
  }

  /** AUD ledger balance minus credit already promised to the user's other
   *  PENDING orders (credit is only debited at fulfil), so one balance can't
   *  discount two open checkouts.
   *  ponytail: check-then-insert — two createSession calls racing in the same
   *  instant can still both see the full balance (fulfil then caps the spend).
   *  Upgrade path: a HOLD ledger row written in createPending under a per-user
   *  lock, released when the order FAILs. Also: an abandoned PENDING order
   *  keeps its credit held for at most the 24h gateway session TTL. */
  private async availableCredit(userId: string, courseIds: string[]): Promise<number> {
    const [balance, holds] = await Promise.all([
      this.credits.getBalance(userId, BASE_CURRENCY),
      this.repo.findPendingCreditHolds(userId, courseIds),
    ]);
    const held = holds.reduce(
      (sum, o) => sum + toBaseCents(o.creditAppliedCents, o.currency),
      0,
    );
    return Math.max(0, balance - held);
  }

  private async assertCanPurchase(userId: string, courseIds: string[]): Promise<void> {
    if (await this.users.hasDeliveryPartnerApplicantStatus(userId)) {
      throw new ForbiddenException("Course purchases are unavailable for delivery partner applicants");
    }
    if (await this.users.hasPendingRoleApplication(userId)) {
      throw new ForbiddenException(
        "Course purchases are unavailable while your application is pending",
      );
    }
    const courses = await this.repo.findPublishedCourseOwnersByIds([...new Set(courseIds)]);
    if (courses.some((course) => course.instructorId === userId)) {
      throw new ForbiddenException("Instructors cannot purchase their own courses");
    }
  }

  /** Admin gateway kill-switch (PlatformSettings). Enforced here, server-side —
   *  the storefront hiding a button is not a control. */
  private async assertGatewayEnabled(
    gateway: "STRIPE" | "PAYPAL" | "SSLCOMMERZ",
  ) {
    const settings = await this.repo.findPlatformSettings();
    if (!settings) return; // never configured — nothing disabled yet
    const enabled =
      gateway === "STRIPE"
        ? settings.stripeEnabled
        : gateway === "PAYPAL"
          ? settings.paypalEnabled
          : settings.sslcommerzEnabled;
    if (!enabled) {
      const label =
        gateway === "STRIPE"
          ? "Card"
          : gateway === "PAYPAL"
            ? "PayPal"
            : "SSLCommerz";
      throw new BadRequestException(
        `${label} payments are currently unavailable`,
      );
    }
  }

  async availableGateways(): Promise<PaymentGatewayAvailabilityDto> {
    const settings = await this.repo.findPlatformSettings();
    return {
      stripeEnabled: settings?.stripeEnabled ?? true,
      paypalEnabled: settings?.paypalEnabled ?? true,
      sslcommerzEnabled: settings?.sslcommerzEnabled ?? true,
    };
  }
  async createSession(
    userId: string,
    input: CheckoutSessionInput,
    clientIpAddress: string | null,
    idempotencyKey?: string,
  ): Promise<CheckoutSessionDto> {
    await this.assertGatewayEnabled(input.gateway);
    // Enforce ownership rules before idempotency replay so an old order cannot
    // bypass the current business rule through a repeated request.
    await this.assertCanPurchase(userId, input.courseIds);

    // Idempotency: replayed requests with the same key resolve to the same
    // Order, and — if we already spun up a gateway session — the same redirect
    // URL. A payload mismatch means the client reused a key across two
    // different carts; that's a bug on their side, refuse rather than leak a
    // stale session.
    const key = this.normalizeIdempotencyKey(idempotencyKey);
    if (key) {
      const existing = await this.repo.findOrderByIdempotencyKey(userId, key);
      if (existing) {
        this.assertSamePayload(existing, input);
        return this.resurrectSession(existing);
      }
    }
    await this.assertCheckoutLocation(userId, clientIpAddress);

    // Never sell a course the user already owns.
    const owned = await this.repo.findOwnedEnrollments(userId, input.courseIds);
    const ownedSet = new Set(owned.map((o) => o.courseId));
    const purchasableCourseIds = [...new Set(input.courseIds)].filter(
      (id) => !ownedSet.has(id),
    );
    if (purchasableCourseIds.length === 0)
      throw new BadRequestException("You already own these courses");

    // Reconcile any existing provider sessions before deciding whether a new
    // checkout can be created. This keeps completed or abandoned payments from
    // blocking a later attempt.
    const pendingOrders =
      await this.repo.findPendingOrdersByUserAndCourseIds(
        userId,
        purchasableCourseIds,
      );
    for (const pendingOrder of pendingOrders) {
      const resolution = await this.payments.reconcilePendingPayment(pendingOrder);
      if (resolution.status === "PAID") {
        await this.orders.fulfill(pendingOrder.id, resolution.providerPaymentId);
      } else if (
        resolution.status === "ABANDONED" ||
        pendingOrder.currency !== BASE_CURRENCY // pre-cutover USD checkout: never resumed
      ) {
        await this.repo.markFailedIfPending(pendingOrder.id, userId);
      }
    }

    const ownedAfterReconciliation = await this.repo.findOwnedEnrollments(
      userId,
      purchasableCourseIds,
    );
    const ownedAfterSet = new Set(ownedAfterReconciliation.map((o) => o.courseId));
    const courseIds = purchasableCourseIds.filter((id) => !ownedAfterSet.has(id));
    if (courseIds.length === 0)
      throw new BadRequestException("You already own these courses");

    // A new checkout attempt may use a fresh idempotency key (for example
    // after returning from a canceled provider session). Do not create a
    // second pending order for a course that is already awaiting payment.
    // Mixed carts continue with only the courses that do not have a pending
    // order; the existing pending order remains available to resume.
    const openOrders =
      await this.repo.findPendingOrdersByUserAndCourseIds(userId, courseIds);
    // Choosing a different payment method abandons the earlier attempt. Without
    // this, the pending order from the previous gateway would be resurrected
    // and the user sent back to the gateway they just switched away from.
    // Likewise a pending order whose total differs from what the Pay button
    // showed is abandoned: resuming it would charge an amount the buyer never
    // saw, and a mixed cart would 409 forever against the partial re-quote.
    const isStale = (order: { gateway: string; totalCents: number; currency: string }) =>
      order.gateway !== input.gateway ||
      (input.expectedTotalCents !== undefined &&
        (order.totalCents !== input.expectedTotalCents ||
          order.currency !== (input.expectedCurrency ?? BASE_CURRENCY)));
    await Promise.all(
      openOrders
        .filter(isStale)
        .map((order) => this.repo.markFailedIfPending(order.id, userId)),
    );
    const remainingPendingOrders = openOrders.filter((order) => !isStale(order));
    const pendingCourseIds = new Set(
      remainingPendingOrders.flatMap((order) => order.items.map((item) => item.courseId)),
    );
    const newCourseIds = courseIds.filter(
      (id) => !pendingCourseIds.has(id),
    );
    if (newCourseIds.length === 0)
      return this.resurrectSession(remainingPendingOrders[0]);

    // Recompute the quote authoritatively — client-sent prices are ignored and
    // the region comes from the buyer's profile country (else GeoIP).
    const ctx = await this.pricing.resolveContext({ userId, ip: clientIpAddress });
    const quote = await this.buildQuote(
      { ...input, courseIds: newCourseIds },
      userId,
      ctx.region,
    );
    if (quote.lines.length === 0)
      throw new BadRequestException("No purchasable courses in cart");

    // Never charge a different amount than the Pay button showed.
    if (
      input.expectedTotalCents !== undefined &&
      (input.expectedTotalCents !== quote.totalCents ||
        (input.expectedCurrency ?? quote.currency) !== quote.currency)
    )
      throw new ConflictException("Prices changed — please review your order before paying");
    if (quote.totalCents > 0 && quote.totalCents < MIN_CHARGE_CENTS)
      throw new BadRequestException(
        "Order total is below the A$0.50 minimum card charge",
      );

    const order = await this.orders.createPending({
      userId,
      // Persist the buyer's country so admin revenue analytics can attribute
      // the payment even when it priced at the default region.
      country: (ctx.country && nameFor(ctx.country)) || ctx.region.country,
      gateway: input.gateway,
      couponCode:
        quote.appliedCode?.valid && quote.appliedCode.type === "COUPON"
          ? quote.appliedCode.code
          : null,
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      creditAppliedCents: quote.creditAppliedCents,
      totalCents: quote.totalCents,
      currency: quote.currency,
      idempotencyKey: key,
      items: quote.lines.map((l) => ({
        courseId: l.courseId,
        title: l.title,
        priceCents: l.priceCents,
      })),
    });

    // Credit is not debited yet — the SPEND_CHECKOUT ledger row is written
    // inside orders.fulfill() (the PENDING→PAID transition) so a checkout that
    // never completes doesn't drain the wallet. `order.creditAppliedCents`
    // carries the intent forward. See REFUND_TO_CREDIT_PLAN.md.

    // Attribute a delivery-partner referral (pending until the order is
    // paid) when checkout used a valid campaign code — the only attribution
    // mechanism. A no-op otherwise.
    await this.deliveryPartners.createPendingReferral(
      order.id,
      quote.appliedCode?.valid && quote.appliedCode.type === "CAMPAIGN"
        ? quote.appliedCode.code
        : null,
    );

    // Free orders (100%-off coupon or $0 courses) fulfil immediately.
    if (quote.totalCents === 0) {
      await this.orders.fulfill(order.id, "free");
      return {
        orderId: order.id,
        gateway: input.gateway,
        redirectUrl: this.payments.successUrl(order.id),
      };
    }

    return this.payments.startPayment(order, input.gateway);
  }

  /** Resume payment for a specific pending order — used by abandoned-cart
   *  reminders so the buyer returns to the exact checkout they left, not
   *  whatever happens to be in their cart now. */
  async resumeSession(userId: string, orderId: string): Promise<CheckoutSessionDto> {
    const order = await this.repo.findById(orderId);
    if (!order || order.userId !== userId) {
      throw new NotFoundException("Order not found");
    }
    if (order.status === "PAID") {
      return {
        orderId: order.id,
        gateway: order.gateway,
        redirectUrl: this.payments.successUrl(order.id),
      };
    }
    if (order.status !== "PENDING") {
      throw new BadRequestException("This order can no longer be resumed");
    }

    await this.assertCanPurchase(
      userId,
      order.items.map((item) => item.courseId),
    );

    await this.assertGatewayEnabled(order.gateway);

    const resolution = await this.payments.reconcilePendingPayment(order);
    if (resolution.status === "PAID") {
      await this.orders.fulfill(order.id, resolution.providerPaymentId);
      return {
        orderId: order.id,
        gateway: order.gateway,
        redirectUrl: this.payments.successUrl(order.id),
      };
    }
    if (resolution.status === "ABANDONED") {
      await this.repo.markFailedIfPending(order.id, userId);
      throw new BadRequestException("This order has expired");
    }

    return this.resurrectSession(order);
  }

  private normalizeIdempotencyKey(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (!IDEMPOTENCY_KEY_RE.test(trimmed))
      throw new BadRequestException("Invalid Idempotency-Key");
    return trimmed;
  }

  /** Guards against a client reusing an Idempotency-Key across different
   *  carts. If we returned the stored session in that case, the user would
   *  see prices/items they didn't ask for. */
  private assertSamePayload(order: OrderRow, input: CheckoutSessionInput): void {
    if (order.gateway !== input.gateway)
      throw new ConflictException("Idempotency-Key reused with a different gateway");

    const storedCourseIds = order.items.map((i) => i.courseId).sort().join(",");
    const requestedCourseIds = [...input.courseIds].sort().join(",");
    if (storedCourseIds !== requestedCourseIds)
      throw new ConflictException("Idempotency-Key reused with different courses");

    // order.couponCode/campaignCode are mutually exclusive, so comparing
    // against whichever one is set covers both — one field replayed against
    // whichever type it resolves to now.
    const storedCode = order.couponCode ?? order.campaignCode ?? "";
    const requestedCode = input.code?.trim().toUpperCase() ?? "";
    if (storedCode !== requestedCode)
      throw new ConflictException("Idempotency-Key reused with a different code");

    // applyCredit=true with no balance legitimately stores 0, so only the
    // "credit used but not requested" direction is a payload mismatch; the
    // expected-total check below covers the other direction.
    if (order.creditAppliedCents > 0 && !input.applyCredit)
      throw new ConflictException("Idempotency-Key reused with a different store-credit choice");
    if (
      input.expectedTotalCents !== undefined &&
      (input.expectedTotalCents !== order.totalCents ||
        (input.expectedCurrency ?? order.currency) !== order.currency)
    )
      throw new ConflictException("Prices changed — please review your order before paying");
  }

  /** For a replay, prefer the cached gateway URL so we don't open a second
   *  session at Stripe/PayPal/SSLCommerz. When the order is already settled
   *  (paid via webhook between the two client attempts), hand back the
   *  success URL — the client's redirect logic will do the right thing. */
  private async resurrectSession(order: OrderRow): Promise<CheckoutSessionDto> {
    if (order.status !== "PENDING") {
      return {
        orderId: order.id,
        gateway: order.gateway,
        redirectUrl: this.payments.successUrl(order.id),
      };
    }
    if (order.currency !== BASE_CURRENCY) return this.settleLegacyOrder(order);
    if (order.providerRedirectUrl) {
      return {
        orderId: order.id,
        gateway: order.gateway,
        redirectUrl: order.providerRedirectUrl,
        providerRef: order.providerRef ?? undefined,
      };
    }
    // First attempt never got as far as the gateway (e.g. crash between
    // createPending and startPayment). Try again — startPayment is safe to
    // call twice for the same order because the provider-side idempotency key
    // is derived from order.id.
    return this.payments.startPayment(order, order.gateway);
  }

  /** A PENDING order from before the AUD cutover is never resumed: its price
   *  and credit were in USD. Deliver it if the gateway says it was paid,
   *  otherwise fail it so the buyer checks out again in AUD. */
  private async settleLegacyOrder(order: OrderRow): Promise<CheckoutSessionDto> {
    const resolution = await this.payments.reconcilePendingPayment(order);
    if (resolution.status === "PAID") {
      await this.orders.fulfill(order.id, resolution.providerPaymentId);
      return {
        orderId: order.id,
        gateway: order.gateway,
        redirectUrl: this.payments.successUrl(order.id),
      };
    }
    await this.repo.markFailedIfPending(order.id, order.userId);
    throw new BadRequestException("This checkout has expired — please check out again");
  }

  /** Block checkout when VPN/proxy is detected or GeoIP country ≠ profile country. */
  private async assertCheckoutLocation(
    userId: string,
    clientIpAddress: string | null,
  ): Promise<void> {
    if (!this.geoIp.checkoutEnabled) return;

    const user = await this.users.findById(userId);
    const verdict = this.geoIp.verifyCheckout(
      clientIpAddress,
      user?.country ?? null,
    );
    this.logger.log(
      `Checkout geo user=${userId} ip=${clientIpAddress ?? "null"} profileCountry=${user?.country ?? "null"} allowed=${verdict.allowed}${verdict.allowed ? "" : ` reason=${verdict.reason}`}`,
    );
    if (verdict.allowed) return;

    const message = this.geoIp.messageFor(verdict);
    if (!message) return;

    if (verdict.reason === "missing_profile_country") {
      throw new BadRequestException(message);
    }
    if (verdict.reason === "verification_unavailable") {
      throw new ServiceUnavailableException(message);
    }
    throw new ForbiddenException(message);
  }
}
