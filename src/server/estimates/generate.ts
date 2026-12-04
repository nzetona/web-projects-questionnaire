import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { applicableQuestions } from "../../features/questionnaire/evaluate.ts";
import { estimateRulesOf } from "../../features/questionnaire/rules.ts";
import type { Answers, Locale } from "../../features/questionnaire/types.ts";
import { parseQuestionnaireV2, projectToRuntime } from "../../features/questionnaire/v2.ts";
import {
  buildSuggestions,
  diffSuggestions,
  type LineSnapshot,
  type PricedSuggestion,
  type ReviewFinding,
} from "../../features/estimates/suggest.ts";
import type { EstimateReviewStamp } from "../../features/estimates/review-stamp.ts";
import { db } from "../db/index.ts";
import {
  estimateDismissal,
  estimateGeneration,
  estimateLine,
  estimateReview,
  questionnaireVersion,
  submission,
} from "../db/schema.ts";
import { loadVersionSource } from "../questionnaire/publish.ts";
import { listCatalog } from "../staff/catalog.ts";
import { recordProjectActivity } from "../staff/activity.ts";
import type { ProjectActor } from "../staff/project.ts";
import { loadAccessibleProject } from "../staff/project.ts";
import { bumpEstimateRevision, lockEstimateRevision } from "./revision.ts";

const STALE_REVIEW = "These suggestions changed. Review them again before applying.";

export type { EstimateReviewStamp };

function answersOf(value: unknown): Answers {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as Answers;
}

function lineSnapshot(row: typeof estimateLine.$inferSelect): LineSnapshot | null {
  if (row.pricingMethod !== "hourly" && row.pricingMethod !== "fixed") return null;
  if (row.billingFrequency !== "once" && row.billingFrequency !== "monthly" && row.billingFrequency !== "yearly") return null;
  if (row.billingParty !== "effective" && row.billingParty !== "provider") return null;
  const origin = row.origin === "generated" || row.origin === "manual_override" ? row.origin : "manual";
  return {
    id: row.id,
    origin,
    catalogItemId: row.catalogItemId,
    catalogRevision: row.catalogRevision,
    description: row.description,
    pricingMethod: row.pricingMethod,
    hours: row.hours === null || row.hours === undefined ? null : String(row.hours),
    hourlyRate: row.hourlyRate === null || row.hourlyRate === undefined ? null : String(row.hourlyRate),
    amount: String(row.amount),
    billingFrequency: row.billingFrequency,
    billingParty: row.billingParty,
    showOnProposal: row.showOnProposal,
  };
}

function valuesFromSuggestion(suggestion: PricedSuggestion, submissionId: string, now: Date) {
  return {
    id: randomUUID(),
    submissionId,
    description: suggestion.description,
    pricingMethod: suggestion.pricingMethod,
    hours: suggestion.hours,
    hourlyRate: suggestion.hourlyRate,
    amount: suggestion.amount,
    billingFrequency: suggestion.billingFrequency,
    billingParty: suggestion.billingParty,
    showOnProposal: suggestion.showOnProposal,
    internalNotes: suggestion.internalNotes,
    questionId: suggestion.sources[0]?.questionId ?? null,
    origin: "generated" as const,
    catalogItemId: suggestion.catalogItemId,
    catalogRevision: suggestion.catalogRevision,
    ruleIds: suggestion.ruleIds,
    sources: suggestion.sources,
    generatedAt: now,
    createdAt: now,
  };
}

async function context(submissionId: string) {
  const [row] = await db.select().from(submission).where(eq(submission.id, submissionId)).limit(1);
  if (!row) return null;
  const locale: Locale | null = row.locale === "en" || row.locale === "ar" ? row.locale : null;
  if (!locale) return null;
  const source = await loadVersionSource(row.versionId);
  if (!source) return null;
  const answers = answersOf(row.answers);
  const runtime = projectToRuntime(source.definition);
  const applicable = new Set(applicableQuestions(runtime, answers).map((question) => question.id));
  const catalog = await listCatalog();
  const built = buildSuggestions({
    serviceId: row.serviceId,
    locale,
    rules: estimateRulesOf(source.definition),
    questions: source.definition.questions.map((question) => ({
      id: question.id,
      type: question.type,
      label: question.label[locale] || question.label.en,
      requiresEstimateReview: question.requiresEstimateReview,
      options: question.options,
    })),
    applicableIds: applicable,
    answers,
    catalog: catalog.items,
    globalRate: catalog.hourlyRate,
  });
  const lines = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, submissionId));
  const dismissals = await db.select().from(estimateDismissal).where(eq(estimateDismissal.submissionId, submissionId));
  const [generation] = await db.select().from(estimateGeneration).where(eq(estimateGeneration.submissionId, submissionId)).limit(1);
  const reviews = await db.select().from(estimateReview).where(eq(estimateReview.submissionId, submissionId));
  return { row, source, answers, catalog, built, lines, dismissals, generation, reviews };
}

function failureMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return "The pricing suggestions could not be prepared.";
}

async function markFailed(submissionId: string, versionId: string, error: unknown) {
  const message = failureMessage(error);
  const now = new Date();
  await db
    .insert(estimateGeneration)
    .values({
      submissionId,
      status: "failed",
      error: message.slice(0, 500),
      note: null,
      hourlyRate: null,
      versionId,
      catalogRevisions: [],
      attemptedAt: now,
      actorId: null,
    })
    .onDuplicateKeyUpdate({
      set: { status: "failed", error: message.slice(0, 500), attemptedAt: now },
    });
}

export async function generateProjectEstimate(submissionId: string, actorId: string | null) {
  const [existing] = await db
    .select({ id: submission.id, versionId: submission.versionId })
    .from(submission)
    .where(eq(submission.id, submissionId))
    .limit(1);
  if (!existing) return { kind: "not_found" as const };
  const [prior] = await db.select().from(estimateGeneration).where(eq(estimateGeneration.submissionId, submissionId)).limit(1);
  if (prior?.status === "ok") return { kind: "ok" as const, created: 0, repeated: true };

  try {
    const loaded = await context(submissionId);
    if (!loaded) {
      await markFailed(submissionId, existing.versionId, new Error("The questionnaire version for this brief could not be read."));
      return { kind: "failed" as const };
    }
    const now = new Date();
    const present = new Set(loaded.lines.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : [])));
    const dismissed = new Set(loaded.dismissals.map((item) => item.catalogItemId));
    const created = loaded.built.suggestions.filter((item) => !present.has(item.catalogItemId) && !dismissed.has(item.catalogItemId));
    const note = estimateRulesOf(loaded.source.definition).length === 0 ? "no_rules" : null;
    await db.transaction(async (tx) => {
      const revision = await lockEstimateRevision(tx, submissionId);
      if (revision === null) return;
      const [generation] = await tx
        .select({ status: estimateGeneration.status })
        .from(estimateGeneration)
        .where(eq(estimateGeneration.submissionId, submissionId))
        .for("update")
        .limit(1);
      if (generation?.status === "ok") return;
      const lockedLines = await tx.select({ catalogItemId: estimateLine.catalogItemId }).from(estimateLine).where(eq(estimateLine.submissionId, submissionId));
      const lockedDismissals = await tx
        .select({ catalogItemId: estimateDismissal.catalogItemId })
        .from(estimateDismissal)
        .where(eq(estimateDismissal.submissionId, submissionId));
      const presentNow = new Set(lockedLines.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : [])));
      const dismissedNow = new Set(lockedDismissals.map((item) => item.catalogItemId));
      const fresh = loaded.built.suggestions.filter((item) => !presentNow.has(item.catalogItemId) && !dismissedNow.has(item.catalogItemId));
      if (fresh.length > 0) {
        await tx.insert(estimateLine).values(fresh.map((item) => valuesFromSuggestion(item, submissionId, now)));
      }
      await tx
        .insert(estimateGeneration)
        .values({
          submissionId,
          status: "ok",
          error: null,
          note,
          hourlyRate: loaded.catalog.hourlyRate,
          versionId: loaded.row.versionId,
          catalogRevisions: loaded.built.suggestions.map((item) => ({ itemId: item.catalogItemId, revision: item.catalogRevision })),
          attemptedAt: now,
          actorId,
        })
        .onDuplicateKeyUpdate({
          set: {
            status: "ok",
            error: null,
            note,
            hourlyRate: loaded.catalog.hourlyRate,
            versionId: loaded.row.versionId,
            catalogRevisions: loaded.built.suggestions.map((item) => ({ itemId: item.catalogItemId, revision: item.catalogRevision })),
            attemptedAt: now,
            actorId,
          },
        });
      await recordProjectActivity(tx, {
        submissionId,
        actorId,
        kind: "estimate_generated",
        detail: { body: note ?? String(created.length) },
        createdAt: now,
      });
      await bumpEstimateRevision(tx, submissionId);
    });
    return { kind: "ok" as const, created: created.length, repeated: false, note };
  } catch (error) {
    await markFailed(submissionId, existing.versionId, error);
    return { kind: "failed" as const };
  }
}

