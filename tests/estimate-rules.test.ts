import { describe, expect, it } from "vitest";
import {
  operatorsForQuestion,
  structuralRuleIssues,
  type EstimateRule,
} from "../src/features/estimates/suggest.ts";
import {
  isQuestionEligibleForRules,
  rulesReferencingQuestion,
} from "../src/features/questionnaire/rules.ts";
import {
  adaptToV2,
  validateQuestionnaireV2,
} from "../src/features/questionnaire/v2.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import { duplicateQuestion, blankQuestion } from "../src/features/staff/questionnaire-edit.ts";
import { duplicateStep, duplicateService } from "../src/features/questionnaire/ownership.ts";

describe("estimate rule question eligibility", () => {
  it("defaults new questions to ineligible (OFF)", () => {
    const q = blankQuestion();
    expect(q.eligibleForEstimateRules).toBe(false);
    expect(isQuestionEligibleForRules(q)).toBe(false);
  });

  it("handles legacy definitions: questions referenced by estimate rules are enabled, others are disabled", () => {
    const legacyQuestionWithRule = { id: "q_legacy_ruled", label: { en: "Ruled", ar: "مربوط" } };
    const legacyQuestionUnruled = { id: "q_legacy_unruled", label: { en: "Unruled", ar: "غير مربوط" } };

    const definition = {
      estimateRules: [
        {
          id: "r1",
          serviceId: "s1",
          questionId: "q_legacy_ruled",
          operator: "option_eq" as const,
          optionIds: ["opt_1"],
          value: null,
          catalogItemId: "cat_1",
          enabled: true,
        },
      ],
    };

    expect(isQuestionEligibleForRules(legacyQuestionWithRule, definition)).toBe(true);
    expect(isQuestionEligibleForRules(legacyQuestionUnruled, definition)).toBe(false);
  });

  it("respects explicit eligibleForEstimateRules boolean flag over legacy fallback", () => {
    const questionDisabled = {
      id: "q_ruled_but_explicit_off",
      eligibleForEstimateRules: false,
      label: { en: "Off", ar: "معطل" },
    };
    const questionEnabled = {
      id: "q_unruled_but_explicit_on",
      eligibleForEstimateRules: true,
      label: { en: "On", ar: "مفعل" },
    };

    const definition = {
      estimateRules: [
        {
          id: "r1",
          serviceId: "s1",
          questionId: "q_ruled_but_explicit_off",
          operator: "option_eq" as const,
          optionIds: ["opt_1"],
          value: null,
          catalogItemId: "cat_1",
          enabled: true,
        },
      ],
    };

    expect(isQuestionEligibleForRules(questionDisabled, definition)).toBe(false);
    expect(isQuestionEligibleForRules(questionEnabled, definition)).toBe(true);
  });

  it("finds all rules referencing a question", () => {
    const definition = {
      estimateRules: [
        {
          id: "r1",
          serviceId: "s1",
          questionId: "q_target",
          operator: "option_eq" as const,
          optionIds: ["opt_1"],
          value: null,
          catalogItemId: "cat_1",
          enabled: true,
        },
        {
          id: "r2",
          serviceId: "s2",
          questionId: "q_target",
          operator: "option_eq" as const,
          optionIds: ["opt_2"],
          value: null,
          catalogItemId: "cat_2",
          enabled: false,
        },
        {
          id: "r3",
          serviceId: "s1",
          questionId: "q_other",
          operator: "number_gt" as const,
          optionIds: [],
          value: "5",
          catalogItemId: "cat_3",
          enabled: true,
        },
      ],
    };

    const referencing = rulesReferencingQuestion(definition, "q_target");
    expect(referencing.map((r) => r.id)).toEqual(["r1", "r2"]);
  });

  it("preserves eligibility when copying/duplicating questions and services", () => {
    const base = adaptToV2(questionnaireSeed);
    const targetQ = base.questions.find((q) => q.type === "single_choice" || q.type === "single_choice_cards")!;
    targetQ.eligibleForEstimateRules = true;

    // duplicateQuestion
    const duplicated = duplicateQuestion(base, targetQ.id);
    expect(duplicated).not.toBeNull();
    expect(duplicated?.question.eligibleForEstimateRules).toBe(true);

    // duplicateStep
    const serviceId = base.services[0]!.id;
    const flow = base.flows.find((f) => f.serviceId === serviceId)!;
    const stepId = flow.steps[0]!.stepId;
    const targetStepQId = flow.steps[0]!.questions[0]!.questionId;
    const stepQ = base.questions.find((q) => q.id === targetStepQId)!;
    stepQ.eligibleForEstimateRules = true;

    const withStep = duplicateStep(base, { serviceId, stepId }, serviceId);
    expect(withStep).not.toBeNull();
    const newStep = withStep!.flows.find((f) => f.serviceId === serviceId)!.steps.at(-1)!;
    const copiedQ = withStep!.questions.find((q) => q.id === newStep.questions[0]!.questionId);
    expect(copiedQ?.eligibleForEstimateRules).toBe(true);

    // duplicateService
    const withService = duplicateService(base, serviceId);
    expect(withService).not.toBeNull();
    const newService = withService!.services.at(-1)!;
    const newServiceFlow = withService!.flows.find((f) => f.serviceId === newService.id)!;
    const firstQId = newServiceFlow.steps[0]!.questions[0]!.questionId;
    const copiedServiceQ = withService!.questions.find((q) => q.id === firstQId);
    expect(copiedServiceQ?.eligibleForEstimateRules).toBe(true);
  });
});

