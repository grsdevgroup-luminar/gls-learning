import { z } from "zod";
import { UserRole } from "../enums.js";
import { isIsoCountryCode } from "../countries.js";

/** The 6-digit one-time code emailed for passwordless sign-in/sign-up. */
export const OTP_CODE_LENGTH = 6;
export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from your email");

const emailFormatSchema = z.string().email("Enter a valid email address");

/**
 * Email validation shared by the browser and API.
 *
 * Do not trim here: leading/trailing whitespace is input that should be
 * rejected explicitly instead of silently changing the credential the user
 * entered.
 */
export const emailSchema = z
  .string()
  .min(1, "Email is required")
  .max(254, "Email is too long")
  .refine((value) => value === value.trim(), {
    message: "Email must not have leading or trailing whitespace",
  })
  .refine((value) => emailFormatSchema.safeParse(value).success, {
    message: "Enter a valid email address",
  });

/** Canonical form for a validated email before persistence or lookup. */
export function normalizeEmail(value: string): string {
  return value.replace(/\s+/g, "").toLowerCase();
}

/** ISO 3166-1 alpha-2 code from our supported country list, uppercased for storage. */
export const countryCodeSchema = z
  .string()
  .min(1, "Country is required")
  .transform((v) => v.trim().toUpperCase())
  .pipe(
    z
      .string()
      .length(2, "Select a valid country")
      .refine(isIsoCountryCode, { message: "Select a valid country" }),
  );

export const requestOtpSchema = z.object({
  email: emailSchema,
  /** "login" refuses unknown/suspended accounts up front so the user isn't
   *  left waiting for a code that can never work; "signup" sends to any
   *  address (the register endpoints do their own conflict checks);
   *  "organization" refuses an email that already has an account or an
   *  organization application under review, before any code is sent. */
  intent: z.enum(["login", "signup", "organization"]),
});
export type RequestOtpInput = z.infer<typeof requestOtpSchema>;

export interface RequestOtpResultDto {
  ok: true;
  /** Seconds before another code may be requested for this email. */
  resendAfter: number;
}

export const registerSchema = z.object({
  name: z.string().min(1).max(120),
  email: emailSchema,
  code: otpCodeSchema,
  country: countryCodeSchema,
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  code: otpCodeSchema,
});
export type LoginInput = z.infer<typeof loginSchema>;

/** The authenticated user shape returned by GET /auth/me. Never includes
 *  tokens. */
export interface AuthUserDto {
  id: string;
  email: string;
  name: string;
  avatar: string | null;
  country: string | null;
  /** E.164; null until the learner adds one. Required for SMS reminders. */
  phone: string | null;
  role: UserRole;
  emailVerified: boolean;
  instructorStatus?: "PENDING" | "APPROVED" | "REJECTED" | null;
  /** Same idea as instructorStatus — lets the frontend route a pending/rejected
   *  delivery-partner applicant to /delivery-partner right after login instead
   *  of /dashboard, without a second request. */
  deliveryPartnerStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
}

export interface AuthTokensDto {
  accessToken: string;
  /** seconds until the access token expires */
  expiresIn: number;
}
