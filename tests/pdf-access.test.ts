import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import { boundedPreviewAnswers } from "../src/server/pdf/preview-input";
import { POST as previewPdf } from "../src/app/api/questionnaire-pdf/route";

describe("questionnaire PDF access", () => {
  const attemptIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { attempt, authRateLimit, downloadGrant, submission } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(downloadGrant).where(inArray(downloadGrant.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (attemptIds.length > 0) await db.delete(attempt).where(inArray(attempt.id, attemptIds));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "public:%"));
  });

  it("rejects anonymous and oversized preview requests", async () => {
    const anonymous = await previewPdf(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ locale: "en", versionId: "x", answers: {} }),
      }),
    );
    expect(anonymous.status).toBe(401);
    const oversized = await previewPdf(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: { "content-type": "application/json", "Questionnaire-Attempt": "secret", "content-length": "120000" },
        body: JSON.stringify({ locale: "en", versionId: "x", answers: { b_description: "x".repeat(120_000) } }),
      }),
    );
    expect(oversized.status).toBe(413);
    expect(boundedPreviewAnswers(questionnaireSeed, { service: 12 })).toBeNull();
    expect(boundedPreviewAnswers(questionnaireSeed, { service: "business" })?.service).toBe("business");
  });

  it("throttles public PDF requests and keeps the brief after a renderer failure", async () => {
    const { db } = await import("../src/server/db");
    const { attempt, downloadGrant, questionnairePublication, submission } = await import("../src/server/db/schema");
    const { issueCurrentAttempt } = await import("../src/server/questionnaire/attempt");
    const { allowPublicRequest } = await import("../src/server/questionnaire/public-limit");
    const { renderGrantedQuestionnaire } = await import("../src/server/pdf/granted-brief");
    const { loadGrantedBrief } = await import("../src/server/questionnaire/save");
    const issued = await issueCurrentAttempt();
    if (!issued) throw new Error("expected a published questionnaire");
    const [storedAttempt] = await db.select({ id: attempt.id }).from(attempt).where(eq(attempt.secretHash, (await import("../src/server/questionnaire/attempt")).attemptSecretHash(issued.secret)));
    if (storedAttempt) attemptIds.push(storedAttempt.id);

    const request = new Request("http://localhost/api/questionnaire-pdf", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.25", "Questionnaire-Attempt": issued.secret },
      body: JSON.stringify({ locale: "en", versionId: issued.versionId, answers: { service: "business" } }),
    });
    for (let count = 0; count < 8; count += 1) {
      expect(await allowPublicRequest(request, "pdf")).toBe(true);
    }
    const limited = await previewPdf(request);
    expect(limited.status).toBe(429);

    const [current] = await db.select({ versionId: questionnairePublication.versionId }).from(questionnairePublication).limit(1);
    if (!current) throw new Error("expected a published questionnaire");
    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const now = new Date();
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { service: "business" },
      stage: "New Discovery",
      createdAt: now,
    });
    const grant = `grant-${randomUUID()}`;
    const { attemptSecretHash } = await import("../src/server/questionnaire/attempt");
    await db.insert(downloadGrant).values({
      id: randomUUID(),
      submissionId,
      secretHash: attemptSecretHash(grant),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: now,
    });
    const failed = await renderGrantedQuestionnaire(grant, { async render() { throw new Error("chromium failed"); } });
    expect(failed.kind).toBe("failed");
    expect((await loadGrantedBrief(grant))?.publicReference).toBeTruthy();
    const retried = await renderGrantedQuestionnaire(grant, { async render() { return Uint8Array.from([37, 80, 68, 70]); } });
    expect(retried.kind).toBe("ok");
    if (retried.kind === "ok") expect(retried.pdf[0]).toBe(37);
    expect((await loadGrantedBrief(grant))?.publicReference).toBeTruthy();
  });
});
