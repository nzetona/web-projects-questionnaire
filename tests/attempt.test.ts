import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { questionnaireSeed } from "../src/features/questionnaire/seed";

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

describe("attempt credentials", () => {
  const attemptIds: string[] = [];
  const versionIds: string[] = [];
  let previous: string | null = null;

  beforeAll(async () => {
    loadLocalEnv();
    const { loadPublishedQuestionnaire } = await import("../src/server/questionnaire/publish");
    previous = (await loadPublishedQuestionnaire())?.versionId ?? null;
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { attempt, questionnairePublication, questionnaireVersion } = await import(
      "../src/server/db/schema"
    );
    if (attemptIds.length > 0) {
      await db.delete(attempt).where(inArray(attempt.id, attemptIds));
    }
    if (previous) {
      await db
        .update(questionnairePublication)
        .set({ versionId: previous, updatedAt: new Date() })
        .where(eq(questionnairePublication.id, "current"));
    }
    if (versionIds.length > 0) {
      await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, versionIds));
    }
  });

  it("stores only the hash and keeps a tab bound to the version it opened", async () => {
    const { attemptSecretHash, issueCurrentAttempt, resumeAttempt } = await import(
      "../src/server/questionnaire/attempt"
    );
    const { db } = await import("../src/server/db");
    const { attempt } = await import("../src/server/db/schema");
    const { publishQuestionnaire } = await import("../src/server/questionnaire/publish");

    const first = await issueCurrentAttempt();
    expect(first).not.toBeNull();
    if (!first) return;

    const [row] = await db
      .select()
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(first.secret)))
      .limit(1);
    expect(row?.secretHash).toBe(attemptSecretHash(first.secret));
    expect(row?.secretHash).not.toBe(first.secret);
    expect(row?.versionId).toBe(first.versionId);
    expect(row?.payloadDigest).toBeNull();
    expect(row?.submissionId).toBeNull();
    if (row) attemptIds.push(row.id);

    const published = await publishQuestionnaire(questionnaireSeed, "attempt-test");
    versionIds.push(published.versionId);

    const resumed = await resumeAttempt(first.secret);
    expect(resumed?.versionId).toBe(first.versionId);

    const second = await issueCurrentAttempt();
    expect(second?.versionId).toBe(published.versionId);
    expect(second?.secret).not.toBe(first.secret);
    if (second) {
      const [secondRow] = await db
        .select({ id: attempt.id })
        .from(attempt)
        .where(eq(attempt.secretHash, attemptSecretHash(second.secret)))
        .limit(1);
      if (secondRow) attemptIds.push(secondRow.id);
    }

    const expiredSecret = `expired-${randomUUID()}`;
    const expiredId = randomUUID();
    attemptIds.push(expiredId);
    await db.insert(attempt).values({
      id: expiredId,
      secretHash: attemptSecretHash(expiredSecret),
      versionId: first.versionId,
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(),
    });
    expect(await resumeAttempt(expiredSecret)).toBeNull();
    expect(await resumeAttempt("missing-secret")).toBeNull();
  });
});
