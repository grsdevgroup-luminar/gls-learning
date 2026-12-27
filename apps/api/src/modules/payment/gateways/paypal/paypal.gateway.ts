import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PaymentGateway as PaymentGatewayName } from "@prisma/client";
import type { Env } from "../../../../config/env";
import type {
  PaymentGateway,
  PaymentReversal,
  PaymentUrls,
  PendingPaymentResolution,
  StartPaymentResult,
  WebhookInput,
  WebhookResult,
} from "../../interfaces/payment-gateway.interface";
import { toCents, type OrderRow } from "../../types";
import { gatewaySignal } from "../gateway-timeout";

export type PaypalWebhookBody = {
  id?: string;
  event_type?: string;
  resource?: {
    id?: string;
    status?: string;
    custom_id?: string;
    amount?: { currency_code?: string; value?: string };
    purchase_units?: { custom_id?: string }[];
    links?: { rel?: string; href?: string }[];
    seller_payable_breakdown?: { total_refunded_amount?: PaypalMoney };
    disputed_transactions?: { seller_transaction_id?: string }[];
    dispute_outcome?: { outcome_code?: string; amount_refunded?: PaypalMoney };
  };
};

type PaypalMoney = { currency_code?: string; value?: string };

/** Orders v2 GET/capture response — only the fields we act on. */
type PaypalOrderResponse = {
  id?: string;
  status?: string;
  purchase_units?: {
    custom_id?: string;
    payments?: {
      captures?: {
        id?: string;
        status?: string;
        custom_id?: string;
        amount?: { currency_code?: string; value?: string };
      }[];
    };
  }[];
};

@Injectable()
export class PaypalGateway implements PaymentGateway {
  readonly name = PaymentGatewayName.PAYPAL;

  constructor(private readonly config: ConfigService<Env, true>) {}

  isConfigured(): boolean {
    return (
      !!this.config.get("PAYPAL_CLIENT_ID", { infer: true }) &&
      !!this.config.get("PAYPAL_CLIENT_SECRET", { infer: true })
    );
  }

  private get isProd(): boolean {
    return this.config.get("NODE_ENV", { infer: true }) === "production";
  }

  /** Sandbox vs live host. Non-prod defaults to sandbox; prod must opt in. */
  private baseUrl(): string {
    const sandbox = this.config.get("PAYPAL_SANDBOX", { infer: true });
    const useSandbox = sandbox ?? !this.isProd;
    return useSandbox
      ? "https://api-m.sandbox.paypal.com"
      : "https://api-m.paypal.com";
  }

