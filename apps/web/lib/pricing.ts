// Region pricing for the storefront. The visitor's pricing context (region +
// optional local-currency estimate) is resolved server-side by
// `GET /pricing/context` and exposed by the store; the math lives in
// `@grslearning/shared` so preview here and the authoritative re-price at
// checkout can't drift apart.
//
// Shared works in integer cents; the legacy storefront types carry dollars.
// These wrappers bridge that at the call site rather than reworking every page.

import {
  formatLocal as formatLocalCents,
  regionalPriceCents,
  toCents,
  toDollars,
  type DisplayCurrencyDto,
  type RegionRow,
} from "@grslearning/shared";

export { DEFAULT_REGION, type DisplayCurrencyDto, type RegionRow } from "@grslearning/shared";

/**
 * Region used before the API responds, and if it's unreachable. Full price in
 * AUD: the fallback must never invent a discount the server won't honour at
 * checkout.
 */
export const FALLBACK_REGION: RegionRow = {
  code: "AU",
  country: "Australia",
  flag: "🇦🇺",
  currency: "AUD",
  symbol: "A$",
  locale: "en-AU",
  fxRate: 1,
  multiplier: 1,
  tierId: "t1",
};

/** AUD price (dollars) after the region/PPP discount. */
export function regionalAud(basePrice: number, region: Pick<RegionRow, "multiplier">): number {
  return toDollars(regionalPriceCents(toCents(basePrice), region));
}

/** Local-currency estimate of an AUD dollar amount, e.g. "kr 268 DKK". Callers prefix "≈". */
export function formatLocal(
  aud: number,
  display: DisplayCurrencyDto,
  opts?: { precise?: boolean },
): string {
  return formatLocalCents(toCents(aud), display, opts);
}

const AS_OF = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "1 Dec 2026" — fixed locale/zone so SSR and the browser agree. */
export function formatRateDate(iso: string): string {
  return AS_OF.format(new Date(iso));
}
