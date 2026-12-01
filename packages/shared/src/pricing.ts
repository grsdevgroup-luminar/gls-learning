// ---------------------------------------------------------------------------
// Regional / PPP pricing on integer cents of the base currency (AUD — see
// money.ts). Used authoritatively by the API at checkout and for preview by
// the frontend. Region rows themselves live in the DB (Region/PricingTier) and
// are passed in here. The region that prices a checkout is always resolved
// server-side (profile country, else GeoIP) — never taken from the client.
// ---------------------------------------------------------------------------

export interface RegionRow {
  code: string;
  country: string;
  flag: string;
  currency: string;
  symbol: string;
  locale: string;
  fxRate: number; // AUD -> local conversion (display only)
  multiplier: number; // PPP/region discount applied to the AUD base price
  tierId: string;
  override?: boolean;
}

/** The base-currency region: full price, fxRate 1. Also the pricing fallback
 *  for every country that has no Region row of its own. */
export const DEFAULT_REGION = "AU";

/** A local-currency estimate is hidden once its rate is older than this. */
export const FX_DISPLAY_STALE_AFTER_MS = 72 * 60 * 60 * 1000;

/** How a buyer's local currency is shown next to the charged AUD price. */
export interface DisplayCurrencyDto {
  currency: string; // ISO 4217, never the base currency
  symbol: string;
  fxRate: number; // 1 AUD = fxRate units of `currency`
  asOf: string; // ISO timestamp of the rate
}

/**
 * Pricing context for the current visitor, resolved server-side by
 * GET /pricing/context: signed-in users by their profile (signup) country,
 * everyone else by GeoIP. `region` is what checkout will charge with;
 * `display` is the optional local-currency estimate (null when the visitor's
 * currency is AUD, unknown, or its rate is missing/stale).
 */
export interface PricingContextDto {
  country: string | null;
  source: "profile" | "geo" | "default";
  region: RegionRow;
  display: DisplayCurrencyDto | null;
}

/**
 * Base-currency price (cents) after the region/PPP discount, rounded to a
 * ".99" price point. Free stays free, and the result never exceeds the base
 * price (a sub-dollar course must not get dearer in a "discounted" region).
 */
export function regionalPriceCents(
  baseCents: number,
  region: Pick<RegionRow, "multiplier">,
): number {
  if (baseCents <= 0) return 0;
  if (region.multiplier === 1) return baseCents;
  const raw = baseCents * region.multiplier;
  // floor to whole units, then add 99 cents — never above the base price.
  const wholeUnits = Math.floor(raw / 100);
  return Math.min(baseCents, wholeUnits * 100 + 99);
}

/**
 * Inverts `regionalPriceCents`: given a bound expressed in *regional*
 * (already-discounted) AUD cents — e.g. a catalog price-filter label like
 * "under $30" — returns the equivalent bound in *raw* `basePriceCents` terms.
 *
 * Needed because course prices are stored and filtered in raw AUD, but a
 * price filter's label refers to the discounted price a viewer in that
 * region actually sees on the card. Filtering raw cents directly against a
 * regional bound silently mismatches the two — a course showing
 * "$22.99" on screen can fail an "under $30" filter because its undiscounted
 * price is $64.99. `edge` picks which side of the bucket this bound is:
 * `"max"` widens the raw ceiling enough to admit every course that would
 * round to at or under the bound after discount; `"min"` raises the raw
 * floor to exclude everything that would round below it.
 */
export function rawPriceCentsForRegionalBound(
  regionalBoundCents: number,
  region: Pick<RegionRow, "multiplier">,
  edge: "max" | "min",
): number {
  const m = region.multiplier;
  if (m === 1) return regionalBoundCents;
  if (edge === "max") {
    // Largest whole-dollar bucket (the ".99" rounding step) still <= bound.
    const bucket = Math.floor((regionalBoundCents - 99) / 100);
    return Math.ceil(((bucket + 1) * 100) / m) - 1;
  }
  // Smallest whole-dollar bucket still >= bound.
  const bucket = Math.ceil((regionalBoundCents - 99) / 100);
  return Math.ceil((bucket * 100) / m);
}

/**
 * Local-currency estimate of a base (AUD) cents amount, e.g. "kr 268 DKK".
 * Whole units for large amounts or weak currencies, cents otherwise; the ISO
 * code is always appended because symbols are ambiguous ("kr" is DKK/SEK/NOK,
 * "$" is USD/CAD/NZD...). Callers prefix "≈" — this is never what's charged.
 */
export function formatLocal(
  baseCents: number,
  display: Pick<DisplayCurrencyDto, "symbol" | "fxRate" | "currency">,
  opts: { precise?: boolean } = {},
): string {
  const local = (baseCents / 100) * display.fxRate;
  const wholeUnits = !opts.precise && (local >= 100 || display.fxRate >= 50);
  // en-US grouping always, to avoid SSR/CSR hydration mismatches.
  const numberStr = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: wholeUnits ? 0 : 2,
    maximumFractionDigits: wholeUnits ? 0 : 2,
  }).format(local);
  const code = display.currency.toUpperCase();
  return display.symbol && display.symbol !== code
    ? `${display.symbol} ${numberStr} ${code}`
    : `${numberStr} ${code}`;
}
