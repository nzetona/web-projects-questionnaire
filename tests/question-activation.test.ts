import { describe, expect, it } from "vitest";
import {
  adaptToV2,
  isQuestionActive,
  isQuestionEligibleForRules,
  projectToRuntime,
  validateQuestionnaireV2,
  type QuestionnaireV2,
} from "../src/features/questionnaire/v2.ts";
import {
  deactivateQuestionInDraft,
  duplicateService,
  questionDeactivationImpact,
  questionReactivationImpact,
  reactivateQuestionInDraft,
  tryDuplicateStep,
} from "../src/features/questionnaire/ownership.ts";
import { applicableQuestions } from "../src/features/questionnaire/evaluate.ts";
import { canonicalAnswers } from "../src/features/questionnaire/canonical.ts";
import { validateAnswers } from "../src/features/questionnaire/validate.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";

describe("question activation and deactivation", () => {
  const base = adaptToV2(questionnaireSeed);

  it("1. treats legacy questions without an active field as active", () => {
    const legacyQuestion = {
      id: "q_legacy_test",
      type: "short_text" as const,
      required: true,
      label: { en: "Legacy Question", ar: "سؤال قديم" },
    };

    expect(isQuestionActive(legacyQuestion)).toBe(true);

    const testDef: QuestionnaireV2 = structuredClone(base);
    testDef.questions.push(legacyQuestion);
    const flow = testDef.flows[0]!;
    flow.steps[0]!.questions.push({ questionId: legacyQuestion.id, visibleWhen: { op: "always" } });

    const runtime = projectToRuntime(testDef);
    expect(runtime.questions.some((q) => q.id === legacyQuestion.id)).toBe(true);
  });

  it("2. deactivate/reactivate preserves IDs, settings, options, and step placement", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const flow = testDef.flows[0]!;
    const step = flow.steps[0]!;

    const customQ = {
      id: "q_custom_toggle",
      type: "single_choice" as const,
      required: true,
      label: { en: "Custom Question", ar: "سؤال مخصص" },
      options: [
        { value: "opt_1", label: { en: "One", ar: "واحد" } },
        { value: "opt_2", label: { en: "Two", ar: "اثنان" } },
      ],
      eligibleForEstimateRules: true,
      active: true,
    };
    testDef.questions.push(customQ);
    step.questions.push({ questionId: customQ.id, visibleWhen: { op: "always" } });

    const initialStepQuestions = [...step.questions];
    const initialIndex = initialStepQuestions.findIndex((q) => q.questionId === customQ.id);
    expect(initialIndex).toBeGreaterThanOrEqual(0);

    // Deactivate
    const deactivated = deactivateQuestionInDraft(testDef, customQ.id);
    expect(deactivated).not.toBeNull();

    const deactQ = deactivated!.questions.find((q) => q.id === customQ.id);
    expect(deactQ).toBeDefined();
    expect(deactQ?.active).toBe(false);
    expect(deactQ?.type).toBe("single_choice");
    expect(deactQ?.required).toBe(true);
    expect(deactQ?.options).toHaveLength(2);
    expect(deactQ?.eligibleForEstimateRules).toBe(true);

    // Placement in step is preserved exactly in place
    const deactFlow = deactivated!.flows.find((f) => f.serviceId === flow.serviceId)!;
    const deactStep = deactFlow.steps.find((s) => s.stepId === step.stepId)!;
    expect(deactStep.questions[initialIndex]?.questionId).toBe(customQ.id);
    expect(deactStep.questions).toHaveLength(initialStepQuestions.length);

    // Reactivate
    const reactivated = reactivateQuestionInDraft(deactivated!, customQ.id);
    expect(reactivated).not.toBeNull();

    const reactQ = reactivated!.questions.find((q) => q.id === customQ.id);
    expect(reactQ?.active).toBe(true);
    expect(reactQ?.id).toBe(customQ.id);
    expect(reactQ?.options).toEqual(customQ.options);

    const reactFlow = reactivated!.flows.find((f) => f.serviceId === flow.serviceId)!;
    const reactStep = reactFlow.steps.find((s) => s.stepId === step.stepId)!;
    expect(reactStep.questions[initialIndex]?.questionId).toBe(customQ.id);

    // Reactivation blocked if a prerequisite is inactive
    const qParent = {
      id: "q_prereq_inactive",
      type: "short_text" as const,
      required: false,
      label: { en: "Prereq", ar: "مسبق" },
      active: false,
    };
    const qChild = {
      id: "q_child_inactive",
      type: "short_text" as const,
      required: false,
      label: { en: "Child", ar: "تابع" },
      active: false,
    };
    testDef.questions.push(qParent, qChild);
    flow.steps[0]!.questions.push(
      { questionId: qParent.id, visibleWhen: { op: "always" } },
      { questionId: qChild.id, visibleWhen: { op: "eq", field: qParent.id, value: "yes" } },
    );

    const reactivateImpact = questionReactivationImpact(testDef, qChild.id, "en");
    expect(reactivateImpact.blocked).toBe(true);
    expect(reactivateImpact.reasons[0]).toContain("Prereq");
    expect(reactivateQuestionInDraft(testDef, qChild.id)).toBeNull();
  });

  it("3. blocks deactivation if references exist (system questions, company bindings, conditions, notices, rules)", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);

    // 3a. Protected system questions
    const contactNameQId = testDef.systemBindings.contactNameQuestionId;
    const impactSystem = questionDeactivationImpact(testDef, contactNameQId, "en");
    expect(impactSystem.blocked).toBe(true);
    expect(impactSystem.systemField).toBe(true);
    expect(deactivateQuestionInDraft(testDef, contactNameQId)).toBeNull();

    // 3b. Company name question bound to an active service
    const service = testDef.services.find((s) => s.active)!;
    const companyQId = testDef.systemBindings.companyNameQuestionId[service.id]!;
    const impactCompany = questionDeactivationImpact(testDef, companyQId, "en");
    expect(impactCompany.blocked).toBe(true);
    expect(impactCompany.companyBindings).toContain(service.id);
    expect(deactivateQuestionInDraft(testDef, companyQId)).toBeNull();

    // 3c. Visibility condition reference
    const qSource = {
      id: "q_source_dep",
      type: "short_text" as const,
      required: false,
      label: { en: "Source", ar: "المصدر" },
      active: true,
    };
    const qDependent = {
      id: "q_target_dep",
      type: "short_text" as const,
      required: false,
      label: { en: "Target", ar: "الهدف" },
      active: true,
    };
    testDef.questions.push(qSource, qDependent);
    const flow = testDef.flows[0]!;
    flow.steps[0]!.questions.push(
      { questionId: qSource.id, visibleWhen: { op: "always" } },
      { questionId: qDependent.id, visibleWhen: { op: "eq", field: qSource.id, value: "yes" } },
    );

    const impactCondition = questionDeactivationImpact(testDef, qSource.id, "en");
    expect(impactCondition.blocked).toBe(true);
    expect(impactCondition.conditions.some((c) => c.questionId === qDependent.id)).toBe(true);
    expect(deactivateQuestionInDraft(testDef, qSource.id)).toBeNull();

    // 3d. Conditional notice reference
    const qNoticeDep = {
      id: "q_notice_holder",
      type: "short_text" as const,
      required: false,
      label: { en: "Notice Holder", ar: "حامل الإشعار" },
      notice: {
        text: { en: "Notice text", ar: "نص الإشعار" },
        when: { op: "eq" as const, field: qSource.id, value: "yes" },
      },
      active: true,
    };
    testDef.questions.push(qNoticeDep);
    const impactNotice = questionDeactivationImpact(testDef, qSource.id, "en");
    expect(impactNotice.blocked).toBe(true);
    expect(impactNotice.noticeConditions.some((c) => c.questionId === qNoticeDep.id)).toBe(true);

    // 3e. Estimate rules reference (even disabled rules)
    const qRuleTarget = {
      id: "q_rule_target",
      type: "single_choice" as const,
      required: false,
      label: { en: "Rule Question", ar: "سؤال القاعدة" },
      eligibleForEstimateRules: true,
      active: true,
    };
    testDef.questions.push(qRuleTarget);
    testDef.estimateRules = [
      {
        id: "rule_test_1",
        serviceId: service.id,
        questionId: qRuleTarget.id,
        operator: "option_eq",
        optionIds: ["opt_1"],
        value: null,
        catalogItemId: "item_1",
        enabled: false, // disabled rule still blocks!
      },
    ];

    const impactRule = questionDeactivationImpact(testDef, qRuleTarget.id, "en");
    expect(impactRule.blocked).toBe(true);
    expect(impactRule.rules).toHaveLength(1);
    expect(deactivateQuestionInDraft(testDef, qRuleTarget.id)).toBeNull();

    // 3f. Server-side validation rejects manually deactivated question with references
    qRuleTarget.active = false;
    const issues = validateQuestionnaireV2(testDef);
    expect(
      issues.some((issue) =>
        issue.includes(`Inactive question "${qRuleTarget.id}" cannot be referenced by estimate rules`),
      ),
    ).toBe(true);
  });

  it("4. excludes inactive questions from runtime questions, required validation, canonical answers, and pricing selection", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const flow = testDef.flows[0]!;
    const step = flow.steps[0]!;

    const qInactive = {
      id: "q_inactive_field",
      type: "short_text" as const,
      required: true, // required, but inactive!
      label: { en: "Inactive Required", ar: "معطل إجباري" },
      eligibleForEstimateRules: true,
      active: false,
    };
    testDef.questions.push(qInactive);
    step.questions.push({ questionId: qInactive.id, visibleWhen: { op: "always" } });

    // 4a. Excluded from public runtime projection
    const runtimePublic = projectToRuntime(testDef);
    expect(runtimePublic.questions.some((q) => q.id === qInactive.id)).toBe(false);

    // When includeInactive: true is passed (e.g. for editor/diffs), it is present
    const runtimeAdmin = projectToRuntime(testDef, { includeInactive: true });
    expect(runtimeAdmin.questions.some((q) => q.id === qInactive.id)).toBe(true);

    // 4b. Excluded from applicableQuestions
    const applicable = applicableQuestions(runtimePublic, {});
    expect(applicable.some((q) => q.id === qInactive.id)).toBe(false);

    // 4c. Excluded from required validation (empty answers do NOT fail for inactive required question)
    const validationErrors = validateAnswers(runtimePublic, {});
    expect(validationErrors.some((err) => err.id === qInactive.id)).toBe(false);

    // 4d. Excluded from canonicalAnswers even if raw answers contain it
    const canonical = canonicalAnswers(runtimePublic, {
      [qInactive.id]: "Some answer submitted by client",
    });
    expect(canonical[qInactive.id]).toBeUndefined();

    // 4e. Excluded from estimate rule eligibility
    expect(isQuestionEligibleForRules(qInactive, testDef)).toBe(false);
  });

  it("5. preserves historical pinned definitions and does not alter them", () => {
    const historicalDef: QuestionnaireV2 = structuredClone(base);
    const flow = historicalDef.flows[0]!;
    const step = flow.steps[0]!;

    const qHistorical = {
      id: "q_historical_pinned",
      type: "short_text" as const,
      required: false,
      label: { en: "Historical Question", ar: "سؤال تاريخي" },
      active: true,
    };
    historicalDef.questions.push(qHistorical);
    step.questions.push({ questionId: qHistorical.id, visibleWhen: { op: "always" } });

    // Pinned version projection
    const pinnedRuntime = projectToRuntime(historicalDef);
    expect(pinnedRuntime.questions.some((q) => q.id === qHistorical.id)).toBe(true);

    // Modifying working draft by deactivating the question
    const workingDraft = structuredClone(historicalDef);
    const deactivatedDraft = deactivateQuestionInDraft(workingDraft, qHistorical.id)!;
    expect(deactivatedDraft.questions.find((q) => q.id === qHistorical.id)?.active).toBe(false);

    // Pinned runtime remains untouched
    const recheckedPinned = projectToRuntime(historicalDef);
    expect(recheckedPinned.questions.some((q) => q.id === qHistorical.id)).toBe(true);
  });

  it("6. copy/duplicate preserves active and inactive status", () => {
    const testDef: QuestionnaireV2 = structuredClone(base);
    const flow = testDef.flows[0]!;
    const step = flow.steps[0]!;

    const qActive = {
      id: "q_copy_active",
      type: "short_text" as const,
      required: false,
      label: { en: "Active To Copy", ar: "نشط للنسخ" },
      active: true,
    };
    const qInactive = {
      id: "q_copy_inactive",
      type: "short_text" as const,
      required: false,
      label: { en: "Inactive To Copy", ar: "معطل للنسخ" },
      active: false,
    };
    testDef.questions.push(qActive, qInactive);
    step.questions.push(
      { questionId: qActive.id, visibleWhen: { op: "always" } },
      { questionId: qInactive.id, visibleWhen: { op: "always" } },
    );

    // Duplicate step
    const dupStepResult = tryDuplicateStep(
      testDef,
      { serviceId: flow.serviceId, stepId: step.stepId },
      flow.serviceId,
      { copyRules: false },
    );
    expect(dupStepResult.kind).toBe("ok");

    if (dupStepResult.kind === "ok") {
      const newDef = dupStepResult.definition;
      const newFlow = newDef.flows.find((f) => f.serviceId === flow.serviceId)!;
      const newStep = newFlow.steps[newFlow.steps.length - 1]!;

      // Find the copied questions
      const copiedActive = newDef.questions.find(
        (q) => q.label.en === "Active To Copy" && q.id !== qActive.id,
      );
      const copiedInactive = newDef.questions.find(
        (q) => q.label.en === "Inactive To Copy" && q.id !== qInactive.id,
      );

      expect(copiedActive).toBeDefined();
      expect(copiedActive?.active).toBe(true);

      expect(copiedInactive).toBeDefined();
      expect(copiedInactive?.active).toBe(false);

      expect(newStep.questions.some((p) => p.questionId === copiedActive?.id)).toBe(true);
      expect(newStep.questions.some((p) => p.questionId === copiedInactive?.id)).toBe(true);
    }

    // Duplicate service
    const dupServiceResult = duplicateService(testDef, flow.serviceId);
    expect(dupServiceResult).toBeDefined();
    const serviceCopiedActive = dupServiceResult?.questions.find(
      (q) => q.label.en === "Active To Copy" && q.id !== qActive.id,
    );
    const serviceCopiedInactive = dupServiceResult?.questions.find(
      (q) => q.label.en === "Inactive To Copy" && q.id !== qInactive.id,
    );
    expect(serviceCopiedActive?.active).toBe(true);
    expect(serviceCopiedInactive?.active).toBe(false);
  });
});
