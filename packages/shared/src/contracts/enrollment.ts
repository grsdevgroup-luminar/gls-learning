import { z } from "zod";
import type { EnrollmentStatus } from "../enums.js";
import type { CourseSummaryDto } from "./catalog.js";

/** An organization's branding as printed on a certificate it issued. Absent
 *  / null on GRS-issued certificates. */
export interface CertificateIssuerDto {
  name: string;
  logo: string;
  /** left | center | right, separate from the text alignment. */
  logoAlignment: string;
  /** Signature, name and designation: left | center | right. */
  signatureAlignment: string;
  /** "Issued by" footer: left | center | right. */
  footerAlignment: string;
  signature: string;
  signatoryName: string;
  signatoryTitle: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  /** Style presets — see CERTIFICATE_FONT_PRESETS etc. in organizations.ts. */
  fontPreset: string;
  alignment: string;
  accentColor: string;
  /** Smaller details (intro, details, certified-by line, signatory, footer). */
  textColor: string;
  paperColor: string;
  border: string;
  watermark: string;
  watermarkImage: string;
}

export interface CertificateDto {
  serial: string;
  uniqueId: string;
  learnerName: string;
  courseNumber: string;
  isoStandard?: string;
  certifiedBy?: string;
  certifiedFor?: string;
  issuer?: CertificateIssuerDto | null;
  pdfUrl: string | null;
  issuedAt: string;
  courseStartDate?: string;
  courseEndDate?: string;
}

export interface EnrollmentDto {
  id: string;
  courseId: string;
  course: CourseSummaryDto;
  status: EnrollmentStatus;
  completedLessonIds: string[];
  /** Individual completed lessons plus submitted written quizzes, used for lesson access and curriculum ticks. */
  progressionLessonIds: string[];
  /** Submitted written quizzes awaiting grading. Unlocks navigation, not completion. */
  pendingReviewLessonIds: string[];
  lessonCount: number;
  completedCount: number;
  progressPct: number;
  /** Sum of durationSec across lessons ever completed (any type). Kept after
   *  a lesson is unchecked — same permanence as a certificate. */
  timeLearnedSec: number;
  /** Actual video-playback seconds reported by the player. Accumulates on every
   *  watch, so replaying a segment counts again — not the same number as
   *  `timeLearnedSec` above. */
  watchTimeSec: number;
  enrolledAt: string;
  lastActivityAt: string;
  completedAt: string | null;
  certificate: CertificateDto | null;
  /** True if the org/delivery-partner grant that gave access to this course
   *  has since been revoked or suspended, with no other active path — the
   *  student stays enrolled (history/certificate preserved) but can no
   *  longer watch lessons. Only an admin restoring the membership clears
   *  this. */
  accessRevoked: boolean;
  /** With accessRevoked: the block is temporary, because the organization's
   *  plan doesn't cover this learner's seat or this course right now. It lifts
   *  by itself when the organization upgrades. */
  accessPaused: boolean;
}

export interface WeeklyActivityDayDto {
  /** ISO date (YYYY-MM-DD), local to the server. */
  date: string;
  minutes: number;
}

export type ActivityPeriod = "daily" | "weekly" | "monthly";

export interface ActivityDayDto {
  /** ISO date (YYYY-MM-DD), local to the server. */
  date: string;
  minutes: number;
}

export interface ToggleLessonResultDto {
  lessonId: string;
  completed: boolean;
  completedCount: number;
  lessonCount: number;
  progressPct: number;
  courseCompleted: boolean;
  certificate: CertificateDto | null;
}

/** Ready-made course types for legacy certificates. Admins can also enter
 *  their own; the value is stored and shown as text. */
export const LEGACY_COURSE_TYPE_PRESETS = [
  "Lead Auditor",
  "Internal Auditor",
  "1-Day Awareness Training",
] as const;

/** Trim a course type and give a ready-made one its standard spelling
 *  ("lead auditor" -> "Lead Auditor"). Custom types are kept as typed.
 *  Blank -> null. */
export function normalizeLegacyCourseType(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const preset = LEGACY_COURSE_TYPE_PRESETS.find((type) => type.toLowerCase() === trimmed.toLowerCase());
  return preset ?? trimmed;
}

