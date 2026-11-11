import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Definition } from "../../features/questionnaire/types.ts";
import { db } from "../db/index.ts";
import { attempt } from "../db/schema.ts";
import { loadPublishedQuestionnaire, loadQuestionnaireVersion } from "./publish.ts";
import { resolvePublicServiceSlug } from "./service-slugs.ts";

export const ATTEMPT_LIFETIME_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_SECRET_LENGTH = 128;

export function attemptSecretHash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

async function definitionFor(versionId: string): Promise<Definition | null> {
  return loadQuestionnaireVersion(versionId);
}

export async function issueCurrentAttempt(options?: { serviceSlug?: string }) {
  let versionId: string;
  let definition: Definition;
  let lockedServiceId: string | null = null;

  if (options?.serviceSlug !== undefined) {
    const resolved = await resolvePublicServiceSlug(options.serviceSlug);
    if (resolved.kind !== "active") return null;
    versionId = resolved.versionId;
    definition = resolved.definition;
    lockedServiceId = resolved.service.id;
  } else {
    const published = await loadPublishedQuestionnaire();
    if (!published) return null;
    versionId = published.versionId;
    definition = published.definition;
  }

  const secret = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ATTEMPT_LIFETIME_MS);
  await db.insert(attempt).values({
    id: randomUUID(),
    secretHash: attemptSecretHash(secret),
    versionId,
    lockedServiceId,
    expiresAt,
    createdAt: now,
  });

  return {
    secret,
    versionId,
    lockedServiceId,
    expiresAt: expiresAt.toISOString(),
    definition,
  };
}

export async function resumeAttempt(secret: string) {
  if (secret.length === 0 || secret.length > MAX_SECRET_LENGTH) return null;
  const [row] = await db
    .select({
      versionId: attempt.versionId,
      lockedServiceId: attempt.lockedServiceId,
      expiresAt: attempt.expiresAt,
    })
    .from(attempt)
    .where(eq(attempt.secretHash, attemptSecretHash(secret)))
    .limit(1);

  if (!row || asDate(row.expiresAt).getTime() <= Date.now()) return null;
  const definition = await definitionFor(row.versionId);
  if (!definition) return null;
  if (row.lockedServiceId && !definition.steps.some((step) => step.flow === row.lockedServiceId)) {
    return null;
  }
  return {
    versionId: row.versionId,
    lockedServiceId: row.lockedServiceId ?? null,
    definition,
  };
}
