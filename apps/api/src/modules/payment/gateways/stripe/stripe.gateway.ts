import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PaymentGateway as PaymentGatewayName } from "@prisma/client";
import Stripe from "stripe";
import type { Env } from "../../../../config/env";
import type {
  PaymentGateway,
  PendingPaymentResolution,
  PaymentUrls,
  RenewalGateway,
  RenewalPayment,
  SavedCard,
  StartPaymentResult,
  WebhookInput,
  WebhookResult,
} from "../../interfaces/payment-gateway.interface";
import { orderLabel, type OrderRow } from "../../types";
import { GATEWAY_TIMEOUT_MS } from "../gateway-timeout";

/** Declines that trying the same card again can't fix: the bank wants the
 *  cardholder's approval, or the card is gone or blocked. */
const FINAL_DECLINES = new Set([
  "authentication_required",
  "expired_card",
  "lost_card",
  "stolen_card",
  "pickup_card",
  "restricted_card",
  "card_not_supported",
  "revocation_of_authorization",
  "revocation_of_all_authorizations",
  "stop_payment_order",
]);

@Injectable()
export class StripeGateway implements PaymentGateway, RenewalGateway {
  readonly name = PaymentGatewayName.STRIPE;
  private readonly client: Stripe | null;

  constructor(private readonly config: ConfigService<Env, true>) {
    const key = this.config.get("STRIPE_SECRET_KEY", { infer: true });
    this.client = key
      ? new Stripe(key, { timeout: GATEWAY_TIMEOUT_MS, maxNetworkRetries: 1 })
      : null;
  }

  isConfigured(): boolean {
    return this.client !== null;
  }

  private requireClient(): Stripe {
    if (!this.client)
      throw new ServiceUnavailableException("Stripe is not configured");
    return this.client;
  }

