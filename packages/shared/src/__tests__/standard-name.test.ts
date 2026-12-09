import { describe, expect, it } from "vitest";
import { createCourseSchema, formatStandardName } from "../contracts/authoring";

describe("formatStandardName", () => {
  it.each([
    ["ISO 27001:2022 - Information Security", "ISO 27001:2022 — Information Security"],
    ["ISO 9001:2015 -- Quality", "ISO 9001:2015 — Quality"],
    ["ISO 9001:2015- Quality", "ISO 9001:2015 — Quality"],
    ["ISO 9001:2015 -Quality", "ISO 9001:2015 — Quality"],
    ["ISO 9001:2015 – Quality", "ISO 9001:2015 — Quality"],
    ["ISO 9001:2015 — Quality", "ISO 9001:2015 — Quality"],
    ["ISO/IEC 27001:2022  -  ISMS", "ISO/IEC 27001:2022 — ISMS"],
  ])("turns the dash in %j into a long dash", (input, expected) => {
    expect(formatStandardName(input)).toBe(expected);
  });

  it("leaves hyphens inside codes and words alone", () => {
    expect(formatStandardName("EN-1090 Steel Structures")).toBe("EN-1090 Steel Structures");
    expect(formatStandardName("Food-safety basics")).toBe("Food-safety basics");
  });

  it("collapses extra spaces", () => {
    expect(formatStandardName("  ISO   45001:2018  ")).toBe("ISO 45001:2018");
  });

  it("is applied by the course schema", () => {
    const shape = createCourseSchema.shape.isoStandard;
    expect(shape.parse("ISO 50001:2018 - Energy")).toBe("ISO 50001:2018 — Energy");
  });
});
