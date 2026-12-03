import { z } from "zod";

/** Standard pagination query params for list endpoints. */
export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
export type PaginationQuery = z.infer<typeof paginationQuerySchema>;

/** Pagination + a free-text search term, for admin list endpoints. */
export const searchQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().optional(),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Calendar month in UTC, e.g. "2026-11". */
export const yearMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM");

/** One month of earnings (AUD cents) — instructor sales or partner commissions. */
export interface MonthlyEarningsDto {
  /** "YYYY-MM" (UTC). */
  month: string;
  salesCount: number;
  earnedCents: number;
  refundedCents: number;
  netCents: number;
}

/** RFC-7807-ish problem detail shape returned by the API exception filter. */
export interface ProblemDetail {
  statusCode: number;
  error: string;
  message: string | string[];
  path?: string;
  timestamp?: string;
}
