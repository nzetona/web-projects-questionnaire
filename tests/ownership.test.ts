import { describe, expect, it } from "vitest";
import { applicableQuestions, noticeVisible } from "../src/features/questionnaire/evaluate.ts";
import {
  analyzeCopyDependencies,
  copyQuestionsToStep,
  copyQuestionToStep,
  duplicateService,
  duplicateStep,
  ensureServiceOwned,
  isServiceOwned,
  ownershipIssues,
  removeQuestionFromDraft,
  removeServiceFromDraft,
  removeStepFromDraft,
  removalImpact,
  serviceRemovalImpact,
  stepRemovalImpact,
  tryCopyQuestionsToStep,
  tryDuplicateStep,
} from "../src/features/questionnaire/ownership.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import { cloneService, projectToRuntime, validateQuestionnaireV2 } from "../src/features/questionnaire/v2.ts";
import { duplicateQuestion, referencingQuestions } from "../src/features/staff/questionnaire-edit.ts";

const business = { service: "business", b_name: "Acme" };
const ecommerce = { service: "ecommerce", e_name: "Shop" };

function withSharedQuestion() {
  const adapted = structuredClone(questionnaireSeed);
  const source = adapted.flows[0];
  const target = adapted.flows[1];
  if (!source || !target) throw new Error("expected both flows");
  const questionId = source.steps[0]?.questions[1]?.questionId;
  if (!questionId) throw new Error("expected a movable question");
  target.steps[0]?.questions.push({ questionId, visibleWhen: { op: "always" } });
  return { adapted, questionId, sourceService: source.serviceId, targetService: target.serviceId };
}

