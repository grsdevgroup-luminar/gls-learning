import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PaymentGateway as PaymentGatewayName } from "@prisma/client";
import { BASE_CURRENCY, type CheckoutSessionDto, type OrderDto } from "@grslearning/shared";
import type { Env } from "../../config/env";
import { OrdersService } from "../commerce/orders.service";
import { PaymentGatewayFactory } from "./factory/payment-gateway.factory";
import type {
  PaidAmount,
  PendingPaymentResolution,
  WebhookInput,
} from "./interfaces/payment-gateway.interface";
import { PaymentsRepository } from "./payments.repository";
import type { PaymentUrls } from "./interfaces/payment-gateway.interface";
import type { OrderRow } from "./types";

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly repo: PaymentsRepository,
    private readonly orders: OrdersService,
    private readonly factory: PaymentGatewayFactory,
  ) {}

  /** Explicit opt-in only (ALLOW_DEV_SIMULATE) — never inferred from NODE_ENV. */
  private get allowDevSimulate(): boolean {
    return this.config.get("ALLOW_DEV_SIMULATE", { infer: true }) === true;
  }

  private get webOrigin(): string {
    return this.config.get("WEB_ORIGIN", { infer: true });
  }

  successUrl(orderId: string): string {
    return `${this.webOrigin}/checkout/success?order=${orderId}`;
  }

  cancelUrl(orderId: string): string {
    return `${this.webOrigin}/cart?canceled=${orderId}`;
  }

  /** `urls` overrides the course return pages (org billing builds its own,
   *  server-side from WEB_ORIGIN — never from client input). */
  async startPayment(
    order: OrderRow,
    gateway: PaymentGatewayName,
    urls?: PaymentUrls,
  ): Promise<CheckoutSessionDto> {
    const impl = this.factory.getGateway(gateway.toLowerCase());

    const devSimulateToken = this.allowDevSimulate ? order.id : undefined;

    if (!impl.isConfigured()) {
      if (!this.allowDevSimulate)
        throw new ServiceUnavailableException(
          `${gateway} is not configured on this server`,
        );
      return { orderId: order.id, gateway, devSimulateToken };
    }

    // Replay short-circuit: a prior successful startPayment for this order
    // already cached the gateway URL. Return it unchanged so the client can
    // resume the exact same provider session (Stripe/PayPal/SSLCommerz).
    if (order.providerRedirectUrl && order.providerRef) {
      return {
        orderId: order.id,
        gateway,
        redirectUrl: order.providerRedirectUrl,
        providerRef: order.providerRef,
        devSimulateToken,
      };
    }

    const { redirectUrl, providerRef } = await impl.startPayment(order, urls ?? {
      successUrl: this.successUrl(order.id),
      cancelUrl: this.cancelUrl(order.id),
    });

    // Cache providerRef alongside redirectUrl so a subsequent replay hits the
    // short-circuit above instead of opening a second provider session.
    if (providerRef)
      await this.repo.updateOrderProviderRef(order.id, providerRef, redirectUrl);

    return {
      orderId: order.id,
      gateway,
      redirectUrl,
      providerRef,
      devSimulateToken,
    };
  }

  /** Inspect a pending provider session before replacing it on a retry. */
  async reconcilePendingPayment(order: OrderRow): Promise<PendingPaymentResolution> {
    const gateway = this.factory.getGateway(order.gateway.toLowerCase());
    const resolution =
      (await gateway.reconcilePendingPayment?.(order)) ?? { status: "RESUME" };
    // A paid session for the wrong amount is never fulfilled; keep the order
    // pending (not abandoned) so the payment is not lost while ops investigate.
    if (resolution.status === "PAID" && !this.paidMatchesOrder(order, resolution, "reconcile"))
      return { status: "RESUME" };
    return resolution;
  }

  /**
   * The one gate between a provider's "paid" and fulfilment: the provider must
   * have collected exactly order.totalCents in order.currency. Anything else
   * (tampering, Adaptive Pricing, a stale session) is logged and not fulfilled.
   */
  private paidMatchesOrder(
    order: Pick<OrderRow, "id" | "totalCents" | "currency" | "items">,
    paid: PaidAmount,
    source: string,
  ): boolean {
    const sameCurrency = paid.currency.toUpperCase() === order.currency.toUpperCase();
    if (sameCurrency && paid.amountCents === order.totalCents) return true;
    // Pre-AUD-cutover (USD) Stripe sessions itemised line_items at list price,
    // ignoring coupon/credit, so they collected the item sum. Fulfil those
    // rather than strand a paid buyer.
    // ponytail: drop once no pre-cutover session can still be completed (24h after deploy).
    if (
      sameCurrency &&
      order.currency.toUpperCase() !== BASE_CURRENCY &&
      paid.amountCents === (order.items ?? []).reduce((s, i) => s + i.priceCents, 0)
    ) {
      this.logger.warn(
        `Legacy ${order.currency} order=${order.id} paid at undiscounted item sum ` +
          `${paid.amountCents}c (total ${order.totalCents}c) — fulfilling; review for refund.`,
      );
      return true;
    }
    // ponytail: log-only; no admin alert key exists for payment mismatches yet.
    this.logger.error(
      `PAYMENT AMOUNT MISMATCH (${source}) order=${order.id}: provider reported ` +
        `${paid.currency} ${paid.amountCents}c, expected ${order.currency} ${order.totalCents}c. ` +
        `Order NOT fulfilled — investigate and refund/fulfil manually.`,
    );
    return false;
  }

  /**
   * Settles an order the buyer has just returned from the provider with. PayPal
   * needs this: approval alone leaves the order uncaptured, so waiting on the
   * webhook would strand the success page on an unpaid order. Safe to call more
   * than once — a settled order short-circuits and `fulfill` is idempotent.
   */
  async settlePendingOrder(userId: string, orderId: string): Promise<OrderDto> {
    const order = await this.orders.findById(orderId);
    if (!order || order.userId !== userId)
      throw new NotFoundException("Order not found");

    if (order.status === "PENDING") {
      const resolution = await this.reconcilePendingPayment(order);
      if (resolution.status === "PAID")
        await this.orders.fulfill(order.id, resolution.providerPaymentId);
    }
    return this.orders.myOrder(userId, orderId);
  }

  async refundGatewayPayment(order: OrderRow): Promise<void> {
    await this.factory.getGateway(order.gateway.toLowerCase()).refund(order);
  }

  async handleStripeWebhook(
    rawBody: Buffer,
    signature?: string,
  ): Promise<void> {
    await this.processWebhook(PaymentGatewayName.STRIPE, {
      rawBody,
      signature,
    });
  }

  async handlePaypalWebhook(
    body: unknown,
    rawBody: Buffer | undefined,
    headers: Record<string, string | undefined>,
  ): Promise<void> {
    await this.processWebhook(PaymentGatewayName.PAYPAL, {
      body,
      rawBody,
      headers,
    });
  }

  async handleSslcommerzWebhook(body: unknown): Promise<void> {
    await this.processWebhook(PaymentGatewayName.SSLCOMMERZ, { body });
  }

  private async processWebhook(
    gateway: PaymentGatewayName,
    input: WebhookInput,
  ): Promise<void> {
    const provider = gateway.toLowerCase();
    const impl = this.factory.getGateway(provider);
    const result = await impl.verifyWebhook(input);

    if (await this.repo.isWebhookProcessed(provider, result.eventId)) return;

    if (result.orderId) {
      const order = await this.orders.findById(result.orderId);
      if (!order)
        this.logger.error(
          `${provider} webhook ${result.eventId} paid unknown order ${result.orderId}`,
        );
      else if (this.paidMatchesOrder(order, result, `${provider} webhook`))
        await this.orders.fulfill(order.id, result.providerPaymentId);
    }

    // Only after handling succeeded: a throw above leaves the event
    // unprocessed so the provider's retry runs it again.
    await this.repo.markWebhookProcessed(provider, result.eventId);
  }

  async devSimulate(userId: string, orderId: string) {
    if (!this.allowDevSimulate) throw new NotFoundException();
    const order = await this.orders.findById(orderId);
    if (!order || order.userId !== userId)
      throw new NotFoundException("Order not found");
    return this.orders.fulfill(orderId, "dev_simulated");
  }
}
