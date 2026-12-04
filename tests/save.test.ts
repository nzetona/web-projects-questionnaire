import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { runtimeSeed } from "../src/features/questionnaire/seed";
import { validateAnswers } from "../src/features/questionnaire/validate";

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

const ecommerce = {
  service: "ecommerce",
  e_name: "Shop",
  e_sell: "Coffee",
  e_project: "new",
  contact_name: "Ada",
  contact_email: "ada@example.com",
};

describe("saving a brief", () => {
  const attemptIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { attempt, downloadGrant, emailJob, submission } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(downloadGrant).where(inArray(downloadGrant.submissionId, submissionIds));
    }
    if (attemptIds.length > 0) {
      await db.delete(attempt).where(inArray(attempt.id, attemptIds));
    }
    if (submissionIds.length > 0) {
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
  });

  it("saves one brief, repeats the same receipt, and leaves an invalid attempt unused", async () => {
    loadLocalEnv();
    expect(validateAnswers(runtimeSeed, ecommerce)).toEqual([]);
    const { attemptSecretHash, issueCurrentAttempt } = await import("../src/server/questionnaire/attempt");
    const { loadGrantedBrief, saveAttempt } = await import("../src/server/questionnaire/save");
    const { db } = await import("../src/server/db");
    const { attempt, downloadGrant, submission } = await import("../src/server/db/schema");

    const issued = await issueCurrentAttempt();
    if (!issued) throw new Error("expected an attempt");
    const [attemptRow] = await db
      .select({ id: attempt.id })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(issued.secret)))
      .limit(1);
    if (!attemptRow) throw new Error("expected the attempt row");
    attemptIds.push(attemptRow.id);

    const invalid = await saveAttempt(issued.secret, "en", { service: "business" });
    expect(invalid.kind).toBe("invalid");
    const [unused] = await db.select().from(attempt).where(eq(attempt.id, attemptRow.id)).limit(1);
    expect(unused?.submissionId).toBeNull();
    expect(unused?.payloadDigest).toBeNull();

    const [first, second] = await Promise.all([
      saveAttempt(issued.secret, "en", business),
      saveAttempt(issued.secret, "en", business),
    ]);
    expect(first.kind).toBe("saved");
    expect(second.kind).toBe("saved");
    if (first.kind !== "saved" || second.kind !== "saved") return;
    expect(second.publicReference).toBe(first.publicReference);
    expect(second.grant).not.toBe(first.grant);
    expect(first.publicReference).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{16}$/);

    const rows = await db
      .select()
      .from(submission)
      .where(eq(submission.publicReference, first.publicReference));
    expect(rows).toHaveLength(1);
    const saved = rows[0];
    if (!saved) throw new Error("expected a submission");
    submissionIds.push(saved.id);
    expect(saved.stage).toBe("New Discovery");
    expect(saved.locale).toBe("en");
    expect(saved.serviceId).toBe("business");
    expect(saved.answers).not.toHaveProperty("b_existing_url");
    expect(saved.answers).toMatchObject({ contact_email: "ada@example.com" });

    const grants = await db
      .select({ id: downloadGrant.id })
      .from(downloadGrant)
      .where(eq(downloadGrant.submissionId, saved.id));
    expect(grants).toHaveLength(2);
    expect(await loadGrantedBrief(first.publicReference)).toBeNull();
    expect((await loadGrantedBrief(first.grant))?.publicReference).toBe(first.publicReference);

    const conflict = await saveAttempt(issued.secret, "en", {
      ...business,
      contact_name: "Grace",
    });
    expect(conflict.kind).toBe("conflict");
    const afterConflict = await db
      .select({ id: submission.id })
      .from(submission)
      .where(eq(submission.publicReference, first.publicReference));
    expect(afterConflict).toHaveLength(1);

    const arabic = await issueCurrentAttempt();
    if (!arabic) throw new Error("expected an attempt");
    const [arabicAttempt] = await db
      .select({ id: attempt.id })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(arabic.secret)))
      .limit(1);
    if (arabicAttempt) attemptIds.push(arabicAttempt.id);
    const arabicSaved = await saveAttempt(arabic.secret, "ar", ecommerce);
    expect(arabicSaved.kind).toBe("saved");
    if (arabicSaved.kind !== "saved") return;
    const [arabicRow] = await db
      .select()
      .from(submission)
      .where(eq(submission.publicReference, arabicSaved.publicReference))
      .limit(1);
    if (arabicRow) submissionIds.push(arabicRow.id);
    expect(arabicRow?.locale).toBe("ar");
    expect(arabicRow?.serviceId).toBe("ecommerce");
  });

  it("queues customer receipt and optional team notification emails on fresh submission only", async () => {
    loadLocalEnv();
    const { attemptSecretHash, issueCurrentAttempt } = await import("../src/server/questionnaire/attempt");
    const { saveAttempt } = await import("../src/server/questionnaire/save");
    const { db } = await import("../src/server/db");
    const { attempt, emailJob, submission } = await import("../src/server/db/schema");

    const prevMode = process.env.EMAIL_MODE;
    const prevNotify = process.env.TEAM_NOTIFY_EMAIL;

    try {
      process.env.EMAIL_MODE = "mailpit";
      process.env.TEAM_NOTIFY_EMAIL = "Team@Example.com";

      const issued = await issueCurrentAttempt();
      if (!issued) throw new Error("expected an attempt");
      const [attemptRow] = await db
        .select({ id: attempt.id })
        .from(attempt)
        .where(eq(attempt.secretHash, attemptSecretHash(issued.secret)))
        .limit(1);
      if (attemptRow) attemptIds.push(attemptRow.id);

      const [first, second] = await Promise.all([
        saveAttempt(issued.secret, "en", business),
        saveAttempt(issued.secret, "en", business),
      ]);
      expect(first.kind).toBe("saved");
      expect(second.kind).toBe("saved");
      if (first.kind !== "saved" || second.kind !== "saved") return;
      expect([first.emailQueued, second.emailQueued].filter(Boolean)).toHaveLength(1);

      const [saved] = await db
        .select({ id: submission.id })
        .from(submission)
        .where(eq(submission.publicReference, first.publicReference))
        .limit(1);
      expect(saved?.id).toBeTruthy();
      if (!saved) return;
      submissionIds.push(saved.id);

      const jobs = await db.select().from(emailJob).where(eq(emailJob.submissionId, saved.id));
      expect(jobs).toHaveLength(2);
      expect(jobs).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            jobType: "brief_receipt",
            recipient: "ada@example.com",
            locale: "en",
            status: "queued",
            revisionId: null,
          }),
          expect.objectContaining({
            jobType: "brief_notification",
            recipient: "team@example.com",
            locale: "en",
            status: "queued",
            revisionId: null,
          }),
        ]),
      );
    } finally {
      if (prevMode === undefined) delete process.env.EMAIL_MODE;
      else process.env.EMAIL_MODE = prevMode;
      if (prevNotify === undefined) delete process.env.TEAM_NOTIFY_EMAIL;
      else process.env.TEAM_NOTIFY_EMAIL = prevNotify;
    }
  });
});