export async function loadEstimateAssessment(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  try {
    const loaded = await context(submissionId);
    if (!loaded) return { kind: "not_found" as const };
    const snapshots = loaded.lines.flatMap((line) => lineSnapshot(line) ?? []);
    const reviewed = new Set(loaded.reviews.map((item) => item.questionId));
    const findings: ReviewFinding[] = loaded.built.reviews.filter((item) => !item.questionId || !reviewed.has(item.questionId));
    return {
      kind: "ok" as const,
      generation: loaded.generation
        ? {
            status: loaded.generation.status,
            error: loaded.generation.error,
            note: loaded.generation.note,
            hourlyRate: loaded.generation.hourlyRate === null || loaded.generation.hourlyRate === undefined ? null : String(loaded.generation.hourlyRate),
          }
        : null,
      findings,
      diff: diffSuggestions(
        snapshots,
        loaded.built.suggestions,
        loaded.dismissals.map((item) => item.catalogItemId),
      ),
      stamp: reviewStamp(loaded.row.estimateRevision, loaded.catalog),
    };
  } catch {
    return {
      kind: "ok" as const,
      generation: { status: "failed" as const, error: "The pricing suggestions could not be prepared.", note: null, hourlyRate: null },
      findings: [],
      diff: [],
      stamp: null,
    };
  }
}

function reviewStamp(
  estimateRevision: number,
  catalog: { hourlyRate: string | null; items: { id: string; revision: number }[] },
): EstimateReviewStamp {
  return {
    estimateRevision,
    hourlyRate: catalog.hourlyRate,
    catalogRevisions: catalog.items
      .map((item) => ({ itemId: item.id, revision: item.revision }))
      .sort((left, right) => left.itemId.localeCompare(right.itemId)),
  };
}

