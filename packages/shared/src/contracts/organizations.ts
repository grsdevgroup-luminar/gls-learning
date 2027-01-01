import { z } from "zod";
import { OrgStatus, OrgMemberRole, OrgSuspensionMode } from "../enums";
import { countryCodeSchema, emailSchema, otpCodeSchema } from "./auth.js";
import { PARTNER_MAX_CUSTOM_FIELDS, partnerCustomFieldSchema, type PartnerCustomField } from "./delivery-partner.js";

export const CreateOrganizationSchema = z.object({
  name: z.string().min(2).max(120),
  domain: z.string().optional(),
  adminEmail: z.string().email(),
  adminName: z.string().min(1).max(120).optional(),
  /** Set when approving a signup application: marks it approved in the same transaction. */
  applicationId: z.string().optional(),
});
export type CreateOrganizationInput = z.infer<typeof CreateOrganizationSchema>;

export const UpdateOrganizationSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  domain: z.string().optional(),
  logoUrl: z.string().url().optional(),
  /** Platform-admin only. Seats, course quotas and certificates come from the
   *  org's plan (Admin → Plans / assign plan), never from this endpoint. */
  status: z.nativeEnum(OrgStatus).optional(),
  /** Only meaningful when `status` is being set to SUSPENDED. */
  suspensionMode: z.nativeEnum(OrgSuspensionMode).optional(),
  /** Required when `suspensionMode` is GRACE_PERIOD. */
  graceDays: z.number().int().min(1).max(90).optional(),
  /** Platform-admin only: seats the org asked for (drives its upgrade prompt).
   *  null clears it. */
  requestedSeats: z.number().int().min(1).max(100000).nullable().optional(),
});
export type UpdateOrganizationInput = z.infer<typeof UpdateOrganizationSchema>;

/**
 * Certificate images travel as small data: URLs, each limited to ~60 KB (the
 * branding route accepts a 512 KB JSON body for up to three of them). The web
 * app resizes and re-encodes uploads to fit. SVG is not accepted — it can
 * carry scripts — so the web app rasterises SVG uploads first.
 */
export const CERTIFICATE_IMAGE_MAX_CHARS = 60_000;
const certificateImage = (label: string) =>
  z
    .string()
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/, `${label} must be a PNG, JPEG or WebP image.`)
    .max(CERTIFICATE_IMAGE_MAX_CHARS, `${label} is too large. Use a smaller image.`);

export const CERTIFICATE_BRANDING_LIMITS = {
  issuerName: 120,
  signatoryName: 80,
  signatoryTitle: 100,
  address: 120,
  phone: 40,
  email: 120,
  website: 120,
} as const;

/** Bundled typefaces; each preset uses one family for the whole page. Free
 *  font choice would break PDF rendering and the long-name/long-title fitting. */
export const CERTIFICATE_FONT_PRESETS = ["classic", "modern", "elegant", "formal"] as const;
export type CertificateFontPreset = (typeof CERTIFICATE_FONT_PRESETS)[number];
export const CERTIFICATE_ALIGNMENTS = ["left", "center"] as const;
export type CertificateAlignment = (typeof CERTIFICATE_ALIGNMENTS)[number];
/** Horizontal position of the logo, the signature block and the "Issued by"
 *  footer, each set separately from the text alignment. */
export const CERTIFICATE_POSITIONS = ["left", "center", "right"] as const;
export type CertificatePosition = (typeof CERTIFICATE_POSITIONS)[number];
/** Organization certificates carry no GRS branding: logo = the organization's
 *  own logo, faded; custom = an uploaded image. */
export const CERTIFICATE_WATERMARKS = ["none", "logo", "custom"] as const;
export type CertificateWatermark = (typeof CERTIFICATE_WATERMARKS)[number];
/** Frame drawn in the accent colour around the page. */
export const CERTIFICATE_BORDERS = ["double", "simple", "none"] as const;
export type CertificateBorder = (typeof CERTIFICATE_BORDERS)[number];
export const CERTIFICATE_DEFAULT_ACCENT = "#303030";
/** Colour of the smaller details (everything but the heading, learner's
 *  name, course title and frame). Same contrast rule as the accent. */
export const CERTIFICATE_DEFAULT_TEXT = "#303030";
/** Page colour; the GRS certificate's paper by default. */
export const CERTIFICATE_DEFAULT_PAPER = "#e9e9e9";
export const CERTIFICATE_MIN_ACCENT_CONTRAST = 4.5;
/** Body text is near-black, so the page must stay light: pale tints pass,
 *  mid tones don't. */
