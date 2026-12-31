import type { PaymentGateway as PaymentGatewayName } from "@prisma/client";
import type { OrderRow } from "../types";

export interface PaymentUrls {
  successUrl: string;
  cancelUrl: string;
}

export interface StartPaymentResult {
  redirectUrl?: string;
  providerRef?: string;
}

/** Result of checking a provider session before a student retries checkout. */
/** What the provider says it actually collected. PaymentsService compares it
 *  to order.totalCents/currency before fulfilling — gateways only report it. */
export interface PaidAmount {
  amountCents: number;
  currency: string;
}

export type PendingPaymentResolution =
  | ({ status: "PAID"; providerPaymentId?: string } & PaidAmount)
  | { status: "ABANDONED" }
  | { status: "RESUME" };

export interface WebhookInput {
  rawBody?: Buffer;
  body?: unknown;
  signature?: string;
  /** Lower-cased request headers, for providers that sign via several headers. */
  headers?: Record<string, string | undefined>;
}

/** Money going back, as the provider reported it — whoever started it. */
export interface PaymentReversal {
  kind: "REFUND" | "DISPUTE_OPENED" | "DISPUTE_LOST" | "DISPUTE_UNCLEAR";
  /** Ids that may match Order.providerPaymentId. */
  paymentIds: string[];
  /** Total returned so far; null when the message doesn't say. */
  amountCents: number | null;
  currency: string;
}

/** `orderId` is set only for a paid signal, and then the amount is required. */
export type WebhookResult =
  | { eventId: string; orderId?: undefined; reversal?: PaymentReversal }
  | ({ eventId: string; orderId: string; providerPaymentId?: string; reversal?: undefined } & PaidAmount);

export interface PaymentGateway {
  readonly name: PaymentGatewayName;
  isConfigured(): boolean;
  startPayment(order: OrderRow, urls: PaymentUrls): Promise<StartPaymentResult>;
  /** Optional because not every provider can safely inspect/expire its hosted checkout. */
  reconcilePendingPayment?(order: OrderRow): Promise<PendingPaymentResolution>;
  refund(order: OrderRow): Promise<void>;
  verifyWebhook(input: WebhookInput): Promise<WebhookResult>;
}
