import { describe, expect, it, vi } from "vitest";
import Stripe from "stripe";
import { PaymentsService } from "../payments.service";
import { StripeGateway } from "../gateways/stripe/stripe.gateway";

const secret = "whsec_test";
const card = { customerId: "cus_1", paymentMethodId: "pm_1" };
const order = (o: Record<string, unknown> = {}) => ({
  id: "ord_1", purpose: "ORG_SUBSCRIPTION", gateway: "STRIPE", planInterval: "MONTHLY", status: "PENDING",
  totalCents: 9900, currency: "AUD", items: [], providerRef: null, renewalFor: new Date(), renewalAttempts: 1, autoRenewRequested: false, ...o,
}) as never;
const intent = (o: Record<string, unknown> = {}) => ({ id: "pi_1", status: "requires_confirmation", amount_received: 0, currency: "aud", ...o });
const paid = intent({ status: "succeeded", amount_received: 9900 });

function setup() {
  const pi = {
    create: vi.fn().mockResolvedValue(intent()),
    confirm: vi.fn().mockResolvedValue(paid),
    retrieve: vi.fn().mockResolvedValue(intent()),
    cancel: vi.fn().mockResolvedValue(intent({ status: "canceled" })),
  };
  const sessions = { create: vi.fn().mockResolvedValue({ id: "cs_1", url: "https://pay" }) };
  const detach = vi.fn();
  const gateway = new StripeGateway({ get: (k: string) => (k === "STRIPE_SECRET_KEY" ? "sk_test_x" : k === "STRIPE_WEBHOOK_SECRET" ? secret : undefined) } as never);
  Object.assign(gateway, { client: { paymentIntents: pi, checkout: { sessions }, paymentMethods: { detach }, webhooks: new Stripe("sk_test_x").webhooks } });
  const repo = { updateOrderProviderRef: vi.fn(), isWebhookProcessed: vi.fn(async () => false), markWebhookProcessed: vi.fn() };
  const orders = { fulfill: vi.fn(), findById: vi.fn(), startAutoRenew: vi.fn().mockResolvedValue([]) };
  const svc = new PaymentsService({ get: () => "" } as never, repo as never, orders as never, { getGateway: () => gateway } as never, gateway);
  const webhook = (type: string, object: Record<string, unknown>) => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
    return svc.handleStripeWebhook(Buffer.from(payload), new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret }));
  };
  return { pi, sessions, detach, gateway, repo, orders, svc, webhook };
}

describe("checkout", () => {
  it("saves the card only when the buyer asked for automatic renewal", async () => {
    const { gateway, sessions } = setup();
    await gateway.startPayment(order({ renewalFor: null }), { successUrl: "s", cancelUrl: "c" });
    expect(sessions.create.mock.calls[0][0]).not.toHaveProperty("payment_intent_data");
    await gateway.startPayment(order({ renewalFor: null, autoRenewRequested: true }), { successUrl: "s", cancelUrl: "c" });
    expect(sessions.create.mock.calls[1][0]).toMatchObject({ payment_intent_data: { setup_future_usage: "off_session" }, customer_creation: "always" });
    expect(sessions.create.mock.calls[1][0].custom_text.submit.message).toContain("every month at up to A$99.00");
  });
});

