import { describe, expect, it } from "vitest";
import { applicableQuestions } from "../src/features/questionnaire/evaluate.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import { cloneService, projectToRuntime } from "../src/features/questionnaire/v2.ts";

const business = { service: "business", b_name: "Acme" };
const ecommerce = { service: "ecommerce", e_name: "Shop" };

describe("questionnaire definition v2", () => {
  it("projects separate service journeys cleanly to runtime", () => {
    const runtime = projectToRuntime(questionnaireSeed);
    const businessIds = applicableQuestions(runtime, business).map((question) => question.id);
    expect(businessIds).toContain("service");
    expect(businessIds).toContain("b_name");
    expect(businessIds).toContain("contact_email");
    expect(businessIds).not.toContain("e_name");
    expect(new Set(businessIds).size).toBe(businessIds.length);

    const shopIds = applicableQuestions(runtime, ecommerce).map((question) => question.id);
    expect(shopIds).toContain("service");
    expect(shopIds).toContain("e_name");
    expect(shopIds).toContain("contact_email");
    expect(shopIds).not.toContain("b_name");
    expect(new Set(shopIds).size).toBe(shopIds.length);
  });

  it("can still project a legacy shared placement before draft conversion", () => {
    const shared = structuredClone(questionnaireSeed);
    const source = shared.flows[0];
    const target = shared.flows[1];
    if (!source || !target) throw new Error("expected both flows");
    const questionId = source.steps[0]?.questions[1]?.questionId;
    if (!questionId) throw new Error("expected a movable question");
    target.steps[0]?.questions.push({ questionId, visibleWhen: { op: "always" } });
    const runtime = projectToRuntime(shared);
    const businessIds = applicableQuestions(runtime, business).map((question) => question.id);
    const shopIds = applicableQuestions(runtime, ecommerce).map((question) => question.id);
    expect(businessIds.filter((id) => id === questionId)).toHaveLength(1);
    expect(shopIds.filter((id) => id === questionId)).toHaveLength(1);
  });

  it("adds a third website type by cloning a flow", () => {
    const draft = structuredClone(questionnaireSeed);
    const sourceStep = draft.flows[0]?.steps[0];
    const first = sourceStep?.questions[0];
    const second = sourceStep?.questions[1];
    if (!sourceStep || !first || !second) throw new Error("expected a business step");
    second.visibleWhen = { op: "eq", field: first.questionId, value: "Acme" };
    draft.flows[1]?.steps[0]?.questions.push({ questionId: first.questionId, visibleWhen: { op: "always" } });
    const cloned = cloneService(draft, "business");
    const runtime = projectToRuntime(cloned, { includeInactive: true });
    const type = cloned.services.find((item) => item.label.en.startsWith("Copy of"));
    const copied = cloned.flows.find((flow) => flow.serviceId === type?.id)?.steps[0]?.questions ?? [];
    expect(type?.active).toBe(false);
    expect(copied.map((item) => item.questionId)).not.toContain(first.questionId);
    expect(copied[1]?.visibleWhen).toMatchObject({ op: "eq", value: "Acme" });
    if (copied[1]?.visibleWhen.op === "eq") expect(copied[1].visibleWhen.field).not.toBe(first.questionId);
    expect(runtime.questions.some((question) => question.id === "service")).toBe(true);
    const answers = { service: type?.id };
    const ids = applicableQuestions(runtime, answers).map((question) => question.id);
    expect(ids).toContain("contact_email");
    expect(ids).not.toContain(first.questionId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
