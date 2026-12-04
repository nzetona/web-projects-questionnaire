import { createHash, randomBytes, randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { customAlphabet } from "nanoid";
import { prepareSubmission } from "../../features/questionnaire/canonical.ts";
import { typeSelector } from "../../features/questionnaire/evaluate.ts";
import type { Answers, Locale } from "../../features/questionnaire/types.ts";
import type { FieldError } from "../../features/questionnaire/validate.ts";
import { briefFields, projectToRuntime } from "../../features/questionnaire/v2.ts";
import { db } from "../db/index.ts";
import { attempt, downloadGrant, emailJob, submission } from "../db/schema.ts";
import { canQueueEmail, currentEmailMode, teamNotifyEmail } from "../email/mode.ts";
import { attemptSecretHash, ATTEMPT_LIFETIME_MS } from "./attempt.ts";
import { generateProjectEstimate } from "../estimates/generate.ts";
import { loadQuestionnaireVersion, loadVersionSource } from "./publish.ts";

const publicReference = customAlphabet("23456789ABCDEFGHJKLMNPQRSTUVWXYZ", 16);
const MAX_SECRET_LENGTH = 128;

export type SaveResult =
  | { kind: "saved"; publicReference: string; grant: string; emailQueued: boolean }
  | { kind: "invalid"; errors: FieldError[] }
  | { kind: "locked_mismatch" }
  | { kind: "conflict" }
  | { kind: "unknown" };

function asDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function submissionDigest(locale: Locale, answers: Answers): string {
  const keys = Object.keys(answers).sort();
  const ordered = Object.fromEntries(keys.map((key) => [key, answers[key]]));
  return createHash("sha256").update(JSON.stringify({ locale, answers: ordered })).digest("hex");
}

function duplicateKey(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && current.code === "ER_DUP_ENTRY") return true;
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return false;
}

function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ar";
}

function isAnswers(value: unknown): value is Answers {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  return email;
}

function newGrant(submissionId: string, now: Date) {
  const secret = randomBytes(32).toString("base64url");
  return {
    secret,
    values: {
      id: randomUUID(),
      submissionId,
      secretHash: attemptSecretHash(secret),
      expiresAt: new Date(now.getTime() + ATTEMPT_LIFETIME_MS),
      createdAt: now,
    },
  };
}

