import { describe, expect, it } from "vitest";
import {
  LEARNING_CATEGORIES,
  updateLearningPreferencesSchema,
} from "@grslearning/shared";

describe("updateLearningPreferencesSchema", () => {
  it("keeps the complete ten-category taxonomy available", () => {
    expect(LEARNING_CATEGORIES).toEqual([
      "Cloud",
      "Communication",
      "Data Science",
      "Design",
      "Development",
      "Finance",
      "Health & Wellness",
      "Language Learning",
      "Marketing",
      "Personal Development",
    ]);
  });

  it("accepts any number of distinct areas, including all of them, and defaults optional keywords", () => {
    const parsed = updateLearningPreferencesSchema.parse({
      categories: [
        "Development",
        "Design",
        "Data Science",
        "Cloud",
      ],
    });

    expect(parsed.categories).toHaveLength(4);
    expect(parsed.keywords).toEqual([]);
  });

  it("accepts a single area, every area, or none (clears saved interests)", () => {
    expect(updateLearningPreferencesSchema.safeParse({
      categories: ["Development"],
    }).success).toBe(true);
    expect(updateLearningPreferencesSchema.safeParse({
      categories: [...LEARNING_CATEGORIES],
    }).success).toBe(true);
    expect(updateLearningPreferencesSchema.safeParse({ categories: [] }).success).toBe(true);
  });

  it("rejects duplicate areas and case-insensitive duplicate keywords", () => {
    expect(
      updateLearningPreferencesSchema.safeParse({
        categories: ["Development", "Development", "Design"],
      }).success,
    ).toBe(false);
    expect(
      updateLearningPreferencesSchema.safeParse({
        categories: ["Development", "Design", "Data Science"],
        keywords: ["React", "react"],
      }).success,
    ).toBe(false);
  });
});