describe("chargeRenewal", () => {
  it("stores the payment's id before charging it", async () => {
    const { svc, pi, repo, orders } = setup();
    await expect(svc.chargeRenewal(order(), card)).resolves.toMatchObject({ status: "PAID" });
    expect(pi.create.mock.calls[0][0]).toMatchObject({ amount: 9900, currency: "aud", customer: "cus_1", metadata: { renewalOrderId: "ord_1" } });
    expect(pi.create.mock.calls[0][0]).not.toHaveProperty("confirm");
    expect(repo.updateOrderProviderRef.mock.invocationCallOrder[0]).toBeLessThan(pi.confirm.mock.invocationCallOrder[0]);
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "pi_1");
  });

  it("reuses the order's payment, and never charges one that already went through", async () => {
    const { svc, pi, orders } = setup();
    pi.retrieve.mockResolvedValue(paid);
    await svc.chargeRenewal(order({ providerRef: "pi_1" }), card);
    expect(pi.create).not.toHaveBeenCalled();
    expect(pi.confirm).not.toHaveBeenCalled();
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "pi_1");
  });

  it("looks a lost reply up instead of calling it a failure", async () => {
    const { svc, pi } = setup();
    pi.confirm.mockRejectedValue(new Stripe.errors.StripeConnectionError({ message: "timeout" } as never));
    pi.retrieve.mockResolvedValue(paid);
    await expect(svc.chargeRenewal(order(), card)).resolves.toMatchObject({ status: "PAID" });
    pi.retrieve.mockRejectedValue(new Error("still down"));
    await expect(svc.chargeRenewal(order(), card)).resolves.toEqual({ status: "UNKNOWN" });
  });

  it("doesn't apply a payment of the wrong amount", async () => {
    const { svc, pi, orders } = setup();
    pi.confirm.mockResolvedValue(intent({ status: "succeeded", amount_received: 1 }));
    await expect(svc.chargeRenewal(order(), card)).resolves.toEqual({ status: "UNKNOWN" });
    expect(orders.fulfill).not.toHaveBeenCalled();
  });

  it.each([
    ["insufficient_funds", false],
    ["authentication_required", true],
    ["stolen_card", true],
  ])("a %s decline: final = %s", async (decline_code, final) => {
    const { svc, pi } = setup();
    pi.confirm.mockRejectedValue(new Stripe.errors.StripeCardError({ type: "card_error", code: "card_declined", decline_code, message: "no" } as never));
    pi.retrieve.mockResolvedValue(intent({ status: "requires_payment_method" }));
    await expect(svc.chargeRenewal(order(), card)).resolves.toEqual({ status: "DECLINED", code: decline_code, final });
  });
});

describe("paying by hand while an automatic payment is open", () => {
  it("cancels the automatic one, or reports it when it already went through", async () => {
    const { gateway, pi } = setup();
    await expect(gateway.reconcilePendingPayment(order({ providerRef: "pi_1" }))).resolves.toEqual({ status: "ABANDONED" });
    pi.cancel.mockRejectedValue(new Error("already succeeded"));
    pi.retrieve.mockResolvedValue(paid);
    await expect(gateway.reconcilePendingPayment(order({ providerRef: "pi_1" }))).resolves.toMatchObject({ status: "PAID", amountCents: 9900 });
  });
});

describe("Stripe messages", () => {
  it("applies a renewal payment, and ignores payments that aren't renewals", async () => {
    const { webhook, orders } = setup();
    orders.findById.mockResolvedValue(order());
    await webhook("payment_intent.succeeded", { ...paid, metadata: {} });
    expect(orders.fulfill).not.toHaveBeenCalled();
    await webhook("payment_intent.succeeded", { ...paid, metadata: { renewalOrderId: "ord_1" } });
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "pi_1");
  });

  it("stays unprocessed when the card couldn't be read, so Stripe sends it again", async () => {
    const { webhook, orders, pi, repo } = setup();
    orders.findById.mockResolvedValue(order({ renewalFor: null, autoRenewRequested: true }));
    const session = { metadata: { orderId: "ord_1" }, payment_status: "paid", payment_intent: "pi_1", amount_total: 9900, currency: "aud" };
    pi.retrieve.mockRejectedValue(new Error("down"));
    await expect(webhook("checkout.session.completed", session)).rejects.toThrow("down");
    expect(repo.markWebhookProcessed).not.toHaveBeenCalled();

    pi.retrieve.mockResolvedValue({ ...paid, setup_future_usage: "off_session", customer: "cus_1", payment_method: { id: "pm_1", card: { brand: "visa", last4: "4242" } } });
    await webhook("checkout.session.completed", session);
    expect(orders.startAutoRenew).toHaveBeenCalledWith(expect.anything(), { customerId: "cus_1", paymentMethodId: "pm_1", label: "Visa ending 4242" });
    expect(repo.markWebhookProcessed).toHaveBeenCalled();
  });
});