/** Result of `GET /certificates/:serial` — the public verification lookup. */
export interface CertificateVerificationDto {
  valid: true;
  legacy?: true;
  serial: string;
  learnerName: string;
  courseTitle: string;
  courseSlug: string;
  /** Empty for legacy certificates printed without one (the row is then left off). */
  uniqueId: string;
  /** Empty when a legacy certificate has none. */
  courseNumber: string;
  /** Legacy certificates only, e.g. "Lead Auditor" or a custom type; null when it has none. */
  courseType?: string | null;
  courseStartDate: string;
  courseEndDate: string;
  /** Last valid day (legacy certificates that carry one); null when it never expires. */
  expiresAt?: string | null;
  /** True once `expiresAt` has passed. The certificate is still genuine. */
  expired?: boolean;
  verificationUrl: string;
  isoStandard: string;
  /** Empty for legacy certificates (the line is then left off). */
  certifiedBy: string;
  certifiedFor: string;
  /** Organization that issued it, for org-owned courses with custom certificates. */
  issuer: CertificateIssuerDto | null;
  issuedAt: string;
}

/** A learner's private note on one lesson (`/me/lessons/:lessonId/note`). */
export interface LessonNoteDto {
  lessonId: string;
  body: string;
  updatedAt: string;
}

export const saveLessonNoteSchema = z.object({
  /** Empty deletes the note. Capped so a note stays a note. */
  body: z.string().max(20_000),
});
export type SaveLessonNoteInput = z.infer<typeof saveLessonNoteSchema>;

/** A single player heartbeat's worth of actively-watched wall-clock time.
 *  Capped well above the client's flush interval so a slow network batching a
 *  couple of ticks together still gets through, but a forged huge value can't. */
export const recordWatchTimeSchema = z.object({
  watchedSec: z.number().int().positive().max(30),
});
export type RecordWatchTimeInput = z.infer<typeof recordWatchTimeSchema>;

export interface WatchTimeResultDto {
  watchTimeSec: number;
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** One in-person learner. No student account needed; whoever has none is
 *  identified by the typed name, with an optional email. */
export const inPersonLearnerSchema = z
  .object({
    name: z.string().trim().max(120).default(""),
    email: z.string().trim().toLowerCase().email().nullish(),
  })
  .refine((l) => l.name || l.email, { message: "Give a name or an email" });
/** "Does this email have a student account?", asked while the form is filled in. */
export const inPersonAccountQuerySchema = z.object({ email: z.string().trim().toLowerCase().email() });
export type InPersonAccountQuery = z.infer<typeof inPersonAccountQuerySchema>;
export interface InPersonAccountDto {
  hasAccount: boolean;
}

export type InPersonLearner = { name: string; email: string | null };

/** Reads a pasted list of "Name, email" lines (or two spreadsheet columns): the email is optional, "Name <email>" works too,
 *  and so does a line of nothing but emails. */
export function parseInPersonLearners(text: string): { learners: InPersonLearner[]; errors: string[] } {
  const learners: InPersonLearner[] = [];
  const errors: string[] = [];
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const emails = line.match(/[^\s,;<>()]*@[^\s,;<>()]*/g) ?? [];
    const name = emails
      .reduce((rest, email) => rest.replace(email, " "), line)
      .replace(/[<>()]/g, " ").replace(/\s+/g, " ").replace(/^[\s,;]+|[\s,;]+$/g, "");
    if (emails.some((email) => !z.string().email().safeParse(email).success)) errors.push(`"${line}" has an invalid email.`);
    else if (name.length > 120) errors.push(`"${line.slice(0, 40)}…" has a name over 120 characters.`);
    else if (!/[^\s,;]/.test(name)) learners.push(...emails.map((email) => ({ name: "", email: email.toLowerCase() })));
    else if (emails.length > 1) errors.push(`"${line}" has more than one email. Put each learner on their own line.`);
    else learners.push({ name, email: emails[0]?.toLowerCase() ?? null });
  }
  return { learners, errors };
}

/** In-person class (instructor or admin): issues certificates only, never online access. */
export const issueInPersonCertificatesSchema = z
  .object({
    courseId: z.string().min(1),
    learners: z.array(inPersonLearnerSchema).min(1).max(100),
    courseStartDate: isoDay,
    courseEndDate: isoDay,
    /** Per learner, AUD cents. Required for in-person sales statistics. */
    soldPriceCents: z.number().int().min(0).max(100_000_000),
  })
  .refine((d) => d.courseStartDate <= d.courseEndDate, {
    message: "End date must be on or after the start date",
    path: ["courseEndDate"],
  });
export type IssueInPersonCertificatesInput = z.infer<typeof issueInPersonCertificatesSchema>;

export interface IssueInPersonCertificatesResultDto {
  issued: (InPersonLearner & { serial: string })[];
  skipped: (InPersonLearner & { reason: string })[];
}

/** What issuing would do for each learner, in the order given. */
export type InPersonPreviewDto = (InPersonLearner & {
  /** account: linked to a student account. guest: certificate without one. */
  outcome: "account" | "guest" | "skip";
  /** Set when skipped. */
  reason?: string;
})[];