  async startPayment(
    order: OrderRow,
    urls: PaymentUrls,
  ): Promise<StartPaymentResult> {
    const stripe = this.requireClient();
    // Stripe rejects charges under 0.50 (AUD/USD); fail with a clear message
    // instead of a provider 500. A zero total never needs a gateway.
    if (order.totalCents < 50)
      throw new BadRequestException("Order total is below the card minimum");
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        success_url: urls.successUrl,
        cancel_url: urls.cancelUrl,
        client_reference_id: order.id,
        metadata: { orderId: order.id },
        // One line for exactly order.totalCents: per-item prices are
        // pre-discount, so itemising would overcharge coupon/credit buyers.
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: order.currency.toLowerCase(),
              unit_amount: order.totalCents,
              product_data: {
                name: orderLabel(order),
              },
            },
          },
        ],
        // Charge in the order currency as displayed (AUD); Adaptive Pricing
        // would bill the buyer's local currency and break the amount check.
        adaptive_pricing: { enabled: false },
        // Cards only: async methods (e.g. BECS) complete the session unpaid.
        payment_method_types: ["card"],
        // Saves the card for automatic renewals, only when the buyer asked.
        // Stripe gets the bank's approval for later charges here, while the
        // cardholder is present. Each consent has its own customer, so
        // stopping one never touches another card.
        ...(order.autoRenewRequested
          ? {
              customer_creation: "always" as const,
              payment_intent_data: { setup_future_usage: "off_session" as const },
              custom_text: { submit: { message: renewalTerms(order) } },
            }
          : {}),
      },
      // Stripe caches responses keyed by this value for 24h. Retries with the
      // same key return the exact same Checkout Session — no duplicate charge.
      { idempotencyKey: `co_session_${order.id}` },
    );
    return {
      redirectUrl: session.url ?? undefined,
      providerRef: session.id,
    };
  }

  /**
   * A student can leave Stripe without visiting our cancel URL, leaving the
   * local order PENDING. Before a retry creates a fresh checkout, reconcile
   * that old Stripe Session: never discard a completed payment, and expire an
   * unpaid session so it cannot be charged after its order is abandoned.
   */
  async reconcilePendingPayment(order: OrderRow): Promise<PendingPaymentResolution> {
    if (!order.providerRef || !this.client) return { status: "RESUME" };
    if (order.renewalFor) return this.closeRenewalPayment(order.providerRef);

    const resolutionFor = (session: Stripe.Checkout.Session): PendingPaymentResolution => {
      if (session.payment_status === "paid") {
        return {
          status: "PAID",
          providerPaymentId:
            typeof session.payment_intent === "string" ? session.payment_intent : undefined,
          amountCents: session.amount_total ?? -1,
          currency: session.currency ?? "",
        };
      }
      if (session.status === "expired") return { status: "ABANDONED" };
      return { status: "RESUME" };
    };

    let session: Stripe.Checkout.Session;
    try {
      session = await this.client.checkout.sessions.retrieve(order.providerRef);
    } catch {
      // A temporary provider lookup failure must not turn a potentially paid
      // order into a failed one. Keep the existing session resumable instead.
      return { status: "RESUME" };
    }

    const initial = resolutionFor(session);
    if (initial.status !== "RESUME" || session.status !== "open") return initial;

    try {
      await this.client.checkout.sessions.expire(session.id);
      return { status: "ABANDONED" };
    } catch {
      // Completion can win the race with expiration. Re-read the session so a
      // successful payment is fulfilled rather than incorrectly abandoned.
      try {
        session = await this.client.checkout.sessions.retrieve(session.id);
        return resolutionFor(session);
      } catch {
        return { status: "RESUME" };
      }
    }
  }

  // ── automatic renewals ──────────────────────────────────────────────────
  async savedCard(paymentId: string): Promise<SavedCard | null> {
    const intent = await this.requireClient().paymentIntents.retrieve(paymentId, { expand: ["payment_method"] });
    const method = intent.payment_method;
    const [customerId] = idOf(intent.customer);
    if (!customerId || !method || typeof method === "string" || !method.card) return null;
    if (intent.setup_future_usage !== "off_session") return null;
    const { brand, last4 } = method.card;
    return { customerId, paymentMethodId: method.id, label: `${brand.charAt(0).toUpperCase()}${brand.slice(1)} ending ${last4}` };
  }

  /** Not confirmed here on purpose: the id is stored before any money can
   *  move, so a lost reply never leaves a charge we don't know about. An
   *  unconfirmed duplicate is harmless. */
  async createRenewalPayment(order: OrderRow, card: Pick<SavedCard, "customerId" | "paymentMethodId">): Promise<string> {
    const intent = await this.requireClient().paymentIntents.create(
      {
        amount: order.totalCents,
        currency: order.currency.toLowerCase(),
        customer: card.customerId,
        payment_method: card.paymentMethodId,
        payment_method_types: ["card"],
        description: orderLabel(order),
        metadata: { renewalOrderId: order.id },
      },
      { idempotencyKey: `renewal_${order.id}_${order.renewalAttempts}` },
    );
    return intent.id;
  }

  async confirmRenewalPayment(paymentId: string, card: Pick<SavedCard, "paymentMethodId">): Promise<RenewalPayment> {
    try {
      return renewalState(
        await this.requireClient().paymentIntents.confirm(paymentId, { payment_method: card.paymentMethodId, off_session: true }),
      );
    } catch (err) {
      // An error is not proof that nothing was charged: ask. If this throws
      // too, the outcome is unknown and the caller looks it up later.
      const state = await this.lookupRenewalPayment(paymentId);
      if (state.status !== "READY") return state;
      if (err instanceof Stripe.errors.StripeCardError) {
        const code = err.decline_code ?? err.code ?? "card_declined";
        return { status: "DECLINED", code, final: FINAL_DECLINES.has(code) || FINAL_DECLINES.has(err.code ?? "") };
      }
      // E.g. the card was deleted in the Stripe dashboard.
      if (err instanceof Stripe.errors.StripeInvalidRequestError)
        return { status: "DECLINED", code: err.code ?? "invalid_request", final: true };
      throw err;
    }
  }

  async lookupRenewalPayment(paymentId: string): Promise<RenewalPayment> {
    return renewalState(await this.requireClient().paymentIntents.retrieve(paymentId));
  }

  async removeSavedCard(paymentMethodId: string): Promise<void> {
    const stripe = this.requireClient();
    try {
      await stripe.paymentMethods.detach(paymentMethodId);
    } catch (err) {
      // Already removed (or never ours): nothing is left to charge.
      if (err instanceof Stripe.errors.StripeInvalidRequestError) return;
      throw err;
    }
  }

  /** Someone is paying by hand instead: make sure the automatic payment can't
   *  also go through, or report it if it already did. */
  private async closeRenewalPayment(paymentId: string): Promise<PendingPaymentResolution> {
    try {
      await this.requireClient().paymentIntents.cancel(paymentId);
      return { status: "ABANDONED" };
    } catch {
      try {
        const state = await this.lookupRenewalPayment(paymentId);
        if (state.status === "PAID") return state;
        return { status: state.status === "CANCELED" ? "ABANDONED" : "RESUME" };
      } catch {
        return { status: "RESUME" };
      }
    }
  }

  async refund(order: OrderRow): Promise<void> {
    if (!order.providerPaymentId || order.providerPaymentId === "dev_simulated")
      return;
    const stripe = this.requireClient();
    await stripe.refunds.create(
      { payment_intent: order.providerPaymentId },
      { idempotencyKey: `refund_${order.id}` },
    );
  }

  async verifyWebhook(input: WebhookInput): Promise<WebhookResult> {
    const stripe = this.requireClient();
    const secret = this.config.get("STRIPE_WEBHOOK_SECRET", { infer: true });
    if (!secret)
      throw new ServiceUnavailableException("Stripe webhooks not configured");
    if (!input.signature)
      throw new BadRequestException("Missing stripe signature");
    if (!input.rawBody)
      throw new BadRequestException("Missing raw webhook body");

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        input.rawBody,
        input.signature,
        secret,
      );
    } catch (err) {
      throw new BadRequestException(
        `Webhook signature verification failed: ${(err as Error).message}`,
      );
    }

    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId =
        session.metadata?.orderId ?? session.client_reference_id ?? undefined;
      // `completed` also fires for still-unpaid async sessions; only `paid`
      // means money moved.
      if (orderId && session.payment_status === "paid")
        return {
          eventId: event.id,
          orderId,
          providerPaymentId:
            typeof session.payment_intent === "string"
              ? session.payment_intent
              : undefined,
          amountCents: session.amount_total ?? -1,
          currency: session.currency ?? "",
        };
    }
    // Automatic renewals only: checkout payments are confirmed by their session
    // above and don't carry this key.
    if (event.type === "payment_intent.succeeded") {
      const intent = event.data.object;
      const orderId = intent.metadata?.renewalOrderId;
      if (orderId)
        return {
          eventId: event.id,
          orderId,
          providerPaymentId: intent.id,
          amountCents: intent.amount_received,
          currency: intent.currency,
        };
    }
    // `amount_refunded` is the running total, so a later partial refund that
    // completes the full amount counts as full.
    if (event.type === "charge.refunded") {
      const charge = event.data.object;
      return {
        eventId: event.id,
        reversal: { kind: "REFUND", paymentIds: idOf(charge.payment_intent), amountCents: charge.amount_refunded, currency: charge.currency },
      };
    }
    // `closed` also fires when the dispute was won or an inquiry ended.
    if (event.type === "charge.dispute.created" || (event.type === "charge.dispute.closed" && event.data.object.status === "lost")) {
      const dispute = event.data.object;
      return {
        eventId: event.id,
        reversal: {
          kind: event.type === "charge.dispute.created" ? "DISPUTE_OPENED" : "DISPUTE_LOST",
          paymentIds: idOf(dispute.payment_intent),
          amountCents: dispute.amount,
          currency: dispute.currency,
        },
      };
    }
    return { eventId: event.id };
  }
}

/** Shown by Stripe next to the pay button. */
const renewalTerms = (order: OrderRow) =>
  `Renews automatically every ${order.planInterval === "YEARLY" ? "year" : "month"} at up to ` +
  `A$${(order.totalCents / 100).toFixed(2)} until you turn it off in Billing. We email you before each payment.`;

function renewalState(intent: Stripe.PaymentIntent): RenewalPayment {
  switch (intent.status) {
    case "succeeded":
      return { status: "PAID", providerPaymentId: intent.id, amountCents: intent.amount_received, currency: intent.currency };
    case "canceled":
      return { status: "CANCELED" };
    case "requires_confirmation":
    case "requires_payment_method":
      return { status: "READY" };
    case "requires_action":
      return { status: "DECLINED", code: "authentication_required", final: true };
    default:
      return { status: "PROCESSING" };
  }
}

const idOf = (ref: string | { id: string } | null): string[] =>
  ref ? [typeof ref === "string" ? ref : ref.id] : [];
