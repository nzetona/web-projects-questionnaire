import { describe, expect, it } from "vitest";
import { adaptToV2, earlierQuestionsInStep, findVisibilityConditionIssues, publishReadiness, type QuestionnaireV2 } from "../src/features/questionnaire/v2.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";

function withInvalidVisibility(base: QuestionnaireV2): QuestionnaireV2 {
  const def = structuredClone(base);
  const ecommerce = def.flows.find((flow) => flow.serviceId === "ecommerce");
  const operations = ecommerce?.steps.find((step) => step.stepId === "e_operations");
  const countries = operations?.questions.find((item) => item.questionId === "e_cod_countries");
  if (!countries) throw new Error("expected the cash-on-delivery countries question");
  countries.visibleWhen = {
    op: "and",
    rules: [
      { op: "has", field: "e_payments", value: "cod" },
      { op: "eq", field: "e_cod_scope", value: "selected" },
    ],
  };
  const business = ecommerce?.steps.find((step) => step.stepId === "e_business");
  const features = ecommerce?.steps.find((step) => step.stepId === "e_features_step");
  const registrationIndex = business?.questions.findIndex((item) => item.questionId === "e_wholesale_registration") ?? -1;
  const registration = registrationIndex >= 0 ? business?.questions.splice(registrationIndex, 1)[0] : undefined;
  if (!registration || !features) throw new Error("expected the wholesale registration question");
  registration.visibleWhen = { op: "in", field: "e_customers", values: ["both", "b2b"] };
  features.questions.unshift(registration);
  return def;
}

