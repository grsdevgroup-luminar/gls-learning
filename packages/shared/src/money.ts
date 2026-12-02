// ---------------------------------------------------------------------------
// Money is always stored and transported as integer cents of the row's own
// currency to avoid float drift. The platform base (what every new order is
// charged in, what earnings/credit/payouts are held in) is AUD. Rows created
// before the 2026-12 cutover may carry currency "USD" — format those with
// `formatMoney(cents, row.currency)`, never with the base helper.
// ---------------------------------------------------------------------------

/** The currency every new order is charged in and every balance is held in. */
export const BASE_CURRENCY = "AUD";

/**
 * Fixed USD→AUD rate used for the one-time cutover (migration
 * 20261201000000_aud_base_currency) and for anything that must convert a
 * pre-cutover USD amount afterwards (refunding a legacy USD order to store
 * credit, a late payment on a legacy USD order). open.er-api.com, 2026-12-01.
 * Never change this — it must equal the rate baked into the migration.
 */
export const LEGACY_USD_TO_AUD = 1.511942;

/**
 * Convert integer cents in `currency` to base (AUD) cents. Only the base and
 * legacy USD are ever stored; anything else is a programming error.
 */
export function toBaseCents(cents: number, currency: string): number {
  const c = currency.toUpperCase();
  if (c === BASE_CURRENCY) return cents;
  if (c === "USD") return Math.round(cents * LEGACY_USD_TO_AUD);
  throw new Error(`No conversion from ${currency} to ${BASE_CURRENCY}`);
}

export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

export function toDollars(cents: number): number {
  return cents / 100;
}

/**
 * Format integer cents in an ISO currency: (5999,"AUD") -> "A$59.99",
 * (5999,"USD") -> "$59.99". en-US always prints the "A$" prefix for AUD
 * (en-AU would print a bare "$", ambiguous for a global audience) and gives
 * SSR and the browser identical strings.
 */
export function formatMoney(cents: number, currency: string = BASE_CURRENCY): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

/** Base-currency (AUD) cents -> "A$59.99". */
export function formatAud(cents: number): string {
  return formatMoney(cents, BASE_CURRENCY);
}