function sameStamp(left: EstimateReviewStamp, right: EstimateReviewStamp) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export async function applyEstimateDiff(
  actor: ProjectActor,
  submissionId: string,
  keys: string[],
  reviewed: EstimateReviewStamp,
) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  const loaded = await context(submissionId);
  if (!loaded) return { kind: "not_found" as const };
  const selected = new Set(keys);
  const now = new Date();
  try {
  return await db.transaction(async (tx) => {
    const revision = await lockEstimateRevision(tx, submissionId);
    if (revision === null) return { kind: "not_found" as const };
    const catalog = await listCatalog();
    const current = reviewStamp(revision, catalog);
    if (!sameStamp(current, reviewed)) return { kind: "stale" as const, message: STALE_REVIEW };
    const lines = await tx.select().from(estimateLine).where(eq(estimateLine.submissionId, submissionId)).for("update");
    const dismissals = await tx.select().from(estimateDismissal).where(eq(estimateDismissal.submissionId, submissionId));
    const locale = loaded.row.locale === "ar" ? "ar" : "en";
    const applicable = new Set(
      applicableQuestions(projectToRuntime(loaded.source.definition), loaded.answers).map((question) => question.id),
    );
    const fresh = buildSuggestions({
      serviceId: loaded.row.serviceId,
      locale,
      rules: estimateRulesOf(loaded.source.definition),
      questions: loaded.source.definition.questions.map((question) => ({
        id: question.id,
        type: question.type,
        label: question.label[locale] || question.label.en,
        requiresEstimateReview: question.requiresEstimateReview,
        options: question.options,
      })),
      applicableIds: applicable,
      answers: loaded.answers,
      catalog: catalog.items,
      globalRate: catalog.hourlyRate,
    });
    const diff = diffSuggestions(
      lines.flatMap((line) => lineSnapshot(line) ?? []),
      fresh.suggestions,
      dismissals.map((item) => item.catalogItemId),
    );
    const chosen = diff.filter((item) => selected.has(item.key) && item.kind !== "manual");
    if ([...selected].some((key) => !chosen.some((item) => item.key === key))) {
      return { kind: "stale" as const, message: STALE_REVIEW };
    }
    for (const item of chosen) {
      if (item.kind === "defaults_changed" || item.kind === "not_applicable") {
        const line = lines.find((row) => row.id === item.lineId);
        if (!line || line.origin !== "generated") return { kind: "stale" as const, message: STALE_REVIEW };
      }
      if (item.kind === "new" && lines.some((row) => row.catalogItemId === item.suggestion.catalogItemId)) {
        return { kind: "stale" as const, message: STALE_REVIEW };
      }
      if (item.kind === "removed" && lines.some((row) => row.catalogItemId === item.suggestion.catalogItemId)) {
        return { kind: "stale" as const, message: STALE_REVIEW };
      }
    }
    for (const item of chosen) {
      if (item.kind === "new" || item.kind === "removed") {
        if (item.kind === "removed") {
          await tx
            .delete(estimateDismissal)
            .where(and(eq(estimateDismissal.submissionId, submissionId), eq(estimateDismissal.catalogItemId, item.suggestion.catalogItemId)));
        }
        await tx.insert(estimateLine).values(valuesFromSuggestion(item.suggestion, submissionId, now));
      }
      if (item.kind === "defaults_changed") {
        const suggestion = item.suggestion;
        const changed = await tx
          .update(estimateLine)
          .set({
            description: suggestion.description,
            pricingMethod: suggestion.pricingMethod,
            hours: suggestion.hours,
            hourlyRate: suggestion.hourlyRate,
            amount: suggestion.amount,
            billingFrequency: suggestion.billingFrequency,
            billingParty: suggestion.billingParty,
            showOnProposal: suggestion.showOnProposal,
            internalNotes: suggestion.internalNotes,
            catalogRevision: suggestion.catalogRevision,
            ruleIds: suggestion.ruleIds,
            sources: suggestion.sources,
            generatedAt: now,
            origin: "generated",
          })
          .where(and(eq(estimateLine.id, item.lineId), eq(estimateLine.origin, "generated")));
        if (changed[0].affectedRows !== 1) throw new Error("stale-estimate");
      }
      if (item.kind === "not_applicable") {
        const removed = await tx.delete(estimateLine).where(and(eq(estimateLine.id, item.lineId), eq(estimateLine.origin, "generated")));
        if (removed[0].affectedRows !== 1) throw new Error("stale-estimate");
        await tx.insert(estimateDismissal).values({
          id: randomUUID(),
          submissionId,
          catalogItemId: item.catalogItemId,
          actorId: actor.id,
          createdAt: now,
        });
      }
    }
    if (chosen.length > 0) {
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: "estimate_regenerated",
        detail: { body: String(chosen.length) },
        createdAt: now,
      });
      await bumpEstimateRevision(tx, submissionId);
    }
    return { kind: "ok" as const, applied: chosen.length };
  });
  } catch (error) {
    const duplicate = error && typeof error === "object" && "code" in error && error.code === "ER_DUP_ENTRY";
    if (duplicate || (error instanceof Error && error.message === "stale-estimate")) {
      return { kind: "stale" as const, message: STALE_REVIEW };
    }
    throw error;
  }
}

export async function completeEstimateReview(actor: ProjectActor, submissionId: string, questionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  if (!questionId || questionId.length > 64) return { kind: "invalid" as const };
  const now = new Date();
  await db
    .insert(estimateReview)
    .values({ id: randomUUID(), submissionId, questionId, reviewedBy: actor.id, reviewedAt: now })
    .onDuplicateKeyUpdate({ set: { reviewedBy: actor.id, reviewedAt: now } });
  await recordProjectActivity(db, {
    submissionId,
    actorId: actor.id,
    kind: "estimate_review_completed",
    detail: { body: questionId },
  });
  return { kind: "ok" as const };
}

export function definitionHasRules(value: unknown) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    return estimateRulesOf(parseQuestionnaireV2(parsed)).length > 0;
  } catch {
    return false;
  }
}

export async function storedVersionHasRules(versionId: string) {
  const [row] = await db
    .select({ definition: questionnaireVersion.definition })
    .from(questionnaireVersion)
    .where(eq(questionnaireVersion.id, versionId))
    .limit(1);
  return row ? definitionHasRules(row.definition) : false;
}
