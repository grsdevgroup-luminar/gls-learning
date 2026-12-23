import type { OrdersService } from "../commerce/orders.service";

export type OrderRow = NonNullable<
  Awaited<ReturnType<OrdersService["findById"]>>
>;

/** Provider decimal amount ("59.99") to cents; NaN (never equal to an order
 *  total) for anything malformed, so a bad payload fails the amount check. */
export const toCents = (value?: string): number =>
  value && /^\d+(\.\d+)?$/.test(value)
    ? Math.round(Number(value) * 100)
    : NaN;

/** What the buyer sees on the provider's checkout page. */
export const orderLabel = (order: Pick<OrderRow, "purpose" | "planInterval" | "items">): string =>
  order.purpose === "ORG_SUBSCRIPTION"
    ? `Organization plan (${order.planInterval === "YEARLY" ? "1 year" : "1 month"})`
    : order.items.length === 1
      ? order.items[0].titleSnapshot
      : `${order.items.length} courses`;
