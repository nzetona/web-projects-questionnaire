import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PublishError, validateDefinition } from "../src/features/questionnaire/publish";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import type { Definition } from "../src/features/questionnaire/types";

function issuesOf(input: unknown): string[] {
  try {
    validateDefinition(input);
  } catch (error) {
    if (error instanceof PublishError) return error.issues;
    throw error;
  }
  return [];
}

function draft(): Definition {
  return {
    id: "draft",
    steps: [
      { id: "start", title: { en: "Start", ar: "البداية" }, flow: "first" },
      { id: "end", title: { en: "End", ar: "النهاية" }, flow: "last" },
    ],
    questions: [
      {
        id: "service",
        stepId: "start",
        type: "single_choice",
        required: true,
        visibleWhen: { op: "always" },
        label: { en: "Type", ar: "النوع" },
        options: [
          { value: "business", label: { en: "Business", ar: "شركة" } },
          { value: "ecommerce", label: { en: "Store", ar: "متجر" } },
        ],
      },
      {
        id: "contact_name",
        stepId: "end",
        type: "short_text",
        required: true,
        visibleWhen: { op: "eq", field: "service", value: "business" },
        label: { en: "Name", ar: "الاسم" },
      },
    ],
  };
}

describe("publisher rules", () => {
  it("accepts the questionnaire fixture", () => {
    expect(validateDefinition(questionnaireSeed).id).toBe("fixture-v1");
  });

  it("rejects colliding step, question, and option ids", () => {
    const steps = draft();
    steps.steps.push({ ...steps.steps[0] });
    expect(issuesOf(steps)).toContain('Duplicate step id "start"');

    const questions = draft();
    questions.questions.push({ ...questions.questions[0] });
    expect(issuesOf(questions)).toContain('Duplicate question id "service"');

    const options = draft();
    options.questions[0].options?.push({
      value: "business",
      label: { en: "Again", ar: "مرة أخرى" },
    });
    expect(issuesOf(options)).toContain('Duplicate option "business" on question "service"');
  });

  it("rejects a missing translation", () => {
    const definition = draft();
    definition.questions[0].label.ar = " ";
    expect(issuesOf(definition).some((issue) => issue.includes("Missing Arabic translation"))).toBe(
      true,
    );
  });

  it("rejects a circular visibility rule and a later-question dependency", () => {
    const circular = draft();
    circular.questions[0].visibleWhen = { op: "eq", field: "contact_name", value: "Ada" };
    circular.questions[1].visibleWhen = { op: "eq", field: "service", value: "business" };
    expect(issuesOf(circular).some((issue) => issue.startsWith("Circular rule among"))).toBe(true);

    const forward = draft();
    forward.questions[0].visibleWhen = { op: "eq", field: "contact_name", value: "Ada" };
    expect(issuesOf(forward)).toContain(
      'Question "service" visibility depends on "contact_name", which is not an earlier question',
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