describe("service-owned questionnaire conversion", () => {
  it("keeps the approved seed already service-owned without copying", () => {
    const adapted = structuredClone(questionnaireSeed);
    expect(isServiceOwned(adapted)).toBe(true);
    const first = ensureServiceOwned(adapted);
    expect(first.changed).toBe(false);
    expect(first.copiedQuestions).toBe(0);
    expect(first.copiedSteps).toBe(0);
    const second = ensureServiceOwned(first.definition);
    expect(second.changed).toBe(false);
    expect(second.definition.questions.map((question) => question.id).sort()).toEqual(
      first.definition.questions.map((question) => question.id).sort(),
    );
  });

  it("splits a shared middle question into independent copies idempotently", () => {
    const { adapted, questionId, targetService } = withSharedQuestion();
    expect(ownershipIssues(adapted).length).toBeGreaterThan(0);

    const beforeBusiness = applicableQuestions(projectToRuntime(adapted), business).map((question) => question.id);
    const beforeShop = applicableQuestions(projectToRuntime(adapted), ecommerce).map((question) => question.id);

    const converted = ensureServiceOwned(adapted);
    expect(converted.copiedQuestions).toBe(1);
    expect(isServiceOwned(converted.definition)).toBe(true);

    const again = ensureServiceOwned(converted.definition);
    expect(again.copiedQuestions).toBe(0);
    expect(again.definition.questions).toHaveLength(converted.definition.questions.length);

    const runtime = projectToRuntime(converted.definition);
    const afterBusiness = applicableQuestions(runtime, business).map((question) => question.id);
    const afterShop = applicableQuestions(runtime, ecommerce).map((question) => question.id);
    expect(afterBusiness).toEqual(beforeBusiness);
    expect(afterShop.filter((id) => id !== questionId).length + (afterShop.includes(questionId) ? 1 : 0)).toBe(
      beforeShop.length,
    );
    expect(afterShop).toHaveLength(beforeShop.length);

    const targetFlow = converted.definition.flows.find((flow) => flow.serviceId === targetService);
    const placed = targetFlow?.steps[0]?.questions.some((item) => item.questionId === questionId);
    expect(placed).toBe(false);
    expect(targetFlow?.steps[0]?.questions.some((item) => item.questionId !== questionId)).toBe(true);
  });

  it("copies a question and duplicates a step without changing the source", () => {
    const adapted = structuredClone(questionnaireSeed);
    const flow = adapted.flows[0];
    const stepId = flow?.steps[0]?.stepId;
    const questionId = flow?.steps[0]?.questions[0]?.questionId;
    if (!flow || !stepId || !questionId) throw new Error("expected business content");

    const copied = copyQuestionToStep(adapted, questionId, { serviceId: flow.serviceId, stepId });
    if (!copied) throw new Error("expected copy");
    const source = adapted.questions.find((question) => question.id === questionId)!;
    const copy = copied.question;
    expect(copy.id).not.toBe(source.id);
    copy.label = { en: "Changed copy", ar: "نسخة معدلة" };
    const untouched = copied.definition.questions.find((question) => question.id === questionId);
    expect(untouched?.label.en).toBe(source.label.en);

    const duplicated = duplicateStep(copied.definition, { serviceId: flow.serviceId, stepId }, flow.serviceId);
    if (!duplicated) throw new Error("expected duplicated step");
    expect(duplicated.flows.find((item) => item.serviceId === flow.serviceId)?.steps.length).toBe(
      (flow.steps.length ?? 0) + 1,
    );
    const originalStep = duplicated.flows
      .find((item) => item.serviceId === flow.serviceId)
      ?.steps.find((item) => item.stepId === stepId);
    expect(originalStep?.questions.some((item) => item.questionId === questionId)).toBe(true);
  });

  it("batch copies multiple questions to a destination step", () => {
    const adapted = structuredClone(questionnaireSeed);
    const flow = adapted.flows[0];
    const targetFlow = adapted.flows[1];
    if (!flow || !targetFlow) throw new Error("expected flows");
    const sourceStep = flow.steps[0];
    const targetStep = targetFlow.steps[0];
    if (!sourceStep || !targetStep) throw new Error("expected steps");

    const sourceIds = sourceStep.questions.slice(0, 3).map((item) => item.questionId);
    expect(sourceIds.length).toBeGreaterThanOrEqual(2);

    const result = copyQuestionsToStep(adapted, sourceIds, {
      serviceId: targetFlow.serviceId,
      stepId: targetStep.stepId,
    }, { copyRules: true });

    if (!result) throw new Error("expected batch copy result");
    expect(result.questions).toHaveLength(sourceIds.length);
    // IDs must all be new independent IDs
    for (let i = 0; i < sourceIds.length; i++) {
      expect(result.questions[i]?.id).not.toBe(sourceIds[i]);
    }
    // Destination step should now include the new questions
    const destStepInResult = result.definition.flows
      .find((f) => f.serviceId === targetFlow.serviceId)
      ?.steps.find((s) => s.stepId === targetStep.stepId);
    for (const q of result.questions) {
      expect(destStepInResult?.questions.some((item) => item.questionId === q.id)).toBe(true);
    }
  });

  it("duplicates a service with remapped conditions and independent ids", () => {
    const adapted = structuredClone(questionnaireSeed);
    const sourceStep = adapted.flows[0]?.steps[0];
    const first = sourceStep?.questions[0];
    const second = sourceStep?.questions[1];
    if (!sourceStep || !first || !second) throw new Error("expected a business step");
    second.visibleWhen = { op: "eq", field: first.questionId, value: "keep" };
    const cloned = cloneService(adapted, "business");
    const type = cloned.services.find((item) => item.label.en.startsWith("Copy of"));
    const copied = cloned.flows.find((flow) => flow.serviceId === type?.id)?.steps[0]?.questions ?? [];
    expect(type?.active).toBe(false);
    expect(copied.map((item) => item.questionId)).not.toContain(first.questionId);
    if (copied[1]?.visibleWhen.op === "eq") expect(copied[1].visibleWhen.field).not.toBe(first.questionId);
  });

  it("blocks removal until dependencies are explicitly cleared", () => {
    const adapted = structuredClone(questionnaireSeed);
    const flow = adapted.flows[0];
    const first = flow?.steps[0]?.questions[1]?.questionId;
    const second = flow?.steps[0]?.questions[2];
    if (!flow || !first || !second) throw new Error("expected questions");
    second.visibleWhen = { op: "eq", field: first, value: "x" };
    const impact = removalImpact(adapted, first);
    expect(impact.conditions.some((item) => item.questionId === second.questionId)).toBe(true);
    expect(removeQuestionFromDraft(adapted, first, { clearConditions: false, removeRules: false, clearCompanyBindings: false })).toBeNull();
    const removed = removeQuestionFromDraft(adapted, first, {
      clearConditions: true,
      removeRules: true,
      clearCompanyBindings: true,
    });
    expect(removed?.questions.some((question) => question.id === first)).toBe(false);
  });
});

