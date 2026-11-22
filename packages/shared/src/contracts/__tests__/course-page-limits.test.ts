import { describe, expect, it } from "vitest";
import { COURSE_PAGE_LIMITS, coursePageContentSchema } from "../catalog.js";
import { COURSE_BULLET_LIMITS, updateCourseSchema } from "../authoring.js";

describe("course page text limits", () => {
  it("accepts a list line at the limit and rejects the next character", () => {
    expect(coursePageContentSchema.safeParse({ audience: ["a".repeat(COURSE_PAGE_LIMITS.listItemCharacters)] }).success).toBe(true);
    expect(coursePageContentSchema.safeParse({ audience: ["a".repeat(COURSE_PAGE_LIMITS.listItemCharacters + 1)] }).success).toBe(false);
  });

  it("checks assessment and FAQ fields independently", () => {
    expect(coursePageContentSchema.safeParse({ assessment: "a".repeat(COURSE_PAGE_LIMITS.assessmentCharacters + 1) }).success).toBe(false);
    expect(coursePageContentSchema.safeParse({ faqs: [{ question: "Question", answer: "a".repeat(COURSE_PAGE_LIMITS.faqAnswerCharacters + 1) }] }).success).toBe(false);
  });

  it("applies the displayed limit to learning points in course updates", () => {
    expect(updateCourseSchema.safeParse({ whatYouLearn: ["a".repeat(COURSE_BULLET_LIMITS.characters)] }).success).toBe(true);
    expect(updateCourseSchema.safeParse({ whatYouLearn: ["a".repeat(COURSE_BULLET_LIMITS.characters + 1)] }).success).toBe(false);
  });
});
