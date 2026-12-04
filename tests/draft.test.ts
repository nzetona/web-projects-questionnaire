import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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

const business = {
  service: "business",
  b_name: "Acme",
  b_description: "Studio",
  b_audience: ["b2c"],
  b_project: "new",
  b_languages: ["en"],
  b_content_help: "no",
  contact_name: "Ada",
  contact_email: "Ada@Example.com",
  b_existing_url: "https://hidden.example",
};

describe("questionnaire draft", () => {
  const admin = { id: "draft-admin", role: "admin" as const };
  const staff = { id: "draft-staff", role: "staff" as const };
  const versionIds: string[] = [];
  const attemptIds: string[] = [];
  const submissionIds: string[] = [];
  let previousVersion: string | null = null;
  let previousDraft: {
    id: string;
    definition: unknown;
    revision: number;
    updatedAt: Date;
  } | null = null;

  beforeAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { questionnaireDraft, questionnairePublication } = await import("../src/server/db/schema");
    const [publication] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    previousVersion = publication?.versionId ?? null;
    const [draft] = await db.select().from(questionnaireDraft).where(eq(questionnaireDraft.id, "current")).limit(1);
    previousDraft = draft ?? null;
    if (draft) await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { attempt, downloadGrant, emailJob, questionnaireDraft, questionnairePublication, questionnaireVersion, submission } =
      await import("../src/server/db/schema");
    if (attemptIds.length > 0) await db.delete(attempt).where(inArray(attempt.id, attemptIds));
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(downloadGrant).where(inArray(downloadGrant.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (previousVersion) {
      await db
        .update(questionnairePublication)
        .set({ versionId: previousVersion, updatedAt: new Date() })
        .where(eq(questionnairePublication.id, "current"));
    }
    if (versionIds.length > 0) {
      await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, versionIds));
    }
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    if (previousDraft) await db.insert(questionnaireDraft).values(previousDraft);
  });

  it("keeps one draft and rejects a stale save", async () => {
    const {
      cloneQuestionnaireDraft,
      discardQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");

    expect(await cloneQuestionnaireDraft(staff)).toMatchObject({ kind: "forbidden" });
    expect(await saveQuestionnaireDraft(staff, {}, 1)).toMatchObject({ kind: "forbidden" });
    expect(await publishQuestionnaireDraft(staff)).toMatchObject({ kind: "forbidden" });
    expect(await discardQuestionnaireDraft(staff)).toMatchObject({ kind: "forbidden" });

    const created = await cloneQuestionnaireDraft(admin);
    expect(created).toMatchObject({ kind: "ok", created: true, draft: { revision: 1 } });
    if (created.kind !== "ok") return;
    const again = await cloneQuestionnaireDraft(admin);
    expect(again).toMatchObject({ kind: "ok", created: false, draft: { revision: 1 } });

    const renamed = structuredClone(created.draft.definition);
    renamed.questions[0] = {
      ...renamed.questions[0],
      label: { ...renamed.questions[0].label, en: "Edited website type" },
    };
    const saved = await saveQuestionnaireDraft(admin, renamed, 1);
    expect(saved).toMatchObject({ kind: "ok", revision: 2 });

    const stale = structuredClone(created.draft.definition);
    expect(await saveQuestionnaireDraft(admin, stale, 1)).toMatchObject({ kind: "conflict" });
    const current = await loadQuestionnaireDraft(admin);
    expect(current).toMatchObject({ kind: "ok", draft: { revision: 2 } });
    if (current.kind === "ok") expect(current.draft.definition.questions[0]?.label.en).toBe("Edited website type");

    const broken = structuredClone(renamed);
    broken.questions[0] = { ...broken.questions[0], label: { ...broken.questions[0].label, ar: "" } };
    const invalid = await saveQuestionnaireDraft(admin, broken, 2);
    expect(invalid.kind).toBe("invalid");
    const unchanged = await loadQuestionnaireDraft(admin);
    if (unchanged.kind === "ok") {
      expect(unchanged.draft.revision).toBe(2);
      expect(unchanged.draft.definition.questions[0]?.label.en).toBe("Edited website type");
      expect(unchanged.draft.definition.questions[0]?.label.ar.length).toBeGreaterThan(0);
    }
  });

  it("lets a visitor finish the version they opened after a newer one is published", async () => {
    const { db } = await import("../src/server/db");
    const { attempt, questionnairePublication, submission } = await import("../src/server/db/schema");
    const { attemptSecretHash, issueCurrentAttempt } = await import("../src/server/questionnaire/attempt");
    const {
      cloneQuestionnaireDraft,
      discardQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { saveAttempt } = await import("../src/server/questionnaire/save");

    const preExisting = await loadQuestionnaireDraft(admin);
    if (preExisting.kind === "ok") {
      expect(await discardQuestionnaireDraft(admin)).toMatchObject({ kind: "conflict" });
      expect(await discardQuestionnaireDraft(admin, preExisting.draft.revision + 99)).toMatchObject({
        kind: "conflict",
      });
      expect(await discardQuestionnaireDraft(admin, preExisting.draft.revision)).toMatchObject({ kind: "ok" });
    }
    const opened = await issueCurrentAttempt();
    if (!opened) throw new Error("expected an attempt");
    const [openedRow] = await db
      .select({ id: attempt.id })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(opened.secret)))
      .limit(1);
    if (openedRow) attemptIds.push(openedRow.id);

    const created = await cloneQuestionnaireDraft(admin);
    if (created.kind !== "ok") throw new Error("expected a draft");
    const next = structuredClone(created.draft.definition);
    next.questions.push({
      id: "editor_note",
      type: "short_text",
      required: true,
      label: { en: "Editor note", ar: "ملاحظة المحرر" },
    });
    const contact = next.steps.find((step) => step.system === "contact");
    const placement = next.sharedLayout.terminal.find((step) => step.stepId === contact?.id);
    placement?.questions.push({ questionId: "editor_note", visibleWhen: { op: "always" } });
    const saved = await saveQuestionnaireDraft(admin, next, created.draft.revision);
    expect(saved).toMatchObject({ kind: "ok" });
    const published = await publishQuestionnaireDraft(admin, "Editor note", saved.kind === "ok" ? saved.revision : 0);
    expect(published.kind).toBe("ok");
    if (published.kind === "ok") versionIds.push(published.versionId);

    try {
      const oldSave = await saveAttempt(opened.secret, "en", business);
      expect(oldSave.kind).toBe("saved");
      if (oldSave.kind !== "saved") return;
      const [stored] = await db
        .select({ id: submission.id, versionId: submission.versionId })
        .from(submission)
        .where(eq(submission.publicReference, oldSave.publicReference))
        .limit(1);
      expect(stored?.versionId).toBe(opened.versionId);
      if (stored) submissionIds.push(stored.id);

      const fresh = await issueCurrentAttempt();
      if (!fresh) throw new Error("expected the new attempt");
      const [freshRow] = await db
        .select({ id: attempt.id })
        .from(attempt)
        .where(eq(attempt.secretHash, attemptSecretHash(fresh.secret)))
        .limit(1);
      if (freshRow) attemptIds.push(freshRow.id);
      expect(fresh.versionId).toBe(published.kind === "ok" ? published.versionId : "");
      expect((await saveAttempt(fresh.secret, "en", business)).kind).toBe("invalid");
    } finally {
      if (previousVersion) {
        await db
          .update(questionnairePublication)
          .set({ versionId: previousVersion, updatedAt: new Date() })
          .where(eq(questionnairePublication.id, "current"));
      }
    }
  });
});
