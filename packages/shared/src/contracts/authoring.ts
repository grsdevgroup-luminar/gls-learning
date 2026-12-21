import { z } from "zod";
import { passwordSchema } from "./auth.js";
import { coursePageContentSchema, learningCategorySchema } from "./catalog.js";
import { searchQuerySchema } from "./common.js";
import { isValidPhone } from "../phone.js";
import { CourseVisibility } from "../enums.js";

export const MAX_COURSE_DESCRIPTION_LENGTH = 2000;
export const COURSE_BULLET_LIMITS = { items: 50, characters: 500 } as const;
/** Sized to keep the certificate's "certified by…" sentence within two lines. */
export const CERTIFICATION_LIMITS = { certifiedBy: 60, certifiedFor: 100 } as const;
import { countryCodeSchema } from "./auth.js";

const levelEnum = z.enum([
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
  "ALL_LEVELS",
]);
const lessonTypeEnum = z.enum(["VIDEO", "QUIZ", "ARTICLE"]);

/**
 * Standard names use a long dash between the code and the title
 * ("ISO 9001:2015 — Quality Management"), which keyboards can't type easily.
 * An en dash, a long dash or "--" anywhere, or a hyphen with a space on
 * either side, becomes " — ". A hyphen inside a word or code ("EN-1090")
 * stays as it is, and extra spaces are collapsed.
 */
export function formatStandardName(value: string): string {
  return value
    .replace(/\s*(?:--|–|—)\s*|\s+-\s*|\s*-\s+/g, " — ")
    .replace(/\s+/g, " ")
    .trim();
}

export const ISO_STANDARD_OPTIONS = [
  "ISO 9001:2015 — Quality Management",
  "ISO 14001:2015 — Environmental Management",
  "ISO 45001:2018 — Occupational Health and Safety",
  "ISO 27001:2022 — Information Security",
  "ISO 22000:2018 — Food Safety Management",
  "ISO 13485:2016 — Medical Devices Quality Management",
  "ISO 50001:2018 — Energy Management",
] as const;

export const createCourseSchema = z.object({
  title: z.string().trim().min(1, "Title is required.").max(160),
  slug: z
    .string()
    .min(1)
    .max(160)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase words separated by -")
    .optional(),
  subtitle: z.string().trim().min(1, "Subtitle is required.").max(240, "Subtitle cannot exceed 240 characters"),
  description: z
    .string()
    .max(
      MAX_COURSE_DESCRIPTION_LENGTH,
      `Description cannot exceed ${MAX_COURSE_DESCRIPTION_LENGTH} characters`,
    )
    .trim().min(1, "Description is required."),
  category: learningCategorySchema,
  isoStandard: z.string().trim().min(1, "ISO Standard is required.").max(200, "ISO Standard cannot exceed 200 characters").transform(formatStandardName),
  /** Certificate line: "certified by {certifiedBy} for Training of {certifiedFor}". */
  certifiedBy: z.string().trim().min(1, "Certified by is required.").max(CERTIFICATION_LIMITS.certifiedBy, `Certified by cannot exceed ${CERTIFICATION_LIMITS.certifiedBy} characters`),
  certifiedFor: z.string().trim().min(1, "Certified for training of is required.").max(CERTIFICATION_LIMITS.certifiedFor, `Certified for training of cannot exceed ${CERTIFICATION_LIMITS.certifiedFor} characters`),
  level: levelEnum.default("ALL_LEVELS"),
  thumbnail: z.string().trim().min(1, "Course thumbnail is required."),
  language: z.string().default("English"),
  basePriceCents: z
    .number()
    .int()
    .positive("Course price must be greater than zero."),
  originalPriceCents: z.number().int().min(0).nullable().optional(),
  whatYouLearn: z.array(z.string().trim().min(1).max(COURSE_BULLET_LIMITS.characters)).max(COURSE_BULLET_LIMITS.items).default([]),
  requirements: z.array(z.string().trim().min(1).max(COURSE_BULLET_LIMITS.characters)).max(COURSE_BULLET_LIMITS.items).default([]),
  pageContent: coursePageContentSchema.optional(),
  /** Platform-admin only — AuthoringService rejects this from anyone else.
   *  Independent of org assignment: PRIVATE hides a course from the public
   *  catalog entirely; which org(s) can then access it is a separate,
   *  later step (OrganizationsService.assignCourse). Only settable once a
   *  course is PUBLISHED. */
  visibility: z.nativeEnum(CourseVisibility).optional(),
});
export type CreateCourseInput = z.infer<typeof createCourseSchema>;

