import { describe, expect, it } from "vitest";
import { applicableQuestions } from "../src/features/questionnaire/evaluate.ts";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import { adaptToV2, cloneService, projectToRuntime } from "../src/features/questionnaire/v2.ts";

const business = { service: "business", b_name: "Acme" };
const ecommerce = { service: "ecommerce", e_name: "Shop" };

describe("questionnaire definition v2", () => {
  it("keeps the approved journeys after adaptation", () => {
    const adapted = adaptToV2(questionnaireSeed);
    const runtime = projectToRuntime(adapted);
    const legacyBusiness = applicableQuestions(questionnaireSeed, business).map((question) => question.id);
    const nextBusiness = applicableQuestions(runtime, business).map((question) => question.id);
    expect(nextBusiness).toEqual(legacyBusiness);
    const legacyShop = applicableQuestions(questionnaireSeed, ecommerce).map((question) => question.id);
    const nextShop = applicableQuestions(runtime, ecommerce).map((question) => question.id);
    expect(nextShop).toEqual(legacyShop);
  });

  it("can still project a legacy shared placement before draft conversion", () => {
    const adapted = adaptToV2(questionnaireSeed);
    const source = adapted.flows[0];
    const target = adapted.flows[1];
    if (!source || !target) throw new Error("expected both flows");
    const questionId = source.steps[0]?.questions[1]?.questionId;
    if (!questionId) throw new Error("expected a movable question");
    target.steps[0]?.questions.push({ questionId, visibleWhen: { op: "always" } });
    const runtime = projectToRuntime(adapted);
    const businessIds = applicableQuestions(runtime, business).map((question) => question.id);
    const shopIds = applicableQuestions(runtime, ecommerce).map((question) => question.id);
    expect(businessIds.filter((id) => id === questionId)).toHaveLength(1);
    expect(shopIds.filter((id) => id === questionId)).toHaveLength(1);
  });

  it("adds a third website type by cloning a flow", () => {
    const adapted = adaptToV2(questionnaireSeed);
    const sourceStep = adapted.flows[0]?.steps[0];
    const first = sourceStep?.questions[0];
    const second = sourceStep?.questions[1];
    if (!sourceStep || !first || !second) throw new Error("expected a business step");
    second.visibleWhen = { op: "eq", field: first.questionId, value: "Acme" };
    adapted.flows[1]?.steps[0]?.questions.push({ questionId: first.questionId, visibleWhen: { op: "always" } });
    const cloned = cloneService(adapted, "business");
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
