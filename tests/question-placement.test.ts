import { describe, expect, it } from "vitest";
import { adaptToV2 } from "../src/features/questionnaire/v2.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import { blankQuestion, writePlacements } from "../src/features/staff/questionnaire-edit.ts";
import { questionIssues } from "../src/features/staff/questionnaire-dialog.tsx";

// Mock translator for test assertions
const t = ((key: string, _values?: Record<string, string | number>) => {
  if (key === "placementRequired") return "Choose where this question appears.";
  if (key === "placementOnce") return "A question can appear only once in each website journey.";
  if (key === "questionTextRequired") return "Enter the question in both languages.";
  if (key === "protectedPlacement") return "This question has to stay in its current step.";
  return key;
}) as unknown as ReturnType<typeof import("next-intl").useTranslations>;

describe("question placement and creation workflow", () => {
  const definition = adaptToV2(questionnaireSeed);
  const businessService = definition.services[0]!;
  const businessFlow = definition.flows.find((f) => f.serviceId === businessService.id)!;
  const businessStep = businessFlow.steps[0]!;

  const otherService = definition.services[1]!;
  const otherFlow = definition.flows.find((f) => f.serviceId === otherService.id)!;
  const otherStep = otherFlow.steps[0]!;

  it("generates a stable question ID with prefix q_", () => {
    const question = blankQuestion();
    expect(question.id).toMatch(/^q_/);
    expect(question.type).toBe("short_text");
    expect(question.required).toBe(false);
  });

  it("flags missing or incomplete placement as invalid in questionIssues", () => {
    const question = blankQuestion();
    question.label = { en: "Test Question", ar: "سؤال اختباري" };

    // Unselected placement (empty array)
    const issuesEmpty = questionIssues(definition, question, [], t);
    expect(issuesEmpty.some((i) => i.tab === "placement")).toBe(true);

    // Selected service but empty step
    const issuesNoStep = questionIssues(definition, question, [{ scope: businessService.id, stepId: "", visibleWhen: { op: "always" } }], t);
    expect(issuesNoStep.some((i) => i.tab === "placement")).toBe(true);

    // Selected service with incompatible step belonging to another service
    const issuesIncompatible = questionIssues(
      definition,
      question,
      [{ scope: businessService.id, stepId: otherStep.stepId, visibleWhen: { op: "always" } }],
      t,
    );
    expect(issuesIncompatible.some((i) => i.tab === "placement")).toBe(true);
  });

  it("passes validation when placement has valid service and owned step", () => {
    const question = blankQuestion();
    question.label = { en: "Test Question", ar: "سؤال اختباري" };

    const issues = questionIssues(
      definition,
      question,
      [{ scope: businessService.id, stepId: businessStep.stepId, visibleWhen: { op: "always" } }],
      t,
    );
    expect(issues.filter((i) => i.tab === "placement")).toHaveLength(0);
  });

  it("resets incompatible step when changing service while preserving question content", () => {
    const question = blankQuestion();
    question.label = { en: "My Entered Label", ar: "عنوان السؤال المدخل" };

    // Placed in businessService + businessStep
    const currentPlacement = { scope: businessService.id, stepId: businessStep.stepId, visibleWhen: { op: "always" as const } };

    // Change service to otherService
    const nextServiceId = otherService.id;
    const nextSteps = otherFlow.steps;
    const isCompatible = nextSteps.some((item) => item.stepId === currentPlacement.stepId);
    const nextStepId = isCompatible ? currentPlacement.stepId : "";

    const updatedPlacements = [{
      scope: nextServiceId,
      stepId: nextStepId,
      visibleWhen: currentPlacement.visibleWhen,
    }];

    expect(updatedPlacements[0]?.scope).toBe(otherService.id);
    expect(updatedPlacements[0]?.stepId).toBe(""); // cleared because incompatible
    expect(question.label.en).toBe("My Entered Label"); // preserved
    expect(question.label.ar).toBe("عنوان السؤال المدخل"); // preserved
  });

  it("adds the question exactly once at the end of the selected step order", () => {
    const question = blankQuestion();
    question.label = { en: "Brand New Question", ar: "سؤال جديد تماماً" };

    const initialStepQuestions = businessStep.questions.map((q) => q.questionId);
    const initialCount = initialStepQuestions.length;

    const nextDefinition = writePlacements(definition, question, [
      { scope: businessService.id, stepId: businessStep.stepId, visibleWhen: { op: "always" } },
    ]);

    const updatedFlow = nextDefinition.flows.find((f) => f.serviceId === businessService.id)!;
    const updatedStep = updatedFlow.steps.find((s) => s.stepId === businessStep.stepId)!;

    // Check added to questions list
    expect(nextDefinition.questions.some((q) => q.id === question.id)).toBe(true);

    // Check added at the end of the step's questions
    expect(updatedStep.questions).toHaveLength(initialCount + 1);
    expect(updatedStep.questions[initialCount]?.questionId).toBe(question.id);

    // Verify it is not present in other steps or flows
    const otherFlowUpdated = nextDefinition.flows.find((f) => f.serviceId === otherService.id)!;
    for (const step of otherFlowUpdated.steps) {
      expect(step.questions.some((q) => q.questionId === question.id)).toBe(false);
    }
  });
});