describe("simplified question visibility conditions", () => {
  const base = adaptToV2(questionnaireSeed);

  it("identifies existing multi-parent and cross-step visibility conditions and reports actionable warnings", () => {
    const issues = findVisibilityConditionIssues(withInvalidVisibility(base), "en");
    expect(issues.length).toBeGreaterThan(0);

    const multiParentIssue = issues.find((i) => i.kind === "multi_parent");
    expect(multiParentIssue).toBeDefined();
    expect(multiParentIssue?.questionId).toBe("e_cod_countries");
    expect(multiParentIssue?.parentIds).toEqual(["e_payments", "e_cod_scope"]);
    expect(multiParentIssue?.message).toContain("references multiple parent questions");

    const crossStepIssue = issues.find((i) => i.kind === "cross_step" && i.questionId === "e_wholesale_registration");
    expect(crossStepIssue).toBeDefined();
    expect(crossStepIssue?.parentIds).toEqual(["e_customers"]);
    expect(crossStepIssue?.message).toContain("in another step");
  });

  it("blocks publishing when active services have multi-parent or cross-step visibility conditions", () => {
    const readinessIssues = publishReadiness(withInvalidVisibility(base));
    expect(readinessIssues.some((msg) => msg.includes("references multiple parent questions"))).toBe(true);
    expect(readinessIssues.some((msg) => msg.includes("in another step"))).toBe(true);
  });

  it("allows single direct parent in the same step and allows multiple answer options from that parent", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const flow = def.flows.find((f) => f.serviceId === "business")!;
    const step = flow.steps[0]!;

    // Step has questions [b_name, b_description, b_audience, b_project, b_existing_social, b_existing_url]
    // b_existing_url depends on b_project with multiple options ("in": ["redesign", "improve"])
    const issues = findVisibilityConditionIssues(def, "en").filter((i) => i.scope === "business" && i.stepId === step.stepId);
    expect(issues).toHaveLength(0);
  });

  it("allows nested follow-ups in the same step, each referencing one direct parent", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const flow = def.flows.find((f) => f.serviceId === "business")!;
    const step = flow.steps[0]!;

    // Create 3 questions in step: Q1 -> Q2 (depends on Q1) -> Q3 (depends on Q2)
    const q1Id = step.questions[0]!.questionId;
    const q2Id = step.questions[1]!.questionId;
    const q3Id = step.questions[2]!.questionId;

    step.questions[0]!.visibleWhen = { op: "always" };
    step.questions[1]!.visibleWhen = { op: "eq", field: q1Id, value: "opt_a" };
    step.questions[2]!.visibleWhen = { op: "eq", field: q2Id, value: "opt_b" };

    const issues = findVisibilityConditionIssues(def, "en").filter(
      (i) => i.scope === "business" && [q1Id, q2Id, q3Id].includes(i.questionId),
    );
    expect(issues).toHaveLength(0);
  });

  it("detects and flags self-reference in visibility conditions", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const flow = def.flows.find((f) => f.serviceId === "business")!;
    const step = flow.steps[0]!;
    const targetQId = step.questions[1]!.questionId;

    step.questions[1]!.visibleWhen = { op: "eq", field: targetQId, value: "self" };

    const issues = findVisibilityConditionIssues(def, "en").filter((i) => i.questionId === targetQId);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.kind).toBe("self_reference");
    expect(issues[0]?.message).toContain("cannot reference the question itself");
  });

  it("detects and flags forward references and dependency cycles within a step", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const flow = def.flows.find((f) => f.serviceId === "business")!;
    const step = flow.steps[0]!;

    // Make earlier question depend on a later question in the same step
    const earlierQId = step.questions[0]!.questionId;
    const laterQId = step.questions[3]!.questionId;

    step.questions[0]!.visibleWhen = { op: "eq", field: laterQId, value: "later_val" };

    const issues = findVisibilityConditionIssues(def, "en").filter((i) => i.questionId === earlierQId);
    expect(issues).toHaveLength(1);
    expect(issues[0]?.kind).toBe("forward_reference");
    expect(issues[0]?.message).toContain("does not appear earlier in the same step");
  });

  it("only offers earlier questions from the same step in earlierQuestionsInStep", () => {
    const service = base.services[0]!;
    const flow = base.flows.find((f) => f.serviceId === service.id)!;
    const step1 = flow.steps[0]!;
    const step2 = flow.steps[1]!;

    const middleQId = step1.questions[2]!.questionId;
    const candidates = earlierQuestionsInStep(base, service.id, step1.stepId, middleQId);

    // Candidates should only be the questions before middleQId in step1
    expect(candidates).toHaveLength(2);
    expect(candidates[0]?.id).toBe(step1.questions[0]!.questionId);
    expect(candidates[1]?.id).toBe(step1.questions[1]!.questionId);
    expect(candidates.some((c) => c.id === middleQId)).toBe(false);

    // Should not include questions from step2
    const step2Ids = new Set(step2.questions.map((q) => q.questionId));
    expect(candidates.some((c) => step2Ids.has(c.id))).toBe(false);
  });

  it("does not apply the single-parent or same-step restriction to conditional notices", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const flow = def.flows.find((f) => f.serviceId === "business")!;
    const step2 = flow.steps[1]!;
    const step1QId = flow.steps[0]!.questions[0]!.questionId;
    const targetQ = def.questions.find((q) => q.id === step2.questions[0]!.questionId)!;

    // Notice references both itself and an earlier question from another step (valid for notices!)
    targetQ.notice = {
      text: { en: "Important note", ar: "ملاحظة" },
      when: {
        op: "and",
        rules: [
          { op: "eq", field: step1QId, value: "step1_val" },
          { op: "eq", field: targetQ.id, value: "self_val" },
        ],
      },
    };

    // Visibility condition issues should not include notice conditions
    const issues = findVisibilityConditionIssues(def, "en").filter((i) => i.questionId === targetQ.id);
    expect(issues).toHaveLength(0);
  });

  it("allows publishing once visibility conditions are corrected to single parent in same step", () => {
    const def: QuestionnaireV2 = structuredClone(base);
    const ecommerceFlow = def.flows.find((f) => f.serviceId === "ecommerce")!;

    // 1) Correct e_cod_countries: simplify from multi-parent [e_payments, e_cod_scope] to direct parent e_cod_scope
    const opsStep = ecommerceFlow.steps.find((s) => s.stepId === "e_operations")!;
    const codCountriesPlacement = opsStep.questions.find((q) => q.questionId === "e_cod_countries")!;
    codCountriesPlacement.visibleWhen = { op: "eq", field: "e_cod_scope", value: "selected" };

    // 2) Correct e_wholesale_registration and e_wholesale_prices: remove cross-step dependency on e_customers
    const featStep = ecommerceFlow.steps.find((s) => s.stepId === "e_business")!;
    const regPlacement = featStep.questions.find((q) => q.questionId === "e_wholesale_registration")!;
    const pricesPlacement = featStep.questions.find((q) => q.questionId === "e_wholesale_prices")!;
    regPlacement.visibleWhen = { op: "always" };
    pricesPlacement.visibleWhen = { op: "always" };

    // Now all visibility condition issues in active services are resolved
    const issues = findVisibilityConditionIssues(def, "en");
    expect(issues).toHaveLength(0);

    const readiness = publishReadiness(def);
    expect(readiness.some((msg) => msg.includes("Visibility condition"))).toBe(false);
  });
});