export const CERTIFICATE_MIN_PAPER_CONTRAST = 14;
const CERTIFICATE_BODY_TEXT = "#111111";

function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** WCAG contrast ratio of an accent colour against the page colour. */
export function certificateAccentContrast(hex: string, paper: string = CERTIFICATE_DEFAULT_PAPER): number {
  return contrast(hex, paper);
}

/** WCAG contrast ratio of the body text against a page colour. */
export function certificatePaperContrast(paper: string): number {
  return contrast(CERTIFICATE_BODY_TEXT, paper);
}

const hexColour = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour like #1f3a93.")
  .transform((v) => v.toLowerCase());

export const OrgCertificateBrandingSchema = z.object({
  issuerName: z.string().trim().min(2, "Organization name is required.").max(CERTIFICATE_BRANDING_LIMITS.issuerName),
  // Optional: without a logo the header is left empty; without a signature
  // a blank space is left above the signatory's name for signing.
  logo: z.union([z.literal(""), certificateImage("Logo")]).default(""),
  logoAlignment: z.enum(CERTIFICATE_POSITIONS).default("center"),
  /** Signature, signatory name and designation. */
  signatureAlignment: z.enum(CERTIFICATE_POSITIONS).default("left"),
  /** "Issued by" footer: organization name, address and contact line. */
  footerAlignment: z.enum(CERTIFICATE_POSITIONS).default("left"),
  signature: z.union([z.literal(""), certificateImage("Signature")]).default(""),
  signatoryName: z.string().trim().min(2, "Signatory name is required.").max(CERTIFICATE_BRANDING_LIMITS.signatoryName),
  signatoryTitle: z.string().trim().min(2, "Signatory title is required.").max(CERTIFICATE_BRANDING_LIMITS.signatoryTitle),
  // Optional: a blank address, phone or email is left off the footer.
  address: z.string().trim().max(CERTIFICATE_BRANDING_LIMITS.address).default(""),
  phone: z.string().trim().max(CERTIFICATE_BRANDING_LIMITS.phone).default(""),
  email: z.union([z.literal(""), z.string().trim().email("Enter a valid email.").max(CERTIFICATE_BRANDING_LIMITS.email)]).default(""),
  website: z
    .string()
    .trim()
    .max(CERTIFICATE_BRANDING_LIMITS.website)
    .regex(/^$|^(https?:\/\/)?[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i, "Enter a website like example.com.")
    .default(""),
  fontPreset: z.enum(CERTIFICATE_FONT_PRESETS).default("classic"),
  alignment: z.enum(CERTIFICATE_ALIGNMENTS).default("left"),
  accentColor: hexColour.default(CERTIFICATE_DEFAULT_ACCENT),
  textColor: hexColour.default(CERTIFICATE_DEFAULT_TEXT),
  paperColor: hexColour
    .refine(
      (v) => certificatePaperContrast(v) >= CERTIFICATE_MIN_PAPER_CONTRAST,
      "That page colour is too dark for the text. Pick a lighter one.",
    )
    .default(CERTIFICATE_DEFAULT_PAPER),
  border: z.enum(CERTIFICATE_BORDERS).default("double"),
  watermark: z.enum(CERTIFICATE_WATERMARKS).default("none"),
  watermarkImage: z.union([z.literal(""), certificateImage("Watermark")]).default(""),
}).superRefine((v, ctx) => {
  if (certificateAccentContrast(v.accentColor, v.paperColor) < CERTIFICATE_MIN_ACCENT_CONTRAST) {
    ctx.addIssue({
      code: "custom",
      path: ["accentColor"],
      message: "That colour is too light to read on this page colour. Pick a darker one.",
    });
  }
  if (certificateAccentContrast(v.textColor, v.paperColor) < CERTIFICATE_MIN_ACCENT_CONTRAST) {
    ctx.addIssue({
      code: "custom",
      path: ["textColor"],
      message: "That text colour is too light to read on this page colour. Pick a darker one.",
    });
  }
  if (v.watermark === "custom" && !v.watermarkImage) {
    ctx.addIssue({ code: "custom", path: ["watermarkImage"], message: "Upload a watermark image." });
  }
}).transform((v) => (
  // Only a custom watermark keeps its image; otherwise don't store it.
  v.watermark === "custom" ? v : { ...v, watermarkImage: "" }
));
export type OrgCertificateBrandingInput = z.infer<typeof OrgCertificateBrandingSchema>;

/** GET /organizations/:id/certificate-branding */
export interface OrgCertificateBrandingStateDto {
  /** Current (newest) version, or null if never saved. */
  current: (OrgCertificateBrandingInput & { id: string; createdAt: string }) | null;
}

export const InviteOrgMemberSchema = z.object({
  email: z.string().email(),
  role: z.nativeEnum(OrgMemberRole),
  /** Role name for a STAFF invite ("Manager", "Admin", …). */
  title: z.string().trim().min(1).max(40).optional(),
}).refine((v) => v.role !== "STAFF" || !!v.title, {
  path: ["title"],
  message: "A role name is required.",
});
export type InviteOrgMemberInput = z.infer<typeof InviteOrgMemberSchema>;

export const RemoveOrgMemberSchema = z.object({
  reason: z.string().trim().min(1, "A reason is required.").max(500),
});
export type RemoveOrgMemberInput = z.infer<typeof RemoveOrgMemberSchema>;

export const AssignOrgCourseSchema = z.object({
  courseId: z.string(),
});
export type AssignOrgCourseInput = z.infer<typeof AssignOrgCourseSchema>;

export const OrgMemberDto = z.object({
  id: z.string(),
  orgId: z.string(),
  userId: z.string().nullable(),
  name: z.string(),
  email: z.string(),
  role: z.nativeEnum(OrgMemberRole),
  title: z.string().nullable(),
  joinedAt: z.string(),
  /** A learner beyond the plan's seat count (by joining order): course access is paused until the plan has room. */
  seatPaused: z.boolean(),
});
export type OrgMemberDto = z.infer<typeof OrgMemberDto>;

export const OrganizationDto = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  domain: z.string().nullable(),
  logoUrl: z.string().nullable(),
  adminEmail: z.string(),
  /** Admin account identity/photo, populated only in the platform-admin list. */
  adminName: z.string().optional(),
  adminAvatar: z.string().nullable().optional(),
  status: z.nativeEnum(OrgStatus),
  suspensionMode: z.nativeEnum(OrgSuspensionMode).nullable(),
  accessLocksAt: z.string().nullable(),
  /** Server-computed via `isOrgAccessLocked` — the frontend should never
   *  re-derive this from status/accessLocksAt itself. */
  accessLocked: z.boolean(),
  seatCount: z.number(),
  usedSeats: z.number(),
  /** Lifetime invites ever sent — never decreases, unlike usedSeats. See
   *  Organization.totalInvitesSent. */
  totalInvitesSent: z.number(),
  createdAt: z.string(),
  members: z.array(OrgMemberDto),
  /** Courses assigned to this org — public or private; assignment is
   *  distribution/curation, not a privacy signal, so this counts both. */
  assignedCourseCount: z.number(),
  courseUploadEnabled: z.boolean(),
  courseLimit: z.number(),
  courseMinutesLimit: z.number(),
  staffLimit: z.number(),
  storageGbLimit: z.number().nullable(),
  streamingGbMonthly: z.number().nullable(),
  uploadMinutesMonthly: z.number().nullable(),
  /** Current plan; its limits are the ones above. */
  planId: z.string(),
  planName: z.string(),
  /** True while the org is on the Free plan (shown as "Free trial"). */
  planIsFree: z.boolean(),
  planPeriodEnd: z.string().nullable(),
  /** Seats the org asked for when it applied; null when unknown. */
  requestedSeats: z.number().nullable(),
  /** Set while the owner's custom plan request is open. */
  customPlanRequestedAt: z.string().nullable(),
  customPlanRequestNote: z.string().nullable(),
  /** What the owner picked, if they built the request from options. */
  customPlanRequestDetails: z.custom<import("./billing.js").CustomPlanRequestDetailsDto>().nullable(),
  /** Org-authored course usage — populated by the admin list and GET /organizations/:id. */
  courseUsage: z
    .object({ courses: z.number(), publishedCourses: z.number(), minutes: z.number() })
    .optional(),
});
export type OrganizationDto = z.infer<typeof OrganizationDto>;

