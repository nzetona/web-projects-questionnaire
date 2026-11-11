import { describe, expect, it } from "vitest";
import { questionnaireProgressPercent } from "../src/features/questionnaire/progress";

describe("questionnaireProgressPercent", () => {
  it("stays below 100% until submission", () => {
    expect(
      questionnaireProgressPercent({
        submitted: false,
        reviewing: false,
        stepIndex: 0,
        stepCount: 4,
      }),
    ).toBe(0);
    expect(
      questionnaireProgressPercent({
        submitted: false,
        reviewing: false,
        stepIndex: 3,
        stepCount: 4,
      }),
    ).toBe(60);
    expect(
      questionnaireProgressPercent({
        submitted: false,
        reviewing: true,
        stepIndex: 3,
        stepCount: 4,
      }),
    ).toBe(80);
  });

  it("reaches 100% only after submission", () => {
    expect(
      questionnaireProgressPercent({
        submitted: true,
        reviewing: false,
        stepIndex: 0,
        stepCount: 4,
      }),
    ).toBe(100);
  });
});
