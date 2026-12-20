import { z } from "zod";
import { learningCategorySchema } from "./catalog.js";

/** Learning interests are optional: learners may skip them, pick one, several
 *  or every category. Saving an empty list clears them. */
export const MAX_INTEREST_KEYWORDS = 12;

const keywordSchema = z.string().trim().min(1).max(48);

export const updateLearningPreferencesSchema = z.object({
  categories: z
    .array(learningCategorySchema)
    .refine((categories) => new Set(categories).size === categories.length, {
      message: "Each learning area can only be chosen once",
    }),
  keywords: z
    .array(keywordSchema)
    .max(MAX_INTEREST_KEYWORDS, `Add up to ${MAX_INTEREST_KEYWORDS} keywords`)
    .refine(
      (keywords) =>
        new Set(keywords.map((keyword) => keyword.toLocaleLowerCase())).size ===
        keywords.length,
      { message: "Each keyword can only be added once" },
    )
    .default([]),
});
export type UpdateLearningPreferencesInput = z.infer<
  typeof updateLearningPreferencesSchema
>;

export interface LearningPreferencesDto {
  categories: string[];
  keywords: string[];
  completed: boolean;
}
