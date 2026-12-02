import { BASE_CURRENCY } from "@grslearning/shared";

/** Shared parse of the AUD-base FX feed used by the daily job and admin lookup. */

export function isSaneFxRate(rate: unknown): rate is number {
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0 && rate < 100_000;
}

/** Display FX is AUD → local. 6 significant digits: several AUD rates sit well
 *  below 1 (GBP ≈0.52, KWD ≈0.20), where 2 decimals would be several % off. */
export function roundFxRate(rate: number): number {
  return Number(rate.toPrecision(6));
}

export async function fetchRates(
  url: string,
  expectedBase: string = BASE_CURRENCY,
): Promise<Record<string, unknown>> {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as {
    result?: string;
    base_code?: string;
    "error-type"?: string;
    // keyed v6.exchangerate-api.com uses conversion_rates; keyless open.er-api.com uses rates
    conversion_rates?: Record<string, unknown>;
    rates?: Record<string, unknown>;
  };
  // exchangerate-api reports failure in the body with a 200 status.
  if (body.result && body.result !== "success") throw new Error(`feed result=${body.result} ${body["error-type"] ?? ""}`.trim());
  // A stale FX_RATES_URL (e.g. …/latest/USD) would otherwise store rates ~1.5x off.
  if (body.base_code !== expectedBase) {
    throw new Error(`feed base ${body.base_code ?? "missing"} != ${expectedBase}`);
  }
  const rates = body.conversion_rates ?? body.rates;
  if (!rates || typeof rates !== "object") throw new Error("no rates in response");
  return rates;
}

/** AUD is the base — never take the feed's AUD quote. */
export function rateFromFeed(
  rates: Record<string, unknown>,
  currency: string,
): number | undefined {
  const code = currency.toUpperCase();
  if (code === BASE_CURRENCY) return 1;
  const rate = rates[code];
  return isSaneFxRate(rate) ? roundFxRate(rate) : undefined;
}