/** What any member (including ordinary learners) may see of their own org:
 *  GET /me/organizations and claiming an invite. No other members, emails or
 *  plan details. */
export const MyOrganizationDto = OrganizationDto.pick({
  id: true,
  slug: true,
  name: true,
  accessLocked: true,
  assignedCourseCount: true,
});
export type MyOrganizationDto = z.infer<typeof MyOrganizationDto>;

/** Returned only by POST /organizations. The admin signs in with an emailed
 *  one-time code, so there are no credentials to hand over — only whether the
 *  "your organization is ready" email was queued. */
export const CreateOrganizationResultDto = OrganizationDto.extend({
  welcomeEmailSent: z.boolean(),
});
export type CreateOrganizationResultDto = z.infer<typeof CreateOrganizationResultDto>;

/** What each country calls its business registration number. */
/** Countries not listed fall back to a generic label. */
const BUSINESS_NUMBER_LABELS: Record<string, string> = {
  AU: "ABN (Australian Business Number)",
  NZ: "NZBN (New Zealand Business Number)",
  GB: "Companies House company number",
  IE: "CRO number",
  US: "EIN (Employer Identification Number)",
  CA: "Business Number (BN)",
  IN: "GSTIN or CIN",
  BD: "BIN (Business Identification Number)",
  PK: "NTN (National Tax Number)",
  LK: "Business registration number (PV/PB)",
  SG: "UEN (Unique Entity Number)",
  MY: "SSM registration number",
  PH: "SEC registration number",
  ID: "NIB (Business Identification Number)",
  HK: "Business Registration (BR) number",
  CN: "Unified Social Credit Code",
  JP: "Corporate Number",
  AE: "Trade licence number",
  SA: "Commercial Registration (CR) number",
  QA: "Commercial Registration (CR) number",
  OM: "Commercial Registration (CR) number",
  KW: "Commercial licence number",
  BH: "Commercial Registration (CR) number",
  ZA: "CIPC registration number",
  NG: "CAC RC number",
  KE: "KRA PIN",
  DE: "Handelsregister number (HRB)",
  FR: "SIREN",
  NL: "KvK number",
  BR: "CNPJ",
  MX: "RFC",
};
export const businessNumberLabel = (country: string) =>
  BUSINESS_NUMBER_LABELS[country] ?? "Business registration number";