export const updateCourseSchema = createCourseSchema.partial();
export type UpdateCourseInput = z.infer<typeof updateCourseSchema>;

export const courseStatusSchema = z.object({
  status: z.enum(["DRAFT", "REVIEW", "PUBLISHED"]),
});
export type CourseStatusInput = z.infer<typeof courseStatusSchema>;

export const deleteCourseSchema = z.object({
  reason: z.string().trim().min(1, "A reason is required.").max(500),
});
export type DeleteCourseInput = z.infer<typeof deleteCourseSchema>;

/** An instructor can only ever request deletion of a course they own — the
 *  course is deleted for real only once an admin approves the request. Same
 *  shape as deleteCourseSchema (a required reason), kept as its own type so
 *  the two call sites can diverge later without a breaking rename. */
export const requestCourseDeletionSchema = deleteCourseSchema;
export type RequestCourseDeletionInput = DeleteCourseInput;

export const courseDeletionRequestQuerySchema = searchQuerySchema.extend({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
});
export type CourseDeletionRequestQuery = z.infer<
  typeof courseDeletionRequestQuerySchema
>;

export interface CourseDeletionRequestDto {
  id: string;
  courseId: string | null;
  courseTitle: string;
  instructorId: string;
  instructorName: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
  /** Students currently enrolled in the course this request targets — 0 once
   *  the course itself is gone (courseId null). Surfaced so an admin sees the
   *  blast radius before approving, not just after a failed delete attempt. */
  enrollmentCount: number;
}

export const courseRevisionRequestQuerySchema = searchQuerySchema.extend({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
});
export type CourseRevisionRequestQuery = z.infer<typeof courseRevisionRequestQuerySchema>;

export interface CourseRevisionRequestDto {
  id: string;
  courseId: string;
  revisionCourseId: string;
  courseTitle: string;
  instructorId: string;
  instructorName: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  requestedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  reviewNote: string | null;
}
export const sectionSchema = z.object({
  title: z.string().min(1).max(160),
  order: z.number().int().min(0).optional(),
});
export type SectionInput = z.infer<typeof sectionSchema>;

/** Attachments can be either a link the author owns (URL only) or a file
 *  uploaded through the platform (URL + `storageKey`). The storage key is the
 *  internal handle used to delete the object on file removal or lesson delete;
 *  legacy link-only resources omit it. */
export const lessonResourceSchema = z.object({
  name: z.string().min(1).max(200),
  url: z.string().url().max(2000),
  sizeLabel: z.string().max(20).optional(),
  storageKey: z.string().min(1).max(512).optional(),
});
export type LessonResourceInput = z.infer<typeof lessonResourceSchema>;

/** Reads the `Lesson.resources` JSON column defensively: it is untyped at the
 *  database level, so anything that doesn't parse is dropped rather than served. */
export function parseLessonResources(value: unknown): LessonResourceInput[] {
  const parsed = z.array(lessonResourceSchema).safeParse(value);
  if (parsed.success) return parsed.data;
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const one = lessonResourceSchema.safeParse(item);
    return one.success ? [one.data] : [];
  });
}

export const lessonSchema = z.object({
  title: z.string().min(1).max(200),
  type: lessonTypeEnum.default("VIDEO"),
  durationSec: z.number().int().min(0).default(0),
  preview: z.boolean().default(false),
  order: z.number().int().min(0).optional(),
  articleContent: z.string().nullable().optional(),
  cfVideoUid: z.string().nullable().optional(),
  resources: z.array(lessonResourceSchema).max(20).optional(),
});
export type LessonInput = z.infer<typeof lessonSchema>;

