import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublishError } from "../src/features/questionnaire/publish";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import { parseQuestionnaireV2, type QuestionnaireV2 } from "../src/features/questionnaire/v2";

function issuesOf(input: unknown): string[] {
  try {
    parseQuestionnaireV2(input);
  } catch (error) {
    if (error instanceof PublishError) return error.issues;
    throw error;
  }
  return [];
}

function draft(): QuestionnaireV2 {
  return {
    schemaVersion: 2,
    id: "draft",
    serviceLabel: { en: "Service", ar: "الخدمة" },
    services: [
      {
        id: "business",
        slug: "business",
        label: { en: "Business", ar: "شركة" },
        description: { en: "Business", ar: "شركة" },
        active: true,
        order: 0,
      },
      {
        id: "ecommerce",
        slug: "ecommerce",
        label: { en: "Store", ar: "متجر" },
        description: { en: "Store", ar: "متجر" },
        active: true,
        order: 1,
      },
    ],
    steps: [
      { id: "start", title: { en: "Start", ar: "البداية" }, role: "initial", system: "service" },
      { id: "biz_step", title: { en: "Company", ar: "الشركة" }, role: "middle" },
      { id: "shop_step", title: { en: "Store", ar: "المتجر" }, role: "middle" },
      { id: "timeline", title: { en: "Timeline", ar: "الجدول الزمني" }, role: "terminal", system: "timeline" },
      { id: "contact", title: { en: "Contact", ar: "التواصل" }, role: "terminal", system: "contact" },
    ],
    questions: [
      {
        id: "service",
        type: "single_choice",
        required: true,
        label: { en: "Type", ar: "النوع" },
        options: [
          { value: "business", label: { en: "Business", ar: "شركة" } },
          { value: "ecommerce", label: { en: "Store", ar: "متجر" } },
        ],
      },
      {
        id: "b_name",
        type: "short_text",
        required: true,
        label: { en: "Company", ar: "الشركة" },
      },
      {
        id: "e_name",
        type: "short_text",
        required: true,
        label: { en: "Store", ar: "المتجر" },
      },
      {
        id: "launch_timeline",
        type: "single_choice",
        required: false,
        label: { en: "Timeline", ar: "الجدول" },
        options: [{ value: "flexible", label: { en: "Flexible", ar: "مرن" } }],
      },
      {
        id: "contact_name",
        type: "short_text",
        required: true,
        label: { en: "Name", ar: "الاسم" },
      },
      {
        id: "contact_email",
        type: "email",
        required: true,
        label: { en: "Email", ar: "البريد" },
      },
    ],
    sharedLayout: {
      initial: [{ stepId: "start", questions: [{ questionId: "service", visibleWhen: { op: "always" } }] }],
      terminal: [
        { stepId: "timeline", questions: [{ questionId: "launch_timeline", visibleWhen: { op: "always" } }] },
        {
          stepId: "contact",
          questions: [
            { questionId: "contact_name", visibleWhen: { op: "always" } },
            { questionId: "contact_email", visibleWhen: { op: "always" } },
          ],
        },
      ],
    },
    flows: [
      {
        serviceId: "business",
        steps: [{ stepId: "biz_step", questions: [{ questionId: "b_name", visibleWhen: { op: "always" } }] }],
      },
      {
        serviceId: "ecommerce",
        steps: [{ stepId: "shop_step", questions: [{ questionId: "e_name", visibleWhen: { op: "always" } }] }],
      },
    ],
    systemBindings: {
      serviceQuestionId: "service",
      contactNameQuestionId: "contact_name",
      contactEmailQuestionId: "contact_email",
      companyNameQuestionId: { business: "b_name", ecommerce: "e_name" },
    },
  };
}

describe("publisher rules", () => {
  it("accepts the questionnaire fixture", () => {
    expect(parseQuestionnaireV2(questionnaireSeed).id).toBe("effective-v2");
  });

  it("rejects colliding step, question, and option ids", () => {
    const steps = draft();
    steps.steps.push({ ...steps.steps[0]! });
    expect(issuesOf(steps)).toContain('Duplicate step id "start"');

    const questions = draft();
    questions.questions.push({ ...questions.questions[0]! });
    expect(issuesOf(questions)).toContain('Duplicate question id "service"');

    const options = draft();
    options.questions[0]!.options?.push({
      value: "business",
      label: { en: "Again", ar: "مرة أخرى" },
    });
    expect(issuesOf(options)).toContain('Duplicate option "business" on question "service"');
  });

  it("rejects a missing translation", () => {
    const definition = draft();
    definition.questions[0]!.label.ar = " ";
    expect(issuesOf(definition)).toContain('Question "service" is missing a translation');
  });

  it("rejects a circular visibility rule and a later-question dependency", () => {
    const circular = draft();
    circular.sharedLayout.initial[0]!.questions[0]!.visibleWhen = { op: "eq", field: "contact_name", value: "Ada" };
    circular.sharedLayout.terminal[1]!.questions[0]!.visibleWhen = { op: "eq", field: "service", value: "business" };
    expect(issuesOf(circular).some((issue) => issue.includes("not earlier in"))).toBe(true);

    const forward = draft();
    forward.sharedLayout.initial[0]!.questions[0]!.visibleWhen = { op: "eq", field: "contact_name", value: "Ada" };
    expect(issuesOf(forward)).toContain(
      'Question "service" depends on "contact_name", which is not earlier in "shared"',
    );
  });
});

function loadLocalEnv() {
  const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of file.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator);
    if (!process.env[key]) process.env[key] = trimmed.slice(separator + 1);
  }
}

describe("publication pointer", () => {
  const created: string[] = [];
  let previous: string | null = null;

  beforeAll(async () => {
    loadLocalEnv();
    const { loadPublishedQuestionnaire } = await import("../src/server/questionnaire/publish");
    previous = (await loadPublishedQuestionnaire())?.versionId ?? null;
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { questionnairePublication, questionnaireVersion } = await import("../src/server/db/schema");
    if (previous) {
      await db
        .update(questionnairePublication)
        .set({ versionId: previous, updatedAt: new Date() })
        .where(eq(questionnairePublication.id, "current"));
    } else {
      await db.delete(questionnairePublication).where(eq(questionnairePublication.id, "current"));
    }
    if (created.length > 0) {
      await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, created));
    }
  });

  it("stores each publish and points new visits at the latest version", async () => {
    const { loadPublishedQuestionnaire, publishQuestionnaire } = await import(
      "../src/server/questionnaire/publish"
    );
    const { db } = await import("../src/server/db");
    const { questionnaireVersion } = await import("../src/server/db/schema");

    const first = await publishQuestionnaire(questionnaireSeed, "publisher-test");
    const second = await publishQuestionnaire(questionnaireSeed, "publisher-test");
    created.push(first.versionId, second.versionId);

    const current = await loadPublishedQuestionnaire();
    expect(current?.versionId).toBe(second.versionId);
    expect(current?.definition.questions.length).toBe(questionnaireSeed.questions.length);

    const rows = await db
      .select({ id: questionnaireVersion.id })
      .from(questionnaireVersion)
      .where(inArray(questionnaireVersion.id, created));
    expect(rows).toHaveLength(2);

    await expect(publishQuestionnaire({ id: "broken" })).rejects.toBeInstanceOf(PublishError);
    expect((await loadPublishedQuestionnaire())?.versionId).toBe(second.versionId);
  });
});
