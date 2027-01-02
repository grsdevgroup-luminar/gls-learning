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

/** A card saved at the provider. Only references: never card details. */
export interface SavedCard {
  customerId: string;
  paymentMethodId: string;
  /** For people, e.g. "Visa ending 4242". */
  label: string;
}

/** Where an automatic renewal payment stands at the provider. */
export type RenewalPayment =
  | ({ status: "PAID"; providerPaymentId: string } & PaidAmount)
  /** Not paid; the card may be (re)tried. */
  | { status: "READY" }
  /** Settling at the provider: wait, never charge again. */
  | { status: "PROCESSING" }
  | { status: "CANCELED" }
  /** `final`: trying the same card again can't work. */
  | { status: "DECLINED"; code: string; final: boolean };

/** Saved-card payments, for providers that support them (Stripe). Every method
 *  that can't get a clear answer throws: the caller must then look the payment
 *  up again, never assume it failed. */
export interface RenewalGateway {
  /** The reusable card a completed payment used; null if it saved none. */
  savedCard(paymentId: string): Promise<SavedCard | null>;
  /** Opens a payment without charging anything; returns its id. */
  createRenewalPayment(order: OrderRow, card: Pick<SavedCard, "customerId" | "paymentMethodId">): Promise<string>;
  /** Charges it. One payment can only ever succeed once. */
  confirmRenewalPayment(paymentId: string, card: Pick<SavedCard, "paymentMethodId">): Promise<RenewalPayment>;
  lookupRenewalPayment(paymentId: string): Promise<RenewalPayment>;
  /** Deletes the card at the provider. Fine to call twice. */
  removeSavedCard(paymentMethodId: string): Promise<void>;
}

export interface PaymentGateway {
  readonly name: PaymentGatewayName;
  isConfigured(): boolean;
  startPayment(order: OrderRow, urls: PaymentUrls): Promise<StartPaymentResult>;
  /** Optional because not every provider can safely inspect/expire its hosted checkout. */
  reconcilePendingPayment?(order: OrderRow): Promise<PendingPaymentResolution>;
  refund(order: OrderRow): Promise<void>;
  verifyWebhook(input: WebhookInput): Promise<WebhookResult>;
}