describe("service removal and protected bindings", () => {
  it("removes a complete service atomically with its owned steps, questions, company binding, and rules while preserving shared fields and other services", () => {
    const adapted = structuredClone(questionnaireSeed);
    adapted.estimateRules = [
      {
        id: "rule_ecom_1",
        serviceId: "ecommerce",
        questionId: "e_product_count",
        operator: "option_eq",
        optionIds: ["21_50"],
        value: null,
        catalogItemId: "cat-1",
        enabled: true,
      },
      {
        id: "rule_biz_1",
        serviceId: "business",
        questionId: "b_project",
        operator: "option_eq",
        optionIds: ["new"],
        value: null,
        catalogItemId: "cat-2",
        enabled: true,
      },
    ];

    const impact = serviceRemovalImpact(adapted, "ecommerce");
    expect(impact.found).toBe(true);
    expect(impact.blockedReasons).toEqual([]);
    expect(impact.ownedQuestionIds).toContain("e_name");
    expect(impact.ownedStepIds.length).toBeGreaterThan(0);
    expect(impact.ownRules.map((r) => r.id)).toEqual(["rule_ecom_1"]);

    // Cancellation: leaving adapted untouched leaves everything intact; performing removal cleans ecommerce atomically
    const removed = removeServiceFromDraft(adapted, "ecommerce", false);
    expect(removed).not.toBeNull();
    if (!removed) return;

    expect(removed.services.map((s) => s.id)).toEqual(["business"]);
    expect(removed.flows.map((f) => f.serviceId)).toEqual(["business"]);
    expect(removed.systemBindings.companyNameQuestionId.ecommerce).toBeUndefined();
    expect(removed.systemBindings.companyNameQuestionId.business).toBe("b_name");
    expect(removed.questions.some((q) => q.id === "e_name")).toBe(false);
    for (const stepId of impact.ownedStepIds) {
      expect(removed.steps.some((s) => s.id === stepId)).toBe(false);
    }
    for (const qId of impact.ownedQuestionIds) {
      expect(removed.questions.some((q) => q.id === qId)).toBe(false);
    }

    // Shared system questions & business questions remain untouched
    expect(removed.questions.some((q) => q.id === "service")).toBe(true);
    expect(removed.questions.some((q) => q.id === "contact_name")).toBe(true);
    expect(removed.questions.some((q) => q.id === "contact_email")).toBe(true);
    expect(removed.questions.some((q) => q.id === "b_name")).toBe(true);
    expect(removed.estimateRules?.map((r) => r.id)).toEqual(["rule_biz_1"]);
    expect(validateQuestionnaireV2(removed)).toEqual([]);
  });

  it("blocks service removal until external visibility, notice, rule, and company-binding dependencies are acknowledged, then cleans them cleanly", () => {
    const adapted = structuredClone(questionnaireSeed);
    // Add external visibility condition in shared terminal step mentioning ecommerce selector value
    const timelinePlacement = adapted.sharedLayout.terminal[0]?.questions[0];
    if (!timelinePlacement) throw new Error("expected timeline placement");
    timelinePlacement.visibleWhen = { op: "eq", field: "service", value: "ecommerce" };

    // Add external notice condition on a business question referencing an ecommerce question AND service selector
    const bizQ = adapted.questions.find((q) => q.id === "b_audience")!;
    bizQ.notice = {
      text: { en: "Cross note", ar: "ملاحظة" },
      when: {
        op: "and",
        rules: [
          { op: "eq", field: "e_project", value: "new" },
          { op: "eq", field: "b_project", value: "new" },
        ],
      },
    };

    // Add external estimate rule mentioning multi-service options & external company binding on business pointing to e_name (defensive test)
    adapted.estimateRules = [
      {
        id: "rule_multi_service",
        serviceId: "business",
        questionId: "service",
        operator: "option_eq",
        optionIds: ["business", "ecommerce"],
        value: null,
        catalogItemId: "cat-multi",
        enabled: true,
      },
      {
        id: "rule_ext_ecom_q",
        serviceId: "business",
        questionId: "e_product_count",
        operator: "option_eq",
        optionIds: ["21_50"],
        value: null,
        catalogItemId: "cat-ext",
        enabled: true,
      },
    ];
    adapted.systemBindings.companyNameQuestionId.business = "e_name";

    const impact = serviceRemovalImpact(adapted, "ecommerce");
    expect(impact.externalConditions.some((c) => c.questionId === timelinePlacement.questionId)).toBe(true);
    expect(impact.externalConditions.some((c) => c.questionId === "b_audience")).toBe(true);
    expect(impact.externalRules.map((r) => r.id).sort()).toEqual(["rule_ext_ecom_q", "rule_multi_service"]);
    expect(impact.externalCompanyBindings).toEqual(["business"]);

    // Blocked without clearDependencies=true
    expect(removeServiceFromDraft(adapted, "ecommerce", false)).toBeNull();

    // Confirmed removal cleans external refs cleanly while preserving unrelated rule options
    const cleaned = removeServiceFromDraft(adapted, "ecommerce", true);
    expect(cleaned).not.toBeNull();
    if (!cleaned) return;
    expect(cleaned.sharedLayout.terminal[0]?.questions[0]?.visibleWhen).toEqual({ op: "always" });
    const updatedBizQ = cleaned.questions.find((q) => q.id === "b_audience");
    expect(updatedBizQ?.notice?.when).toEqual({ op: "eq", field: "b_project", value: "new" });
    expect(cleaned.estimateRules?.find((r) => r.id === "rule_ext_ecom_q")).toBeUndefined();
    expect(cleaned.estimateRules?.find((r) => r.id === "rule_multi_service")?.optionIds).toEqual(["business"]);
    expect(cleaned.systemBindings.companyNameQuestionId.business).toBeUndefined();
  });

  it("blocks removing a service if it contains a shared system question, and keeps standalone company-name questions & steps protected until rebound", () => {
    const adapted = structuredClone(questionnaireSeed);

    // 1) Standalone removal of b_name stays blocked with company_binding reason
    const bNameImpact = removalImpact(adapted, "b_name");
    expect(bNameImpact.protected).toBe(true);
    expect(bNameImpact.blockedReason).toBe("company_binding");
    expect(bNameImpact.companyBindings).toEqual(["business"]);
    expect(
      removeQuestionFromDraft(adapted, "b_name", {
        clearConditions: true,
        removeRules: true,
        clearCompanyBindings: true,
      }),
    ).toBeNull();

    // 2) Step containing b_name is also blocked with clear company_binding metadata
    const bNameStepId = adapted.flows.find((f) => f.serviceId === "business")!.steps[0]!.stepId;
    const stepImpact = stepRemovalImpact(adapted, "business", bNameStepId);
    expect(stepImpact.found).toBe(true);
    expect(stepImpact.blockedQuestions).toEqual([
      expect.objectContaining({
        questionId: "b_name",
        reason: "company_binding",
        boundServiceIds: ["business"],
      }),
    ]);
    expect(removeStepFromDraft(adapted, "business", bNameStepId, { kind: "remove-questions", clearDependencies: true })).toBeNull();

    // Once rebound in Service Details, old question can be removed
    const rebound = structuredClone(adapted);
    rebound.systemBindings.companyNameQuestionId.business = "b_description";
    expect(removalImpact(rebound, "b_name").protected).toBe(false);
    expect(
      removeQuestionFromDraft(rebound, "b_name", {
        clearConditions: true,
        removeRules: true,
        clearCompanyBindings: true,
      }),
    ).not.toBeNull();

    // 3) Defensive block if a system question is placed in a service flow
    const brokenWithSystem = structuredClone(adapted);
    brokenWithSystem.flows[1]!.steps[0]!.questions.push({
      questionId: "contact_email",
      visibleWhen: { op: "always" },
    });
    const sysImpact = serviceRemovalImpact(brokenWithSystem, "ecommerce");
    expect(sysImpact.blockedReasons).toEqual(["shared_system_question_in_service"]);
    expect(stepRemovalImpact(brokenWithSystem, "ecommerce", brokenWithSystem.flows[1]!.steps[0]!.stepId).blockedQuestions.some((q) => q.reason === "system_field")).toBe(true);
    expect(removeServiceFromDraft(brokenWithSystem, "ecommerce", true)).toBeNull();
  });
});

