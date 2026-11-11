import { describe, expect, it } from "vitest";
import { groupBriefAnswers, selectedServiceName } from "../src/features/staff/brief";
import type { Definition } from "../src/features/questionnaire/types";

const definition: Definition = {
  id: "brief",
  steps: [
    { id: "open", title: { en: "Start", ar: "البداية" }, flow: "first" },
    { id: "business", title: { en: "Business", ar: "الأعمال" }, flow: "business" },
    { id: "close", title: { en: "Close", ar: "الختام" }, flow: "last" },
  ],
  questions: [
    {
      id: "service",
      stepId: "open",
      type: "single_choice",
      required: true,
      visibleWhen: { op: "always" },
      label: { en: "Service", ar: "الخدمة" },
      options: [{ value: "business", label: { en: "Business website", ar: "موقع أعمال" } }],
    },
    {
      id: "name",
      stepId: "business",
      type: "short_text",
      required: false,
      visibleWhen: { op: "always" },
      label: { en: "Project name", ar: "اسم المشروع" },
    },
    {
      id: "hidden",
      stepId: "business",
      type: "short_text",
      required: false,
      visibleWhen: { op: "eq", field: "name", value: "nope" },
      label: { en: "Hidden question", ar: "سؤال مخفي" },
    },
  ],
};

describe("brief answers", () => {
  it("groups the submitted version, marks blanks, and drops hidden questions", () => {
    const answers = { service: "business" };
    expect(selectedServiceName(definition, answers, "en")).toBe("Business website");
    const groups = groupBriefAnswers(definition, answers, "en", "Not answered");
    expect(groups.map((group) => group.title)).toEqual(["Start", "Business"]);
    expect(groups.flatMap((group) => group.answers).map((answer) => answer.questionId)).toEqual(["service", "name"]);
    expect(groups[1]?.answers[0]).toMatchObject({
      questionId: "name",
      value: "Not answered",
      unanswered: true,
    });
    expect(JSON.stringify(groups)).not.toContain("Hidden question");
  });
});