describe("server-side draft and publish validation of estimate rules", () => {
  it("blocks disabling eligibility when rules reference the question", () => {
    const base = adaptToV2(questionnaireSeed);
    const service = base.services[0]!;
    const flow = base.flows.find((f) => f.serviceId === service.id)!;
    const questionId = flow.steps[0]!.questions[0]!.questionId;
    const question = base.questions.find((q) => q.id === questionId)!;

    // Add a rule referencing this question
    base.estimateRules = [
      {
        id: "rule_1",
        serviceId: service.id,
        questionId: question.id,
        operator: operatorsForQuestion(question.type)[0] ?? "option_eq",
        optionIds: question.options ? [question.options[0]!.value] : [],
        value: question.type === "short_text" ? "10" : null,
        catalogItemId: "catalog_item_1",
        enabled: true,
      },
    ];

    // Explicitly disabling eligibility while the rule exists must fail validation
    question.eligibleForEstimateRules = false;
    const issues = validateQuestionnaireV2(base);
    expect(issues.some((issue) => issue.includes("cannot disable estimate rules eligibility while referenced"))).toBe(true);
    expect(issues.some((issue) => issue.includes("not eligible for estimate rules"))).toBe(true);
  });

  it("validates rule operator compatibility and option value constraints", () => {
    const rules: EstimateRule[] = [
      {
        id: "r_ineligible",
        serviceId: "ecommerce",
        questionId: "ineligible_q",
        operator: "option_eq",
        optionIds: ["opt_1"],
        value: null,
        catalogItemId: "cat_1",
        enabled: true,
      },
      {
        id: "r_bad_option_count",
        serviceId: "ecommerce",
        questionId: "choice_q",
        operator: "option_eq",
        optionIds: ["opt_1", "opt_2"], // option_eq requires exactly 1
        value: null,
        catalogItemId: "cat_1",
        enabled: true,
      },
      {
        id: "r_bad_number",
        serviceId: "ecommerce",
        questionId: "numeric_q",
        operator: "number_gte",
        optionIds: [],
        value: "not-a-number",
        catalogItemId: "cat_1",
        enabled: true,
      },
    ];

    const ctx = {
      services: ["ecommerce"],
      question: (id: string) => {
        if (id === "ineligible_q") return { type: "single_choice" as const, options: ["opt_1"] };
        if (id === "choice_q") return { type: "single_choice" as const, options: ["opt_1", "opt_2"] };
        if (id === "numeric_q") return { type: "short_text" as const, options: [] };
        return null;
      },
      placed: () => true,
      isEligible: (id: string) => id !== "ineligible_q",
    };

    const issues = structuralRuleIssues(rules, ctx);
    expect(issues.some((i) => i.includes("r_ineligible") && i.includes("not eligible"))).toBe(true);
    expect(issues.some((i) => i.includes("r_bad_option_count") && i.includes("exactly one option id"))).toBe(true);
    expect(issues.some((i) => i.includes("r_bad_number") && i.includes("numeric comparison value"))).toBe(true);
  });

  it("offers only operators supported by each question type", () => {
    expect(operatorsForQuestion("single_choice")).toEqual(["option_eq"]);
    expect(operatorsForQuestion("single_choice_cards")).toEqual(["option_eq"]);
    expect(operatorsForQuestion("multi_choice")).toEqual(["option_has"]);
    expect(operatorsForQuestion("short_text")).toEqual([
      "number_eq",
      "number_gt",
      "number_gte",
      "number_lt",
      "number_lte",
    ]);
    expect(operatorsForQuestion("long_text")).toEqual([]);
    expect(operatorsForQuestion("email")).toEqual([]);
    expect(operatorsForQuestion("phone")).toEqual([]);
    expect(operatorsForQuestion("url")).toEqual([]);
    expect(operatorsForQuestion("url_list")).toEqual([]);
  });

  it("updates existing rule on edit and appends exactly one rule on create", () => {
    const existingRules: EstimateRule[] = [
      {
        id: "r1",
        serviceId: "s1",
        questionId: "q1",
        operator: "option_eq",
        optionIds: ["opt1"],
        value: null,
        catalogItemId: "cat1",
        enabled: true,
      },
    ];

    // Editing r1
    const edited: EstimateRule = {
      ...existingRules[0]!,
      catalogItemId: "cat2",
    };
    const afterEdit = existingRules.map((r) => (r.id === edited.id ? edited : r));
    expect(afterEdit).toHaveLength(1);
    expect(afterEdit[0]?.catalogItemId).toBe("cat2");

    // Adding r2
    const newRule: EstimateRule = {
      id: "r2",
      serviceId: "s1",
      questionId: "q2",
      operator: "number_gte",
      optionIds: [],
      value: "5",
      catalogItemId: "cat3",
      enabled: true,
    };
    const afterAdd = [...afterEdit, newRule];
    expect(afterAdd).toHaveLength(2);
    expect(afterAdd[1]?.id).toBe("r2");
  });
});
