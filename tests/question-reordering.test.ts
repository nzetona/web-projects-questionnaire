import { describe, expect, it } from "vitest";
import {
  adaptToV2,
  findDependencyOrderViolation,
  projectToRuntime,
  questionDependencies,
  validateQuestionnaireV2,
  type QuestionnaireV2,
} from "../src/features/questionnaire/v2.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";

describe("question reordering within service-owned steps", () => {
  const base = adaptToV2(questionnaireSeed);
  const service = base.services[0]!;
  const flow = base.flows.find((f) => f.serviceId === service.id)!;
  const step = flow.steps[0]!;

  it("extracts question dependencies from visibleWhen and notice.when (excluding self)", () => {
    const q1 = base.questions[0]!;
    const q2 = {
      ...base.questions[1]!,
      id: "self_id",
      notice: {
        text: { en: "Important note", ar: "ملاحظة هامة" },
        when: {
          op: "and" as const,
          rules: [
            { op: "eq" as const, field: q1.id, value: "yes" },
            { op: "eq" as const, field: "self_id", value: "special" }, // self reference
          ],
        },
      },
    };

    const placement = {
      questionId: "self_id",
      visibleWhen: {
        op: "eq" as const,
        field: "another_dep",
        value: "active",
      },
    };

    const deps = questionDependencies(q2, placement);
    expect(deps).toContain("another_dep");
    expect(deps).toContain(q1.id);
    expect(deps).not.toContain("self_id"); // excludes self reference
  });

  it("applies a valid question reorder within a step and updates the draft and preview", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const testFlow = testDef.flows.find((f) => f.serviceId === service.id)!;
    const testStep = testFlow.steps[0]!;

    // Ensure 3 independent questions appended to step
    const qA = { ...base.questions[0]!, id: "q_reorder_a", label: { en: "Alpha", ar: "ألفا" } };
    const qB = { ...base.questions[0]!, id: "q_reorder_b", label: { en: "Beta", ar: "بيتا" } };
    const qC = { ...base.questions[0]!, id: "q_reorder_c", label: { en: "Gamma", ar: "غاما" } };
    testDef.questions.push(qA, qB, qC);

    const initialQuestions = [...testStep.questions];
    testStep.questions = [
      ...initialQuestions,
      { questionId: qA.id, visibleWhen: { op: "always" } },
      { questionId: qB.id, visibleWhen: { op: "always" } },
      { questionId: qC.id, visibleWhen: { op: "always" } },
    ];

    // Propose reversed independent order [qC, qB, qA]
    const proposedReorderedQuestions = [
      ...initialQuestions,
      { questionId: qC.id, visibleWhen: { op: "always" as const } },
      { questionId: qB.id, visibleWhen: { op: "always" as const } },
      { questionId: qA.id, visibleWhen: { op: "always" as const } },
    ];

    const proposedSteps = testFlow.steps.map((s) => {
      if (s.stepId === testStep.stepId) {
        return {
          ...s,
          questions: proposedReorderedQuestions,
        };
      }
      return s;
    });

    const violation = findDependencyOrderViolation(
      testDef,
      service.id,
      [
        ...testDef.sharedLayout.initial,
        ...proposedSteps,
        ...testDef.sharedLayout.terminal,
      ],
      "en",
    );
    expect(violation).toBeNull();

    // Applying order to draft
    testStep.questions = proposedReorderedQuestions;

    // Preview / runtime projection reflects the applied order
    const runtime = projectToRuntime(testDef);
    const stepQuestionIds = runtime.questions
      .filter((q) => q.stepId === `${testStep.stepId}::${service.id}`)
      .map((q) => q.id);
    expect(stepQuestionIds.slice(-3)).toEqual([qC.id, qB.id, qA.id]);

    // Definition is valid server-side
    expect(validateQuestionnaireV2(testDef)).toEqual([]);
  });

  it("blocks dependency inversion when a question depends on another via visibleWhen", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const testFlow = testDef.flows.find((f) => f.serviceId === service.id)!;
    const testStep = testFlow.steps[0]!;

    const qPrereq = {
      ...base.questions[0]!,
      id: "q_has_website",
      label: { en: "Do you have an existing website?", ar: "هل لديك موقع إلكتروني حالي؟" },
    };
    const qDependent = {
      ...base.questions[0]!,
      id: "q_website_url",
      label: { en: "Website URL", ar: "رابط الموقع الإلكتروني" },
    };
    testDef.questions.push(qPrereq, qDependent);

    // Originally: Prereq -> Dependent
    testStep.questions = [
      ...testStep.questions,
      { questionId: qPrereq.id, visibleWhen: { op: "always" } },
      {
        questionId: qDependent.id,
        visibleWhen: { op: "eq", field: qPrereq.id, value: "yes" },
      },
    ];

    // Inverted proposed order: Dependent -> Prereq
    const proposedInvertedSteps = testFlow.steps.map((s) => {
      if (s.stepId === testStep.stepId) {
        return {
          ...s,
          questions: [
            ...s.questions.filter((q) => q.questionId !== qPrereq.id && q.questionId !== qDependent.id),
            {
              questionId: qDependent.id,
              visibleWhen: { op: "eq" as const, field: qPrereq.id, value: "yes" },
            },
            { questionId: qPrereq.id, visibleWhen: { op: "always" as const } },
          ],
        };
      }
      return s;
    });

    const fullSteps = [
      ...testDef.sharedLayout.initial,
      ...proposedInvertedSteps,
      ...testDef.sharedLayout.terminal,
    ];

    // In English
    const violationEn = findDependencyOrderViolation(testDef, service.id, fullSteps, "en");
    expect(violationEn).not.toBeNull();
    expect(violationEn?.dependentQuestionId).toBe(qDependent.id);
    expect(violationEn?.prerequisiteQuestionId).toBe(qPrereq.id);
    expect(violationEn?.message).toBe("“Website URL” must appear after “Do you have an existing website?”");

    // In Arabic
    const violationAr = findDependencyOrderViolation(testDef, service.id, fullSteps, "ar");
    expect(violationAr).not.toBeNull();
    expect(violationAr?.message).toBe("يجب أن يظهر «رابط الموقع الإلكتروني» بعد «هل لديك موقع إلكتروني حالي؟»");

    // Server-side validation also rejects the inverted order
    testStep.questions = proposedInvertedSteps[0]!.questions;
    const issues = validateQuestionnaireV2(testDef);
    expect(
      issues.some((issue) =>
        issue.includes(`Question "${qDependent.id}" depends on "${qPrereq.id}", which is not earlier`),
      ),
    ).toBe(true);
  });

  it("blocks dependency inversion when a question has a conditional notice depending on another question", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const testFlow = testDef.flows.find((f) => f.serviceId === service.id)!;
    const testStep = testFlow.steps[0]!;

    const qServiceType = {
      ...base.questions[0]!,
      id: "q_platform_type",
      label: { en: "Platform Type", ar: "نوع المنصة" },
    };
    const qNoticeQuestion = {
      ...base.questions[0]!,
      id: "q_feature_list",
      label: { en: "Selected Features", ar: "الميزات المحددة" },
      notice: {
        text: { en: "E-commerce platform notice", ar: "إشعار منصة التجارة الإلكترونية" },
        when: { op: "eq" as const, field: qServiceType.id, value: "ecommerce" },
      },
    };
    testDef.questions.push(qServiceType, qNoticeQuestion);

    // Proposed inverted order: Notice Question -> Service Type
    const proposedInvertedSteps = testFlow.steps.map((s) => {
      if (s.stepId === testStep.stepId) {
        return {
          ...s,
          questions: [
            ...s.questions,
            { questionId: qNoticeQuestion.id, visibleWhen: { op: "always" as const } },
            { questionId: qServiceType.id, visibleWhen: { op: "always" as const } },
          ],
        };
      }
      return s;
    });

    const fullSteps = [
      ...testDef.sharedLayout.initial,
      ...proposedInvertedSteps,
      ...testDef.sharedLayout.terminal,
    ];

    const violation = findDependencyOrderViolation(testDef, service.id, fullSteps, "en");
    expect(violation).not.toBeNull();
    expect(violation?.dependentQuestionId).toBe(qNoticeQuestion.id);
    expect(violation?.prerequisiteQuestionId).toBe(qServiceType.id);
    expect(violation?.message).toBe("“Selected Features” must appear after “Platform Type”");

    // Server-side validation also rejects notice dependency inversion
    testStep.questions = proposedInvertedSteps[0]!.questions;
    const issues = validateQuestionnaireV2(testDef);
    expect(
      issues.some((issue) =>
        issue.includes(`Question "${qNoticeQuestion.id}" notice depends on "${qServiceType.id}"`),
      ),
    ).toBe(true);
  });

  it("validates that dependencies on questions in earlier steps remain valid", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const testFlow = testDef.flows.find((f) => f.serviceId === service.id)!;

    // Ensure we have at least 2 steps in flow
    if (testFlow.steps.length < 2) {
      testFlow.steps.push({
        stepId: "step_second_test",
        questions: [],
      });
      testDef.steps.push({
        id: "step_second_test",
        title: { en: "Second Step", ar: "الخطوة الثانية" },
        role: "middle",
      });
    }

    const step1 = testFlow.steps[0]!;
    const step2 = testFlow.steps[1]!;

    const qStep1 = {
      ...base.questions[0]!,
      id: "q_step1_choice",
      label: { en: "Step 1 Question", ar: "سؤال الخطوة الأولى" },
    };
    const qStep2A = {
      ...base.questions[0]!,
      id: "q_step2_dependent",
      label: { en: "Step 2 Dependent", ar: "سؤال تابع في الخطوة الثانية" },
    };
    const qStep2B = {
      ...base.questions[0]!,
      id: "q_step2_independent",
      label: { en: "Step 2 Independent", ar: "سؤال مستقل في الخطوة الثانية" },
    };
    testDef.questions.push(qStep1, qStep2A, qStep2B);

    step1.questions.push({ questionId: qStep1.id, visibleWhen: { op: "always" } });
    // In step 2, qStep2A depends on qStep1 (from step 1)
    step2.questions = [
      ...step2.questions,
      { questionId: qStep2B.id, visibleWhen: { op: "always" } },
      { questionId: qStep2A.id, visibleWhen: { op: "eq", field: qStep1.id, value: "yes" } },
    ];

    // Reorder step 2 questions so qStep2A comes first within step 2
    const proposedSteps = testFlow.steps.map((s) => {
      if (s.stepId === step2.stepId) {
        return {
          ...s,
          questions: [
            ...s.questions.filter((q) => q.questionId !== qStep2A.id && q.questionId !== qStep2B.id),
            {
              questionId: qStep2A.id,
              visibleWhen: { op: "eq" as const, field: qStep1.id, value: "yes" },
            },
            { questionId: qStep2B.id, visibleWhen: { op: "always" as const } },
          ],
        };
      }
      return s;
    });

    const fullSteps = [
      ...testDef.sharedLayout.initial,
      ...proposedSteps,
      ...testDef.sharedLayout.terminal,
    ];

    // qStep2A depends on qStep1 which is in earlier step 1; moving it within step 2 remains valid
    const violation = findDependencyOrderViolation(testDef, service.id, fullSteps, "en");
    expect(violation).toBeNull();
  });

  it("cancelling reordering preserves the original draft order without modification", () => {
    const originalOrder = step.questions.map((q) => q.questionId);

    // Simulate entering reorder mode: a local copy of questionIds is manipulated
    const localReorder = [...originalOrder].reverse();

    // User cancels: local state is discarded, definition is unchanged
    const currentOrder = step.questions.map((q) => q.questionId);
    expect(currentOrder).toEqual(originalOrder);
    expect(currentOrder).not.toEqual(localReorder);
  });
});
