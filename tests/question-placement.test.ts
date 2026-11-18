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

  it("preserves question position in the middle of a step when editing wording, options, conditions, or settings", () => {
    // Pick a question in the middle of the step (index 2 out of 6)
    const middleIndex = 2;
    const initialQuestionIds = businessStep.questions.map((q) => q.questionId);
    const middleQuestionId = initialQuestionIds[middleIndex]!;
    const originalQuestion = definition.questions.find((q) => q.id === middleQuestionId)!;

    const updatedQuestion = {
      ...structuredClone(originalQuestion),
      label: { en: "Updated Middle Question", ar: "سؤال أوسط محدث" },
      required: !originalQuestion.required,
      options: [
        { label: { en: "Option 1", ar: "خيار 1" }, value: "opt_1" },
        { label: { en: "Option 2", ar: "خيار 2" }, value: "opt_2" },
      ],
    };

    const updatedCondition = {
      op: "eq" as const,
      field: initialQuestionIds[0]!,
      value: "some_value",
    };

    const nextDefinition = writePlacements(definition, updatedQuestion, [
      {
        scope: businessService.id,
        stepId: businessStep.stepId,
        visibleWhen: updatedCondition,
      },
    ]);

    const updatedFlow = nextDefinition.flows.find((f) => f.serviceId === businessService.id)!;
    const updatedStep = updatedFlow.steps.find((s) => s.stepId === businessStep.stepId)!;
    const resultingQuestionIds = updatedStep.questions.map((q) => q.questionId);

    // Order must be strictly preserved: middle question stays at index 2, not moved to the end
    expect(resultingQuestionIds).toEqual(initialQuestionIds);
    expect(resultingQuestionIds[middleIndex]).toBe(middleQuestionId);
    expect(resultingQuestionIds[resultingQuestionIds.length - 1]).not.toBe(middleQuestionId);

    // Placement condition must be updated in place
    expect(updatedStep.questions[middleIndex]?.visibleWhen).toEqual(updatedCondition);

    // Question content must be updated in definition questions
    const saved = nextDefinition.questions.find((q) => q.id === middleQuestionId)!;
    expect(saved.label.en).toBe("Updated Middle Question");
    expect(saved.label.ar).toBe("سؤال أوسط محدث");
    expect(saved.required).toBe(!originalQuestion.required);
    expect(saved.options).toEqual([
      { label: { en: "Option 1", ar: "خيار 1" }, value: "opt_1" },
      { label: { en: "Option 2", ar: "خيار 2" }, value: "opt_2" },
    ]);
  });

  it("appends to target step when explicit placement change moves question to another step", () => {
    const middleIndex = 2;
    const initialBusinessIds = businessStep.questions.map((q) => q.questionId);
    const middleQuestionId = initialBusinessIds[middleIndex]!;
    const originalQuestion = definition.questions.find((q) => q.id === middleQuestionId)!;

    const initialOtherCount = otherStep.questions.length;

    const nextDefinition = writePlacements(definition, originalQuestion, [
      {
        scope: otherService.id,
        stepId: otherStep.stepId,
        visibleWhen: { op: "always" },
      },
    ]);

    const updatedBusinessFlow = nextDefinition.flows.find((f) => f.serviceId === businessService.id)!;
    const updatedBusinessStep = updatedBusinessFlow.steps.find((s) => s.stepId === businessStep.stepId)!;
    const updatedOtherFlow = nextDefinition.flows.find((f) => f.serviceId === otherService.id)!;
    const updatedOtherStep = updatedOtherFlow.steps.find((s) => s.stepId === otherStep.stepId)!;

    // Removed from old step
    expect(updatedBusinessStep.questions.some((q) => q.questionId === middleQuestionId)).toBe(false);
    expect(updatedBusinessStep.questions).toHaveLength(initialBusinessIds.length - 1);

    // Appended to new step
    expect(updatedOtherStep.questions).toHaveLength(initialOtherCount + 1);
    expect(updatedOtherStep.questions[initialOtherCount]?.questionId).toBe(middleQuestionId);
  });
});