export const reorderSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
});
export type ReorderInput = z.infer<typeof reorderSchema>;

// ── Quiz authoring ───────────────────────────────────────────────────────────

export const quizOptionInputSchema = z.object({
  text: z.string().min(1).max(500),
  isCorrect: z.boolean(),
  order: z.number().int().min(0).optional(),
});
export type QuizOptionInput = z.infer<typeof quizOptionInputSchema>;

export const createQuizSchema = z.object({
  // 0 = no pass mark (students continue after submitting); set a pass mark
  // only on quizzes that must be passed, such as a final exam.
  passScore: z.number().int().min(0).max(100).default(0),
});
export type CreateQuizInput = z.infer<typeof createQuizSchema>;

export const updateQuizSchema = z.object({
  passScore: z.number().int().min(0).max(100),
});
export type UpdateQuizInput = z.infer<typeof updateQuizSchema>;

export const createQuizQuestionSchema = z.object({
  questionType: z.enum(["MCQ", "WRITTEN"]).default("MCQ"),
  marks: z.number().int().min(1).max(10000).default(1),
  wordLimitMin: z.number().int().min(0).max(20000).optional(),
  wordLimitMax: z.number().int().min(1).max(20000).optional(),
  modelAnswer: z.string().max(10000).optional(),
  gradingRubric: z.string().max(10000).optional(),
  scenario: z.string().max(4000).optional(),
  groupLabel: z.string().trim().min(1).max(80).optional(),
  groupTitle: z.string().trim().max(200).optional(),
  groupScenario: z.string().max(4000).optional(),
  groupMarks: z.number().int().min(0).max(10000).optional(),
  groupOrder: z.number().int().min(0).optional(),
  prompt: z.string().min(1).max(1000),
  explanation: z.string().max(2000).optional(),
  order: z.number().int().min(0).optional(),
  options: z.array(quizOptionInputSchema).max(8),
}).superRefine((value, ctx) => {
  if (value.questionType === "MCQ" && value.options.length < 2) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["options"], message: "MCQ questions require at least two options" });
  }
});
export type CreateQuizQuestionInput = z.infer<typeof createQuizQuestionSchema>;

export const updateQuizQuestionSchema = z.object({
  questionType: z.enum(["MCQ", "WRITTEN"]).optional(),
  marks: z.number().int().min(1).max(10000).optional(),
  wordLimitMin: z.number().int().min(0).max(20000).nullable().optional(),
  wordLimitMax: z.number().int().min(1).max(20000).nullable().optional(),
  modelAnswer: z.string().max(10000).nullable().optional(),
  gradingRubric: z.string().max(10000).nullable().optional(),
  scenario: z.string().max(4000).nullable().optional(),
  groupLabel: z.string().trim().min(1).max(80).nullable().optional(),
  groupTitle: z.string().trim().max(200).nullable().optional(),
  groupScenario: z.string().max(4000).nullable().optional(),
  groupMarks: z.number().int().min(0).max(10000).nullable().optional(),
  groupOrder: z.number().int().min(0).optional(),
  prompt: z.string().min(1).max(1000).optional(),
  explanation: z.string().max(2000).nullable().optional(),
  order: z.number().int().min(0).optional(),
  options: z.array(quizOptionInputSchema).max(8).optional(),
});
export type UpdateQuizQuestionInput = z.infer<typeof updateQuizQuestionSchema>;

// ── User profile ─────────────────────────────────────────────────────────────

export const updateProfileSchema = z.object({
  name: z.string().min(1, "Name is required. Please enter your name.").max(120).optional(),
  avatar: z.string().url().nullable().optional(),
  country: z.union([countryCodeSchema, z.null()]).optional(),
  /** E.164, validated against the real numbering plan for its calling code
   *  (length + pattern) rather than a generic digit-count regex — the SMS
   *  reminder channel has nowhere to send without a genuinely dialable number. */
  phone: z
    .string()
    .refine(isValidPhone, "Please enter a valid phone number for the selected country")
    .nullable()
    .optional(),
});
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