  private async accessToken(): Promise<string> {
    const id = this.config.get("PAYPAL_CLIENT_ID", { infer: true });
    const secret = this.config.get("PAYPAL_CLIENT_SECRET", { infer: true });
    const basic = Buffer.from(`${id}:${secret}`).toString("base64");
    const res = await fetch(`${this.baseUrl()}/v1/oauth2/token`, {
      method: "POST",
      signal: gatewaySignal(),
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!res.ok) {
      // Most often `invalid_client`: sandbox credentials pointed at the live
      // host (or vice versa). Surface it instead of returning an undefined
      // token that fails opaquely one request later.
      throw new ServiceUnavailableException(
        `PayPal auth failed (${res.status}): ${await res.text()}`,
      );
    }
    const json = (await res.json()) as { access_token?: string };
    if (!json.access_token)
      throw new ServiceUnavailableException("PayPal auth returned no token");
    return json.access_token;
  }

  async startPayment(
    order: OrderRow,
    urls: PaymentUrls,
  ): Promise<StartPaymentResult> {
    if (!this.isConfigured())
      throw new ServiceUnavailableException("PayPal is not configured");

    const token = await this.accessToken();
    const res = await fetch(`${this.baseUrl()}/v2/checkout/orders`, {
      method: "POST",
      signal: gatewaySignal(),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        // PayPal returns the same order on retries with the same id, so a
        // duplicated request never opens a second checkout.
        "PayPal-Request-Id": `co_order_${order.id}`,
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: order.id,
            amount: {
              currency_code: order.currency,
              value: (order.totalCents / 100).toFixed(2),
            },
          },
        ],
        application_context: {
          return_url: urls.successUrl,
          cancel_url: urls.cancelUrl,
        },
      }),
    });
    if (!res.ok) {
      throw new ServiceUnavailableException(
        `PayPal order creation failed (${res.status}): ${await res.text()}`,
      );
    }
    const json = (await res.json()) as {
      id: string;
      links?: { rel: string; href: string }[];
    };
    const redirectUrl = json.links?.find((l) => l.rel === "approve")?.href;
    // Without an approve link there is nowhere to send the buyer. Failing here
    // keeps the caller from treating an unstarted payment as a started one.
    if (!redirectUrl)
      throw new ServiceUnavailableException(
        "PayPal returned no approval link",
      );
    return { providerRef: json.id, redirectUrl };
  }

  /**
   * Approving a PayPal order does not move money — `intent: "CAPTURE"` still
   * requires an explicit capture call. The buyer returns from PayPal to our
   * success URL, and this settles that approval: capture when the order is
   * APPROVED, report PAID when it is already COMPLETED (webhook or a duplicate
   * return beat us to it), otherwise leave the order resumable.
   */
  async reconcilePendingPayment(
    order: OrderRow,
  ): Promise<PendingPaymentResolution> {
    if (!order.providerRef || !this.isConfigured()) return { status: "RESUME" };

    const token = await this.accessToken();
    const res = await fetch(
      `${this.baseUrl()}/v2/checkout/orders/${order.providerRef}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: gatewaySignal() },
    );
    if (!res.ok) return { status: "RESUME" };
    const json = (await res.json()) as PaypalOrderResponse;

    if (json.status === "COMPLETED") return this.paidFrom(json, order);
    if (json.status !== "APPROVED") return { status: "RESUME" };

    const captureRes = await fetch(
      `${this.baseUrl()}/v2/checkout/orders/${order.providerRef}/capture`,
      {
        method: "POST",
        signal: gatewaySignal(),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          // A double-submitted return URL must not capture twice.
          "PayPal-Request-Id": `capture_${order.id}`,
          // The default minimal body omits purchase_units[].custom_id.
          Prefer: "return=representation",
        },
        body: "{}",
      },
    );
    if (!captureRes.ok)
      throw new ServiceUnavailableException(
        `PayPal capture failed (${captureRes.status}): ${await captureRes.text()}`,
      );
    const captured = (await captureRes.json()) as PaypalOrderResponse;
    if (captured.status !== "COMPLETED") return { status: "RESUME" };
    return this.paidFrom(captured, order);
  }

  /**
   * The capture must belong to this order; the amount and currency are
   * reported back and checked against the order by PaymentsService.
   */
  private paidFrom(
    json: PaypalOrderResponse,
    order: OrderRow,
  ): PendingPaymentResolution {
    const unit = json.purchase_units?.[0];
    const capture = unit?.payments?.captures?.find(
      (c) => c.status === "COMPLETED",
    );
    if (!capture?.id) return { status: "RESUME" };

    // The minimal capture body carries custom_id on the capture, not the unit.
    if ((unit?.custom_id ?? capture.custom_id) !== order.id)
      throw new BadRequestException("PayPal capture belongs to another order");

    return {
      status: "PAID",
      providerPaymentId: capture.id,
      amountCents: toCents(capture.amount?.value),
      currency: capture.amount?.currency_code ?? "",
    };
  }

  async refund(order: OrderRow): Promise<void> {
    if (!order.providerPaymentId || order.providerPaymentId === "dev_simulated")
      return;
    if (!this.isConfigured()) return;

    const token = await this.accessToken();
    const res = await fetch(
      `${this.baseUrl()}/v2/payments/captures/${order.providerPaymentId}/refund`,
      {
        method: "POST",
        signal: gatewaySignal(),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "PayPal-Request-Id": `refund_${order.id}`,
        },
        body: "{}",
      },
    );
    if (!res.ok) {
      const detail = await res.text();
      throw new BadRequestException(`PayPal refund failed: ${detail}`);
    }
  }

  /**
   * Asks PayPal whether the transmission headers were signed for this exact
   * payload and our webhook ID. Without this anyone could POST a fake
   * PAYMENT.CAPTURE.COMPLETED and get an order fulfilled for free.
   */
  private async assertSignedByPaypal(input: WebhookInput): Promise<void> {
    const webhookId = this.config.get("PAYPAL_WEBHOOK_ID", { infer: true });
    if (!webhookId || !this.isConfigured())
      throw new ServiceUnavailableException("PayPal webhooks not configured");

    const h = input.headers ?? {};
    const transmission = {
      auth_algo: h["paypal-auth-algo"],
      cert_url: h["paypal-cert-url"],
      transmission_id: h["paypal-transmission-id"],
      transmission_sig: h["paypal-transmission-sig"],
      transmission_time: h["paypal-transmission-time"],
    };
    if (Object.values(transmission).some((v) => !v))
      throw new BadRequestException("Missing PayPal signature headers");

    // Splice the raw bytes in as webhook_event: re-serialising the parsed body
    // can reorder keys or reformat numbers and break PayPal's signature check.
    const event = input.rawBody?.toString("utf8") ?? JSON.stringify(input.body);
    const payload = `${JSON.stringify({
      ...transmission,
      webhook_id: webhookId,
    }).slice(0, -1)},"webhook_event":${event}}`;

    const token = await this.accessToken();
    const res = await fetch(
      `${this.baseUrl()}/v1/notifications/verify-webhook-signature`,
      {
        method: "POST",
        signal: gatewaySignal(),
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: payload,
      },
    );
    if (!res.ok)
      throw new ServiceUnavailableException(
        `PayPal webhook verification failed (${res.status}): ${await res.text()}`,
      );
    const json = (await res.json()) as { verification_status?: string };
    if (json.verification_status !== "SUCCESS")
      throw new BadRequestException("Invalid PayPal webhook signature");
  }

  async verifyWebhook(input: WebhookInput): Promise<WebhookResult> {
    await this.assertSignedByPaypal(input);
    const body = input.body as PaypalWebhookBody | undefined;
    const eventId = body?.id;
    const type = body?.event_type;
    if (!eventId || !type)
      throw new BadRequestException("Invalid PayPal event");

    // Only a completed capture means money moved. CHECKOUT.ORDER.APPROVED
    // fires when the buyer clicks approve and is deliberately ignored —
    // fulfilling on it would hand out the course before anyone was charged.
    const r = body.resource;
    const orderId = r?.purchase_units?.[0]?.custom_id ?? r?.custom_id;
    if (type === "PAYMENT.CAPTURE.COMPLETED" && r?.status === "COMPLETED" && orderId)
      return {
        eventId,
        orderId,
        providerPaymentId: r.id,
        amountCents: toCents(r.amount?.value),
        currency: r.amount?.currency_code ?? "",
      };
    const reversal = paypalReversal(type, r);
    return reversal ? { eventId, reversal } : { eventId };
  }
}

/** Dispute results that leave the money with us. */
const DISPUTE_KEPT = ["RESOLVED_SELLER_FAVOUR", "CANCELED_BY_BUYER", "RESOLVED_WITH_PAYOUT"];

/** Reads refund/dispute events. PayPal doesn't document these webhook bodies
 *  precisely, so an amount that isn't clearly stated is reported as unknown
 *  (an admin reviews it) rather than assumed to be the whole payment. */
export function paypalReversal(type: string, r: PaypalWebhookBody["resource"]): PaymentReversal | null {
  const money = (m?: PaypalMoney) => {
    const cents = m?.value === undefined ? NaN : toCents(m.value);
    return { amountCents: cents >= 0 ? cents : null, currency: m?.currency_code ?? "" };
  };
  if (type === "PAYMENT.CAPTURE.REFUNDED" || type === "PAYMENT.CAPTURE.REVERSED") {
    // A refund links "up" to the capture it returns; that id is our payment id.
    const captureId = r?.links?.map((l) => l.href?.match(/\/payments\/captures\/([^/?]+)$/)?.[1]).find((id) => id && id !== r.id);
    // Without that link the resource is the capture itself, whose `amount` is
    // what was paid, not what was returned.
    const returned = captureId ? r?.seller_payable_breakdown?.total_refunded_amount ?? r?.amount : r?.status === "REFUNDED" ? r.amount : undefined;
    const id = captureId ?? r?.id;
    return { kind: "REFUND", paymentIds: id ? [id] : [], ...money(returned) };
  }
  if (type === "CUSTOMER.DISPUTE.CREATED" || type === "CUSTOMER.DISPUTE.RESOLVED") {
    const paymentIds = (r?.disputed_transactions ?? []).map((t) => t.seller_transaction_id).filter((id): id is string => !!id);
    const outcome = r?.dispute_outcome;
    if (type === "CUSTOMER.DISPUTE.CREATED") return { kind: "DISPUTE_OPENED", paymentIds, ...money() };
    if (DISPUTE_KEPT.includes(outcome?.outcome_code ?? "")) return null;
    return {
      kind: outcome?.outcome_code === "RESOLVED_BUYER_FAVOUR" ? "DISPUTE_LOST" : "DISPUTE_UNCLEAR",
      paymentIds,
      ...money(outcome?.amount_refunded),
    };
  }
  return null;
}
