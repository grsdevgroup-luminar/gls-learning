import { describe, expect, it } from "vitest";
import { matchRevisionQuestions } from "../authoring.service";

const live = [
  { id: "q1", prompt: "What is ISO?", questionType: "MCQ" },
  { id: "q2", prompt: "Describe stage 1 outputs", questionType: "WRITTEN" },
  { id: "q3", prompt: "Pick the clause", questionType: "MCQ" },
];

describe("matchRevisionQuestions", () => {
  it("keeps unchanged questions even when they are reordered", () => {
    const revision = [live[2], live[0], live[1]].map(({ prompt, questionType }) => ({ prompt, questionType }));
    expect(matchRevisionQuestions(live, revision)).toEqual(["q3", "q1", "q2"]);
  });

  it("keeps an edited question at the same position and type", () => {
    const revision = [
      { prompt: "What is ISO?", questionType: "MCQ" },
      { prompt: "Describe the stage 1 audit outputs", questionType: "WRITTEN" },
      { prompt: "Pick the clause", questionType: "MCQ" },
    ];
    expect(matchRevisionQuestions(live, revision)).toEqual(["q1", "q2", "q3"]);
  });

  it("creates new questions and leaves removed ones unmatched", () => {
    const revision = [
      { prompt: "What is ISO?", questionType: "MCQ" },
      { prompt: "A brand new written task", questionType: "MCQ" },
    ];
    // q2 is WRITTEN, so position 1 can't reuse it; q2 and q3 get deleted.
    expect(matchRevisionQuestions(live, revision)).toEqual(["q1", null]);
  });
});