export async function saveAttempt(
  secret: string,
  locale: unknown,
  rawAnswers: unknown,
): Promise<SaveResult> {
  if (secret.length === 0 || secret.length > MAX_SECRET_LENGTH) return { kind: "unknown" };
  if (!isLocale(locale) || !isAnswers(rawAnswers)) return { kind: "invalid", errors: [] };

  let freshId: string | null = null;
  const result = await db.transaction(async (tx): Promise<SaveResult> => {
    const [row] = await tx
      .select()
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(secret)))
      .for("update")
      .limit(1);
    if (!row || asDate(row.expiresAt).getTime() <= Date.now()) return { kind: "unknown" };

    const source = await loadVersionSource(row.versionId, tx);
    if (!source) return { kind: "unknown" };
    const definition = projectToRuntime(source.definition);
    const selector = typeSelector(definition);
    const selectorId = selector?.id ?? "service";
    if (row.lockedServiceId) {
      const suppliedService = Object.prototype.hasOwnProperty.call(rawAnswers, selectorId)
        ? rawAnswers[selectorId]
        : undefined;
      if (typeof suppliedService !== "string" || suppliedService !== row.lockedServiceId) {
        return { kind: "locked_mismatch" };
      }
    }

    const prepared = prepareSubmission(definition, locale, rawAnswers);
    if (prepared.errors.length > 0) return { kind: "invalid", errors: prepared.errors };

    const serviceId = selector ? prepared.answers[selector.id] : prepared.answers.service;
    const known = new Set(definition.steps.map((step) => step.flow).filter((flow) => flow !== "first" && flow !== "last"));
    if (row.lockedServiceId && serviceId !== row.lockedServiceId) {
      return { kind: "locked_mismatch" };
    }
    if (typeof serviceId !== "string" || !known.has(serviceId)) {
      return { kind: "invalid", errors: [{ id: selectorId, code: "required" }] };
    }

    const digest = submissionDigest(locale, prepared.answers);
    const now = new Date();

    if (row.submissionId) {
      if (row.payloadDigest !== digest) return { kind: "conflict" };
      const [existing] = await tx
        .select({ publicReference: submission.publicReference })
        .from(submission)
        .where(eq(submission.id, row.submissionId))
        .limit(1);
      if (!existing) return { kind: "unknown" };
      const grant = newGrant(row.submissionId, now);
      await tx.insert(downloadGrant).values(grant.values);
      return { kind: "saved", publicReference: existing.publicReference, grant: grant.secret, emailQueued: false };
    }

    const submissionId = randomUUID();
    freshId = submissionId;
    let reference = "";
    for (let tryNumber = 0; tryNumber < 5; tryNumber += 1) {
      reference = publicReference();
      try {
        await tx.insert(submission).values({
          id: submissionId,
          publicReference: reference,
          versionId: row.versionId,
          locale,
          serviceId,
          answers: prepared.answers,
          stage: "New Discovery",
          createdAt: now,
        });
        break;
      } catch (error) {
        if (!duplicateKey(error) || tryNumber === 4) throw error;
      }
    }

    await tx
      .update(attempt)
      .set({ payloadDigest: digest, submissionId })
      .where(eq(attempt.id, row.id));
    const grant = newGrant(submissionId, now);
    await tx.insert(downloadGrant).values(grant.values);

    let emailQueued = false;
    if (canQueueEmail(currentEmailMode())) {
      const brief = briefFields(source.definition, prepared.answers);
      const clientEmail = validEmail(brief.contactEmail);
      const notifyEmail = teamNotifyEmail();
      const jobs: (typeof emailJob.$inferInsert)[] = [];
      if (clientEmail) {
        jobs.push({
          id: randomUUID(),
          submissionId,
          revisionId: null,
          recipient: clientEmail,
          jobType: "brief_receipt",
          locale,
          status: "queued",
          error: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (notifyEmail) {
        jobs.push({
          id: randomUUID(),
          submissionId,
          revisionId: null,
          recipient: notifyEmail,
          jobType: "brief_notification",
          locale,
          status: "queued",
          error: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      if (jobs.length > 0) {
        await tx.insert(emailJob).values(jobs);
        emailQueued = true;
      }
    }

    return { kind: "saved", publicReference: reference, grant: grant.secret, emailQueued };
  });
  if (result.kind === "saved" && freshId) {
    try {
      await generateProjectEstimate(freshId, null);
    } catch {
      // The brief and its PDF grant are already stored. Staff can retry pricing.
    }
  }
  return result;
}

export async function loadGrantedBrief(grant: string) {
  if (grant.length === 0 || grant.length > MAX_SECRET_LENGTH) return null;
  const [row] = await db
    .select({
      expiresAt: downloadGrant.expiresAt,
      locale: submission.locale,
      answers: submission.answers,
      versionId: submission.versionId,
      publicReference: submission.publicReference,
    })
    .from(downloadGrant)
    .innerJoin(submission, eq(submission.id, downloadGrant.submissionId))
    .where(eq(downloadGrant.secretHash, attemptSecretHash(grant)))
    .limit(1);

  if (!row || asDate(row.expiresAt).getTime() <= Date.now() || !isLocale(row.locale)) return null;
  const definition = await loadQuestionnaireVersion(row.versionId);
  const stored = typeof row.answers === "string" ? JSON.parse(row.answers) : row.answers;
  if (!definition || !isAnswers(stored)) return null;
  return {
    definition,
    answers: stored,
    locale: row.locale,
    publicReference: row.publicReference,
  };
}
