import { z } from "zod";
import { isIsoCountryCode } from "../countries.js";

// Admin-facing pricing management. The Region table is the checkout source of
// truth (its `multiplier` is what pricing uses); a tier is a named multiplier
// that its assigned, non-overridden regions inherit. All prices are AUD (the
// base currency); `fxRate` is AUD -> local for the display estimate only. The
// default region (AU) is the base: its currency (AUD), fxRate (1) and
// multiplier (1) can't be changed.

// A PPP multiplier: 1 = full price, 0.5 = half. Capped at 2 to allow premium
// regions without letting a typo 10x a price.
const multiplier = z.number().min(0.01).max(2);

export const UpsertTierSchema = z.object({
  name: z.string().min(2).max(80),
  multiplier,
});
export type UpsertTierInput = z.infer<typeof UpsertTierSchema>;

export const PatchTierSchema = z.object({
  name: z.string().min(2).max(80).optional(),
  multiplier: multiplier.optional(),
});
export type PatchTierInput = z.infer<typeof PatchTierSchema>;

export const PatchRegionSchema = z
  .object({
    tierId: z.string().min(1).optional(),
    fxRate: z.number().positive().max(100000).optional(),
    currency: z.string().min(2).max(8).optional(),
    symbol: z.string().min(1).max(6).optional(),
    // When `override` is true the region keeps its own multiplier instead of
    // inheriting the tier's. Setting a multiplier implies an override.
    override: z.boolean().optional(),
    multiplier: multiplier.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "No fields to update");
export type PatchRegionInput = z.infer<typeof PatchRegionSchema>;

/** Add a country to the pricing table. `code` is ISO 3166-1 alpha-2. */
export const CreateRegionSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .length(2)
    .refine((c) => isIsoCountryCode(c), "Unknown country code"),
  tierId: z.string().min(1).optional(),
  currency: z.string().trim().min(2).max(8).toUpperCase(),
  symbol: z.string().trim().min(1).max(6),
  locale: z.string().trim().min(2).max(16).optional(),
  fxRate: z.number().positive().max(100000),
  override: z.boolean().optional(),
  multiplier: multiplier.optional(),
});
export type CreateRegionInput = z.infer<typeof CreateRegionSchema>;

export const AdminFxRateQuerySchema = z.object({
  currency: z.string().trim().toUpperCase().min(3).max(8),
});
export type AdminFxRateQuery = z.infer<typeof AdminFxRateQuerySchema>;

export interface AdminFxRateDto {
  currency: string;
  /** 1 AUD = `rate` units of `currency`. */
  rate: number;
}

export interface AdminTierDto {
  id: string;
  name: string;
  multiplier: number;
  /** Countries (region names) currently assigned to this tier. */
  countries: string[];
}

export interface AdminRegionDto {
  code: string;
  country: string;
  flag: string;
  currency: string;
  symbol: string;
  locale: string;
  fxRate: number;
  /** ISO date of the last FX-job refresh; null = never refreshed (seeded rate). */
  fxUpdatedAt: string | null;
  /**
   * The daily FX job hasn't landed a rate for this currency recently. Computed
   * server-side against the same clock the job runs on — a client can't judge
   * this, its own clock may be skewed. Always false for AUD (the 1.0 base).
   */
  fxStale: boolean;
  multiplier: number;
  tierId: string | null;
  override: boolean;
}

export interface AdminPricingDto {
  tiers: AdminTierDto[];
  regions: AdminRegionDto[];
}
