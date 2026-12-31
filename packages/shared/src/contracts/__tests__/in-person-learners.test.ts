import { describe, expect, it } from "vitest";
import { parseInPersonLearners } from "../enrollment.js";

describe("parseInPersonLearners", () => {
  it("reads a name with an email, a name alone, and emails alone", () => {
    expect(parseInPersonLearners("Ada Smith, Ada@Mail.com\n\nCal Brown\nBen Jones <ben@mail.com>\na@x.com, b@x.com; c@x.com")).toEqual({
      learners: [
        { name: "Ada Smith", email: "ada@mail.com" },
        { name: "Cal Brown", email: null },
        { name: "Ben Jones", email: "ben@mail.com" },
        { name: "", email: "a@x.com" },
        { name: "", email: "b@x.com" },
        { name: "", email: "c@x.com" },
      ],
      errors: [],
    });
  });

  it("reads two pasted spreadsheet columns", () => {
    expect(parseInPersonLearners("Ada Smith\tada@mail.com\r\nCal Brown\t\r\n").learners).toEqual([
      { name: "Ada Smith", email: "ada@mail.com" },
      { name: "Cal Brown", email: null },
    ]);
  });

  it("reports a mistyped email instead of printing it as a name", () => {
    const { learners, errors } = parseInPersonLearners("Ben Jones, ben@mail\nAda a@x.com Cal c@x.com");
    expect(learners).toEqual([]);
    expect(errors).toHaveLength(2);
  });
});