/** Australian Business Number: 11 digits passing the ATO weighted checksum. */
export function isValidAbn(value: string): boolean {
  const digits = value.replace(/\s/g, "");
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = [...digits].reduce((acc, d, i) => acc + (Number(d) - (i === 0 ? 1 : 0)) * weights[i], 0);
  return sum % 89 === 0;
}

/** Self-serve organization signup (no account until an admin approves). */
export const OrganizationSignupSchema = z.object({
  orgName: z.string().trim().min(2, "Organization name is required").max(120),
  name: z.string().trim().min(1, "Your name is required").max(120),
  email: emailSchema,
  code: otpCodeSchema,
  country: countryCodeSchema,
  seatCount: z.number({ invalid_type_error: "Enter how many learners" }).int().min(1).max(10000),
  /** Optional; an Australian one must be a valid ABN (below). */
  businessNumber: z.string().trim().max(50),
  /** Applicant-defined extra details, e.g. "Industry" → "Mining". */
  customFields: z.array(partnerCustomFieldSchema).max(PARTNER_MAX_CUSTOM_FIELDS).default([]),
}).superRefine((v, ctx) => {
  if (v.country === "AU" && v.businessNumber && !isValidAbn(v.businessNumber)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["businessNumber"], message: "Enter a valid 11-digit ABN" });
  }
});
export type OrganizationSignupInput = z.infer<typeof OrganizationSignupSchema>;

export const RejectOrganizationApplicationSchema = z.object({
  note: z.string().trim().min(1, "Give a reason").max(1000),
});
export type RejectOrganizationApplicationInput = z.infer<typeof RejectOrganizationApplicationSchema>;

/** What the applicant sees on their private status page (signed link from
 *  the "received" and "rejected" emails). `note` is only the rejection reason. */
export interface OrganizationApplicationStatusDto {
  orgName: string;
  name: string;
  email: string;
  country: string;
  seatCount: number;
  businessNumber: string;
  customFields: PartnerCustomField[];
  appliedAt: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewedAt: string | null;
  note: string | null;
}

/** Which organization's portal a request comes from. Someone can be on the
 *  team of several, so authoring requests name it (the portal's slug). */
export const OrgScopeQuerySchema = z.object({ org: z.string().trim().min(1).max(120).optional() });
export type OrgScopeQuery = z.infer<typeof OrgScopeQuerySchema>;

export interface OrganizationApplicationDto {
  id: string;
  orgName: string;
  name: string;
  email: string;
  country: string;
  seatCount: number;
  businessNumber: string;
  customFields: PartnerCustomField[];
  appliedAt: string;
}
