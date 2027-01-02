import { describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import { PaymentsService } from "../payments.service";
import { StripeGateway } from "../gateways/stripe/stripe.gateway";
import { paypalReversal } from "../gateways/paypal/paypal.gateway";

const sub = { id: "ord_1", purpose: "ORG_SUBSCRIPTION", status: "PAID", totalCents: 9900, currency: "AUD" };

function setup(reversal: Record<string, unknown>, order: Record<string, unknown> | null = sub, throws = false) {
  const repo = {
    isWebhookProcessed: vi.fn(async () => false),
    markWebhookProcessed: vi.fn(),
    findOrderByPaymentIds: vi.fn(async () => order),
  };
  const orders = {
    reverseSubscription: vi.fn(async () => { if (throws) throw new Error("db blip"); }),
    flagSubscriptionForReview: vi.fn(),
    fulfill: vi.fn(),
  };
  const gateway = { verifyWebhook: async () => ({ eventId: "evt", reversal: { paymentIds: ["pi_1"], amountCents: 9900, currency: "aud", ...reversal } }) };
  const svc = new PaymentsService({ get: () => "" } as never, repo as never, orders as never, { getGateway: () => gateway } as never, {} as never);
  return { run: () => svc.handleStripeWebhook(Buffer.from(""), "sig"), repo, orders };
}

describe("refunds and disputes reported by the provider", () => {
  it.each(["REFUND", "DISPUTE_LOST"])("a full %s takes the plan time back", async (kind) => {
    const { run, orders, repo } = setup({ kind });
    await run();
    expect(orders.reverseSubscription).toHaveBeenCalledWith(sub, expect.objectContaining({ actorUserId: null }));
    expect(repo.markWebhookProcessed).toHaveBeenCalled();
  });

  it.each([
    ["partial refund", { kind: "REFUND", amountCents: 5000 }],
    ["unknown amount", { kind: "REFUND", amountCents: null }],
    ["other currency", { kind: "REFUND", currency: "usd" }],
    ["opened dispute", { kind: "DISPUTE_OPENED" }],
    ["unclear dispute", { kind: "DISPUTE_UNCLEAR" }],
  ])("%s only alerts admins", async (_, reversal) => {
    const { run, orders } = setup(reversal);
    await run();
    expect(orders.reverseSubscription).not.toHaveBeenCalled();
    expect(orders.flagSubscriptionForReview).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an order already refunded in the admin panel", { ...sub, status: "REFUNDED" }],
    ["a course order", { ...sub, purpose: "COURSE" }],
    ["an unknown payment", null],
  ])("ignores %s", async (_, order) => {
    const { run, orders } = setup({ kind: "REFUND" }, order);
    await run();
    expect(orders.reverseSubscription).not.toHaveBeenCalled();
    expect(orders.flagSubscriptionForReview).not.toHaveBeenCalled();
  });

  it("stays retryable when handling fails", async () => {
    const { run, repo } = setup({ kind: "REFUND" }, sub, true);
    await expect(run()).rejects.toThrow("db blip");
    expect(repo.markWebhookProcessed).not.toHaveBeenCalled();
  });
});

describe("Stripe refund and dispute events", () => {
  const secret = "whsec_test";
  const gateway = new StripeGateway({ get: (k: string) => (k === "STRIPE_SECRET_KEY" ? "sk_test_x" : k === "STRIPE_WEBHOOK_SECRET" ? secret : undefined) } as never);
  const verify = (type: string, object: Record<string, unknown>) => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
    const signature = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret });
    return gateway.verifyWebhook({ rawBody: Buffer.from(payload), signature });
  };

  it("reads refunds and lost disputes, and ignores won ones", async () => {
    await expect(verify("charge.refunded", { payment_intent: "pi_1", amount: 9900, amount_refunded: 5000, currency: "aud" }))
      .resolves.toEqual({ eventId: "evt_1", reversal: { kind: "REFUND", paymentIds: ["pi_1"], amountCents: 5000, currency: "aud" } });
    const dispute = { payment_intent: "pi_1", amount: 9900, currency: "aud" };
    await expect(verify("charge.dispute.created", { ...dispute, status: "needs_response" })).resolves.toMatchObject({ reversal: { kind: "DISPUTE_OPENED" } });
    await expect(verify("charge.dispute.closed", { ...dispute, status: "lost" })).resolves.toMatchObject({ reversal: { kind: "DISPUTE_LOST", amountCents: 9900 } });
    await expect(verify("charge.dispute.closed", { ...dispute, status: "won" })).resolves.toEqual({ eventId: "evt_1" });
  });
});

describe("PayPal refund and dispute events", () => {
  const aud = (value: string) => ({ currency_code: "AUD", value });
  const links = [
    { rel: "self", href: "https://api.paypal.com/v2/payments/refunds/REF1" },
    { rel: "up", href: "https://api.paypal.com/v2/payments/captures/CAP1" },
  ];

  it("finds the capture and the running total of a refund", () => {
    expect(paypalReversal("PAYMENT.CAPTURE.REFUNDED", { id: "REF1", amount: aud("49.00"), links, seller_payable_breakdown: { total_refunded_amount: aud("99.00") } }))
      .toEqual({ kind: "REFUND", paymentIds: ["CAP1"], amountCents: 9900, currency: "AUD" });
    expect(paypalReversal("PAYMENT.CAPTURE.REVERSED", { id: "REF1", amount: aud("99.00"), links })).toMatchObject({ paymentIds: ["CAP1"], amountCents: 9900 });
  });

  it("doesn't mistake a capture's paid amount for the refunded amount", () => {
    const self = [{ rel: "self", href: "https://api.paypal.com/v2/payments/captures/CAP1" }];
    expect(paypalReversal("PAYMENT.CAPTURE.REFUNDED", { id: "CAP1", status: "PARTIALLY_REFUNDED", amount: aud("99.00"), links: self }))
      .toMatchObject({ paymentIds: ["CAP1"], amountCents: null });
    expect(paypalReversal("PAYMENT.CAPTURE.REFUNDED", { id: "CAP1", status: "REFUNDED", amount: aud("99.00"), links: self }))
      .toMatchObject({ paymentIds: ["CAP1"], amountCents: 9900 });
  });

  it("reads dispute results", () => {
    const disputed_transactions = [{ seller_transaction_id: "CAP1" }];
    const resolved = (outcome_code: string) => paypalReversal("CUSTOMER.DISPUTE.RESOLVED", { disputed_transactions, dispute_outcome: { outcome_code, amount_refunded: aud("99.00") } });
    expect(paypalReversal("CUSTOMER.DISPUTE.CREATED", { disputed_transactions })).toMatchObject({ kind: "DISPUTE_OPENED", paymentIds: ["CAP1"] });
    expect(resolved("RESOLVED_BUYER_FAVOUR")).toMatchObject({ kind: "DISPUTE_LOST", amountCents: 9900 });
    expect(resolved("RESOLVED_SELLER_FAVOUR")).toBeNull();
    expect(resolved("SOMETHING_NEW")).toMatchObject({ kind: "DISPUTE_UNCLEAR" });
  });
});
