import { describe, expect, it, vi } from "vitest";
import { PaymentsService } from "../payments.service";
import { toCents } from "../types";

const order = {
  id: "ord_1",
  userId: "u1",
  gateway: "STRIPE",
  totalCents: 5999,
  currency: "AUD",
};

function setup(
  verified: Record<string, unknown>,
  opts: { processed?: boolean; fulfillThrows?: boolean; flag?: boolean } = {},
) {
  const repo = {
    isWebhookProcessed: vi.fn(async () => !!opts.processed),
    markWebhookProcessed: vi.fn(async () => ({})),
  };
  const orders = {
    findById: vi.fn(async () => order),
    fulfill: vi.fn(async () => {
      if (opts.fulfillThrows) throw new Error("db blip");
      return {};
    }),
  };
  const gateway = {
    verifyWebhook: vi.fn(async () => verified),
    reconcilePendingPayment: vi.fn(async () => verified),
  };
  const config = { get: (k: string) => (k === "ALLOW_DEV_SIMULATE" ? !!opts.flag : "") };
  const svc = new PaymentsService(
    config as never,
    repo as never,
    orders as never,
    { getGateway: () => gateway } as never,
    {} as never,
  );
  return { svc, repo, orders };
}

const paid = {
  eventId: "evt_1",
  orderId: "ord_1",
  providerPaymentId: "pi_1",
  amountCents: 5999,
  currency: "aud",
};

describe("PaymentsService webhook verification", () => {
  it("fulfils when amount and currency match (case-insensitive)", async () => {
    const { svc, orders, repo } = setup(paid);
    await svc.handleStripeWebhook(Buffer.from(""), "sig");
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "pi_1");
    expect(repo.markWebhookProcessed).toHaveBeenCalledWith("stripe", "evt_1");
  });

  it.each([
    ["amount", { amountCents: 6999 }],
    ["currency", { currency: "usd" }],
    ["malformed amount", { amountCents: toCents("59.99abc") }],
  ])("does not fulfil on %s mismatch", async (_, patch) => {
    const { svc, orders } = setup({ ...paid, ...patch });
    await svc.handleStripeWebhook(Buffer.from(""), "sig");
    expect(orders.fulfill).not.toHaveBeenCalled();
  });

  it("fulfils a pre-cutover USD session that charged the undiscounted item sum", async () => {
    const { svc, orders } = setup({ ...paid, amountCents: 5000, currency: "usd" });
    orders.findById.mockResolvedValueOnce({
      ...order,
      currency: "USD",
      totalCents: 4000,
      items: [{ priceCents: 3000 }, { priceCents: 2000 }],
    } as never);
    await svc.handleStripeWebhook(Buffer.from(""), "sig");
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "pi_1");
  });

  it("skips an event already processed", async () => {
    const { svc, orders } = setup(paid, { processed: true });
    await svc.handleStripeWebhook(Buffer.from(""), "sig");
    expect(orders.fulfill).not.toHaveBeenCalled();
  });

  it("leaves a failed event unprocessed so the retry runs it", async () => {
    const { svc, repo } = setup(paid, { fulfillThrows: true });
    await expect(svc.handleStripeWebhook(Buffer.from(""), "sig")).rejects.toThrow();
    expect(repo.markWebhookProcessed).not.toHaveBeenCalled();
  });

  it("reconcile turns a mismatched PAID into RESUME", async () => {
    const { svc } = setup({ status: "PAID", amountCents: 100, currency: "AUD" });
    await expect(svc.reconcilePendingPayment(order as never)).resolves.toEqual({
      status: "RESUME",
    });
  });
});

describe("PaymentsService.devSimulate", () => {
  it("is off without ALLOW_DEV_SIMULATE", async () => {
    const { svc, orders } = setup(paid);
    await expect(svc.devSimulate("u1", "ord_1")).rejects.toThrow();
    expect(orders.fulfill).not.toHaveBeenCalled();
  });

  it("refuses another user's order", async () => {
    const { svc, orders } = setup(paid, { flag: true });
    await expect(svc.devSimulate("u2", "ord_1")).rejects.toThrow();
    expect(orders.fulfill).not.toHaveBeenCalled();
  });

  it("fulfils the caller's own order when enabled", async () => {
    const { svc, orders } = setup(paid, { flag: true });
    await svc.devSimulate("u1", "ord_1");
    expect(orders.fulfill).toHaveBeenCalledWith("ord_1", "dev_simulated");
  });
});

describe("toCents", () => {
  it("parses provider decimals and rejects junk", () => {
    expect(toCents("59.99")).toBe(5999);
    expect(toCents("59.9900")).toBe(5999);
    expect(toCents(undefined)).toBeNaN();
    expect(toCents("-1")).toBeNaN();
  });
});