describe("notice condition remapping, dependency resolution, and validation", () => {
  it("remaps notice conditions (including self-references) during shared conversion, copy, batch copy, step duplication, service duplication, and question duplication", () => {
    const adapted = structuredClone(questionnaireSeed);
    const bizFlow = adapted.flows.find((f) => f.serviceId === "business")!;
    const ecomFlow = adapted.flows.find((f) => f.serviceId === "ecommerce")!;

    // Add a self-and-earlier notice condition on b_project (earlier field: b_audience, self: b_project)
    const bAudience = adapted.questions.find((q) => q.id === "b_audience")!;
    const bProject = adapted.questions.find((q) => q.id === "b_project")!;
    const bProjectOpt = bProject.options![0]!.value;
    const bAudienceOpt = bAudience.options![0]!.value;
    bProject.notice = {
      text: { en: "Notice from business", ar: "ملاحظة أعمال" },
      when: {
        op: "and",
        rules: [
          { op: "has", field: "b_audience", value: bAudienceOpt },
          { op: "eq", field: "b_project", value: bProjectOpt },
          { op: "eq", field: "service", value: "business" },
        ],
      },
    };
    // Also add a notice on b_style (references earlier b_identity + self b_style) inside b_branding (steps[1])
    const bIdentity = adapted.questions.find((q) => q.id === "b_identity")!;
    const bStyle = adapted.questions.find((q) => q.id === "b_style")!;
    bStyle.notice = {
      text: { en: "Branding notice", ar: "ملاحظة هوية" },
      when: {
        op: "and",
        rules: [
          { op: "eq", field: "b_identity", value: bIdentity.options![0]!.value },
          { op: "has", field: "b_style", value: bStyle.options![0]!.value },
          { op: "eq", field: "service", value: "business" },
        ],
      },
    };

    // A. Duplicate single question -> self-reference inside notice.when gets new question + option IDs
    const dupQ = duplicateQuestion(adapted, "b_project");
    expect(dupQ).not.toBeNull();
    if (dupQ) {
      const copiedOpt = dupQ.question.options![0]!.value;
      expect(dupQ.question.id).not.toBe("b_project");
      expect(copiedOpt).not.toBe(bProjectOpt);
      expect(dupQ.question.notice?.when).toEqual({
        op: "and",
        rules: [
          { op: "has", field: "b_audience", value: bAudienceOpt },
          { op: "eq", field: dupQ.question.id, value: copiedOpt },
          { op: "eq", field: "service", value: "business" },
        ],
      });
    }

    // B. Batch copy [b_project, b_audience] into ecommerce first step
    const batchCopy = copyQuestionsToStep(
      adapted,
      ["b_project", "b_audience"], // Intentionally reversed to ensure order normalization (b_audience before b_project)!
      { serviceId: "ecommerce", stepId: ecomFlow.steps[0]!.stepId },
    );
    expect(batchCopy).not.toBeNull();
    if (!batchCopy) return;
    const copiedProject = batchCopy.questions.find((q) => q.label.en === bProject.label.en)!;
    const copiedAudience = batchCopy.questions.find((q) => q.label.en === bAudience.label.en)!;
    const copiedProjOpt = copiedProject.options![0]!.value;
    const copiedAudOpt = copiedAudience.options![0]!.value;

    expect(copiedProject.id).not.toBe("b_project");
    expect(copiedAudience.id).not.toBe("b_audience");
    expect(copiedProject.notice?.when).toEqual({
      op: "and",
      rules: [
        { op: "has", field: copiedAudience.id, value: copiedAudOpt },
        { op: "eq", field: copiedProject.id, value: copiedProjOpt },
        { op: "eq", field: "service", value: "business" },
      ],
    });

    // Source edits do not affect copied notices, and runtime noticeVisible responds to copied answers!
    copiedProject.notice!.when = {
      op: "and",
      rules: [
        { op: "has", field: copiedAudience.id, value: copiedAudOpt },
        { op: "eq", field: copiedProject.id, value: copiedProjOpt },
      ],
    };
    const origBeforeEdit = batchCopy.definition.questions.find((q) => q.id === "b_project")!;
    origBeforeEdit.notice!.text.en = "Mutated source text";
    const rtAfterSourceEdit = projectToRuntime(batchCopy.definition);
    const copiedRuntimeQ = rtAfterSourceEdit.questions.find((q) => q.id === copiedProject.id)!;
    expect(copiedRuntimeQ.notice?.text.en).toBe("Notice from business");
    expect(
      noticeVisible(copiedRuntimeQ, {
        service: "ecommerce",
        [copiedAudience.id]: [copiedAudOpt],
        [copiedProject.id]: copiedProjOpt,
      }),
    ).toBe(true);
    expect(
      noticeVisible(copiedRuntimeQ, {
        service: "ecommerce",
        b_audience: [bAudienceOpt],
        b_project: bProjectOpt,
      }),
    ).toBe(false);

    // C. Shared-content conversion (ensureServiceOwned) remaps notice.when to per-service copies
    const shared = structuredClone(questionnaireSeed);
    const sharedStep = shared.steps.find((s) => s.id === shared.flows[0]!.steps[1]!.stepId)!;
    const targetSharedFlow = shared.flows.find((f) => f.serviceId === "ecommerce")!;
    // Share b_branding (steps[1]: b_identity + b_style) between business and ecommerce
    const bizSecondStep = shared.flows[0]!.steps[1]!;
    const sharedIdentity = shared.questions.find((q) => q.id === "b_identity")!;
    const sharedStyle = shared.questions.find((q) => q.id === "b_style")!;
    sharedStyle.notice = {
      text: { en: "Shared notice", ar: "ملاحظة مشتركة" },
      when: {
        op: "and",
        rules: [
          { op: "eq", field: "b_identity", value: sharedIdentity.options![0]!.value },
          { op: "has", field: "b_style", value: sharedStyle.options![0]!.value },
        ],
      },
    };
    expect(sharedStep.role).toBe("middle");
    targetSharedFlow.steps.push(structuredClone(bizSecondStep));

    const owned = ensureServiceOwned(shared);
    expect(owned.changed).toBe(true);
    expect(owned.remappedNotices).toBeGreaterThanOrEqual(1);
    const ecomStylePlacement = owned.definition.flows
      .find((f) => f.serviceId === "ecommerce")!
      .steps.flatMap((s) => s.questions)
      .find((item) => item.questionId !== "b_style" && owned.definition.questions.find((q) => q.id === item.questionId)?.label.en === sharedStyle.label.en);
    const ecomStyleQ = owned.definition.questions.find((q) => q.id === ecomStylePlacement?.questionId)!;
    const ecomIdentityQ = owned.definition.questions.find(
      (q) => q.id !== "b_identity" && q.id !== "e_identity" && q.label.en === sharedIdentity.label.en,
    )!;
    expect(ecomStyleQ.notice?.when).toEqual({
      op: "and",
      rules: [
        { op: "eq", field: ecomIdentityQ.id, value: ecomIdentityQ.options![0]!.value },
        { op: "has", field: ecomStyleQ.id, value: ecomStyleQ.options![0]!.value },
      ],
    });

    // D. Duplicate step remaps notices within step (both steps[0] b_project and steps[1] b_style)
    const dupStepRes = duplicateStep(adapted, { serviceId: "business", stepId: bizFlow.steps[1]!.stepId }, "business");
    expect(dupStepRes).not.toBeNull();
    if (dupStepRes) {
      const updatedBizFlow = dupStepRes.flows.find((f) => f.serviceId === "business")!;
      const lastStep = updatedBizFlow.steps[updatedBizFlow.steps.length - 1]!;
      const dupStepStyle = dupStepRes.questions.find(
        (q) => lastStep.questions.some((item) => item.questionId === q.id) && q.label.en === bStyle.label.en,
      )!;
      const dupStepIdentity = dupStepRes.questions.find(
        (q) => lastStep.questions.some((item) => item.questionId === q.id) && q.label.en === bIdentity.label.en,
      )!;
      expect(dupStepStyle.notice?.when).toEqual({
        op: "and",
        rules: [
          { op: "eq", field: dupStepIdentity.id, value: dupStepIdentity.options![0]!.value },
          { op: "has", field: dupStepStyle.id, value: dupStepStyle.options![0]!.value },
          { op: "eq", field: "service", value: "business" },
        ],
      });
    }

    // E. Duplicate service (duplicateService + cloneService) remaps notice question IDs, option IDs, AND serviceId!
    for (const fn of [duplicateService, cloneService] as const) {
      const dupSvc = fn(adapted, "business");
      expect(dupSvc).not.toBeNull();
      if (!dupSvc) continue;
      const newSvc = dupSvc.services.find((s) => s.id !== "business" && s.id !== "ecommerce")!;
      const newFlow = dupSvc.flows.find((f) => f.serviceId === newSvc.id)!;
      const newQIds = new Set(newFlow.steps.flatMap((s) => s.questions.map((item) => item.questionId)));
      const newProj = dupSvc.questions.find((q) => newQIds.has(q.id) && q.label.en === bProject.label.en)!;
      const newAud = dupSvc.questions.find((q) => newQIds.has(q.id) && q.label.en === bAudience.label.en)!;
      expect(newProj.notice?.when).toEqual({
        op: "and",
        rules: [
          { op: "has", field: newAud.id, value: newAud.options![0]!.value },
          { op: "eq", field: newProj.id, value: newProj.options![0]!.value },
          { op: "eq", field: "service", value: newSvc.id },
        ],
      });
    }
  });

  it("requires explicit resolution for out-of-scope notice dependencies during copy and step duplication", () => {
    const adapted = structuredClone(questionnaireSeed);
    const bProj = adapted.questions.find((q) => q.id === "b_project")!;
    const bContent = adapted.questions.find((q) => q.id === "b_content_help")!;
    const eProj = adapted.questions.find((q) => q.id === "e_project")!;
    bContent.notice = {
      text: { en: "External dep notice", ar: "ملاحظة اعتماد" },
      when: { op: "eq", field: "b_project", value: bProj.options![0]!.value },
    };
    const ecomStep2 = adapted.flows.find((f) => f.serviceId === "ecommerce")!.steps[1]!;

    // Single copy without resolution returns unresolved (does not silently drop notice or leave cross-service ref)
    const issues = analyzeCopyDependencies(adapted, ["b_content_help"], {
      serviceId: "ecommerce",
      stepId: ecomStep2.stepId,
    });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({
      dependentQuestionId: "b_content_help",
      targetKind: "notice",
      referencedQuestionId: "b_project",
      canIncludePrerequisite: true,
    });
    expect(
      tryCopyQuestionsToStep(adapted, ["b_content_help"], {
        serviceId: "ecommerce",
        stepId: ecomStep2.stepId,
      }).kind,
    ).toBe("unresolved");
    expect(
      copyQuestionToStep(adapted, "b_content_help", {
        serviceId: "ecommerce",
        stepId: ecomStep2.stepId,
      }),
    ).toBeNull();

    // Resolution 1: include_prerequisites
    const withPrereq = tryCopyQuestionsToStep(
      adapted,
      ["b_content_help"],
      { serviceId: "ecommerce", stepId: ecomStep2.stepId },
      { resolution: { mode: "include_prerequisites" } },
    );
    expect(withPrereq.kind).toBe("ok");
    if (withPrereq.kind === "ok") {
      expect(withPrereq.questions).toHaveLength(2);
      const copiedProj = withPrereq.questions.find((q) => q.label.en === bProj.label.en)!;
      const copiedContent = withPrereq.questions.find((q) => q.label.en === bContent.label.en)!;
      expect(copiedContent.notice?.when).toEqual({
        op: "eq",
        field: copiedProj.id,
        value: copiedProj.options![0]!.value,
      });
      expect(validateQuestionnaireV2(withPrereq.definition)).toEqual([]);
    }

    // Resolution 2: explicit field + option map to destination earlier question (e_project)
    const withExplicit = tryCopyQuestionsToStep(
      adapted,
      ["b_content_help"],
      { serviceId: "ecommerce", stepId: ecomStep2.stepId },
      {
        resolution: {
          mode: "explicit",
          fieldRemap: {
            b_project: {
              targetQuestionId: "e_project",
              valueMap: { [bProj.options![0]!.value]: eProj.options![0]!.value },
            },
          },
        },
      },
    );
    expect(withExplicit.kind).toBe("ok");
    if (withExplicit.kind === "ok") {
      expect(withExplicit.questions[0]?.notice?.when).toEqual({
        op: "eq",
        field: "e_project",
        value: eProj.options![0]!.value,
      });
      expect(validateQuestionnaireV2(withExplicit.definition)).toEqual([]);
    }

    // Resolution 3: clear_unresolved strips conditional notice cleanly
    const cleared = tryCopyQuestionsToStep(
      adapted,
      ["b_content_help"],
      { serviceId: "ecommerce", stepId: ecomStep2.stepId },
      { resolution: { mode: "clear_unresolved" } },
    );
    expect(cleared.kind).toBe("ok");
    if (cleared.kind === "ok") {
      expect(cleared.questions[0]?.notice).toBeUndefined();
      expect(validateQuestionnaireV2(cleared.definition)).toEqual([]);
    }

    // Step duplication cross-step notice dependency (b_content_help sits in steps[2] b_content and references bizStep1Q in steps[0] b_company)
    const bizContentStepId = adapted.flows.find((f) => f.serviceId === "business")!.steps[2]!.stepId;
    const bizStep1Q = adapted.flows.find((f) => f.serviceId === "business")!.steps[0]!.questions[1]!.questionId;
    adapted.questions.find((q) => q.id === "b_content_help")!.notice = {
      text: { en: "Need goal", ar: "هدف" },
      when: { op: "eq", field: bizStep1Q, value: "yes" },
    };
    // Duplicating b_content to ecommerce hits unresolved external dependency on bizStep1Q (and b_pages/b_languages visibleWhen refs already inside same step or unresolved if external)
    const dupStepUnresolved = tryDuplicateStep(adapted, { serviceId: "business", stepId: bizContentStepId }, "ecommerce");
    expect(dupStepUnresolved.kind).toBe("unresolved");
    const dupStepResolved = tryDuplicateStep(
      adapted,
      { serviceId: "business", stepId: bizContentStepId },
      "ecommerce",
      { resolution: { mode: "clear_unresolved" } },
    );
    expect(dupStepResolved.kind).toBe("ok");
  });

  it("validates notice conditions structurally and enforces removal dependency checks", () => {
    const adapted = structuredClone(questionnaireSeed);
    const bProj = adapted.questions.find((q) => q.id === "b_project")!;
    const bContent = adapted.questions.find((q) => q.id === "b_content_help")!;
    const bOpt = bProj.options![0]!.value;

    bContent.notice = {
      text: { en: "Watch out", ar: "انتبه" },
      when: { op: "eq", field: "b_project", value: bOpt },
    };
    expect(validateQuestionnaireV2(adapted)).toEqual([]);

    // referencingQuestions detects notice condition references
    expect(referencingQuestions(adapted, "b_project", bOpt).some((q) => q.id === "b_content_help")).toBe(true);

    // removalImpact & removeQuestionFromDraft respect notice dependencies
    const impact = removalImpact(adapted, "b_project");
    expect(impact.noticeConditions.some((c) => c.questionId === "b_content_help")).toBe(true);
    expect(impact.conditions.some((c) => c.questionId === "b_content_help")).toBe(true);
    expect(
      removeQuestionFromDraft(adapted, "b_project", {
        clearConditions: false,
        removeRules: true,
        clearCompanyBindings: true,
      }),
    ).toBeNull();
    const removed = removeQuestionFromDraft(adapted, "b_project", {
      clearConditions: true,
      removeRules: true,
      clearCompanyBindings: true,
    });
    expect(removed).not.toBeNull();
    expect(removed?.questions.find((q) => q.id === "b_content_help")?.notice).toBeUndefined();

    // Validation catches cross-service reference, wrong operator, and missing option in notice.when
    const invalidRef = structuredClone(adapted);
    invalidRef.questions.find((q) => q.id === "b_content_help")!.notice = {
      text: { en: "Bad", ar: "خطأ" },
      when: { op: "has", field: "e_product_count", value: "missing_option" },
    };
    const vIssues = validateQuestionnaireV2(invalidRef);
    expect(vIssues.some((i) => i.includes("notice depends on") && i.includes("not the question itself or an earlier"))).toBe(true);
    expect(vIssues.some((i) => i.includes("notice uses an operator"))).toBe(true);
    expect(vIssues.some((i) => i.includes("notice depends on a missing answer"))).toBe(true);
  });
});
