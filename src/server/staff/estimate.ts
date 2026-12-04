import { randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import {
  isBillingFrequency,
  isBillingParty,
  isPricingMethod,
  partyTotals,
  roundHours,
  roundMoney,
  type BillingFrequency,
  type BillingParty,
  type EstimateLineView,
  type EstimateSource,
  type FrozenEstimateLine,
  type LineOrigin,
  type PartyTotals,
  type PricingMethod,
} from "../../features/estimates/money.ts";
import {
  prepareEstimateLine,
  type EstimateLineConflictReason,
  type EstimateLineInvalidReason,
} from "../../features/estimates/validation.ts";
import { buildProposalDocument, clientChargeKey, readProposalDocument } from "../../features/proposals/document.ts";
import { frozenPricingKey, readFrozenPricing } from "../../features/proposals/pricing.ts";
import type { BriefStepGroup } from "../../features/staff/brief.ts";
import { db } from "../db/index.ts";
import { bumpEstimateRevision, lockEstimateRevision } from "../estimates/revision.ts";
import { pricingCatalogItem } from "../db/pricing-tables.ts";
import { estimateDismissal, estimateLine, proposalRevision } from "../db/schema.ts";
import { recordProjectActivity } from "./activity.ts";
import { catalogSnapshot } from "./catalog.ts";
import { loadAccessibleProject, type ProjectActor } from "./project.ts";

export type { EstimateLineConflictReason, EstimateLineInvalidReason };

export type EstimateLineInput = {
  description: string;
  pricingMethod: PricingMethod;
  hours?: string | null;
  hourlyRate?: string | null;
  amount?: string | null;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes?: string | null;
  questionId?: string | null;
  catalogItemId?: string | null;
};

function mysqlErrorCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && typeof (current as { code?: unknown }).code === "string") {
      return (current as { code: string }).code;
    }
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return null;
}

function storedMoney(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return roundMoney(String(value));
}

function storedHours(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return roundHours(String(value));
}

function storedOrigin(value: unknown): LineOrigin {
  return value === "generated" || value === "manual_override" ? value : "manual";
}

function storedSources(value: unknown): EstimateSource[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (typeof row.questionId !== "string" || typeof row.answer !== "string" || typeof row.ruleId !== "string") return [];
    return [{ questionId: row.questionId, answer: row.answer, ruleId: row.ruleId }];
  });
}

function storedRuleIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function isBillableSubmissionQuestion(brief: BriefStepGroup[], questionId: string | null): boolean {
  if (!questionId) return true;
  return brief.some((group) =>
    group.answers.some((answer) => answer.questionId === questionId && answer.billable),
  );
}

export function estimateLineView(row: {
  id: string;
  description: string;
  pricingMethod: string;
  hours: unknown;
  hourlyRate: unknown;
  amount: unknown;
  billingFrequency: string;
  billingParty: string;
  showOnProposal: boolean;
  internalNotes: string | null;
  questionId: string | null;
  origin?: unknown;
  catalogItemId?: string | null;
  catalogRevision?: number | null;
  ruleIds?: unknown;
  sources?: unknown;
}): EstimateLineView | null {
  if (!isPricingMethod(row.pricingMethod) || !isBillingFrequency(row.billingFrequency) || !isBillingParty(row.billingParty)) {
    return null;
  }
  const amount = storedMoney(row.amount);
  if (!amount) return null;
  const hours = storedHours(row.hours);
  const hourlyRate = storedMoney(row.hourlyRate);
  if (row.pricingMethod === "hourly" && (!hours || !hourlyRate)) return null;
  if (row.pricingMethod === "fixed" && (hours || hourlyRate)) return null;
  return {
    id: row.id,
    description: row.description,
    pricingMethod: row.pricingMethod,
    hours: row.pricingMethod === "hourly" ? hours : null,
    hourlyRate: row.pricingMethod === "hourly" ? hourlyRate : null,
    amount,
    billingFrequency: row.billingFrequency,
    billingParty: row.billingParty,
    showOnProposal: row.showOnProposal,
    internalNotes: row.internalNotes,
    questionId: row.questionId,
    origin: storedOrigin(row.origin),
    catalogItemId: row.catalogItemId ?? null,
    catalogRevision: row.catalogRevision ?? null,
    ruleIds: storedRuleIds(row.ruleIds),
    sources: storedSources(row.sources),
  };
}

export function freezeEstimateLine(line: EstimateLineView): FrozenEstimateLine {
  return {
    description: line.description,
    pricingMethod: line.pricingMethod,
    hours: line.hours,
    hourlyRate: line.hourlyRate,
    amount: line.amount,
    billingFrequency: line.billingFrequency,
    billingParty: line.billingParty,
    showOnProposal: line.showOnProposal,
    internalNotes: line.internalNotes,
    questionId: line.questionId,
    origin: line.origin,
    catalogItemId: line.catalogItemId,
    catalogRevision: line.catalogRevision,
    ruleIds: line.ruleIds,
    sources: line.sources,
  };
}

export async function loadEstimate(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const rows = await db
    .select()
    .from(estimateLine)
    .where(eq(estimateLine.submissionId, submissionId))
    .orderBy(asc(estimateLine.createdAt));

  const lines = rows.flatMap((row) => estimateLineView(row) ?? []);
  const totals = partyTotals(lines);
  const differsFromApproved = await estimateDiffersFromApproved(access, lines, totals);

  return { kind: "ok" as const, lines, totals, differsFromApproved };
}

async function estimateDiffersFromApproved(
  access: {
    locale: "en" | "ar";
    project: { id: string; projectName: string; contactName: string; publicReference: string };
  },
  lines: EstimateLineView[],
  totals: PartyTotals,
) {
  const [approved] = await db
    .select({
      snapshot: proposalRevision.snapshot,
      pricingSnapshot: proposalRevision.pricingSnapshot,
    })
    .from(proposalRevision)
    .where(and(eq(proposalRevision.submissionId, access.project.id), eq(proposalRevision.status, "approved")))
    .orderBy(desc(proposalRevision.revisionNumber))
    .limit(1);
  if (!approved) return false;

  const frozenLines = lines.map(freezeEstimateLine);
  const current = buildProposalDocument({
    locale: access.locale,
    clientName: access.project.projectName || access.project.contactName,
    reference: access.project.publicReference,
    lines: frozenLines,
  });
  const stored = readProposalDocument(approved.snapshot);
  if (!stored || clientChargeKey(stored) !== clientChargeKey(current)) return true;

  const frozenPricing = readFrozenPricing(approved.pricingSnapshot);
  if (!frozenPricing) return false;
  return frozenPricingKey(frozenPricing) !== frozenPricingKey({ lines: frozenLines, totals });
}

export async function addEstimateLine(actor: ProjectActor, submissionId: string, input: EstimateLineInput) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  const prepared = prepareEstimateLine(input);
  if (!prepared.ok) return { kind: "invalid" as const, reason: prepared.reason };

  const catalogItemId = prepared.catalogItemId;
  if (!isBillableSubmissionQuestion(access.brief, prepared.values.questionId)) {
    return { kind: "invalid" as const, reason: "question_invalid" as const };
  }
  const now = new Date();
  let txResult:
    | { status: "not_found" }
    | { status: "invalid"; reason: EstimateLineInvalidReason }
    | {
        status: "ok";
        line: {
          id: string;
          submissionId: string;
          description: string;
          pricingMethod: PricingMethod;
          hours: string | null;
          hourlyRate: string | null;
          amount: string;
          billingFrequency: BillingFrequency;
          billingParty: BillingParty;
          showOnProposal: boolean;
          internalNotes: string | null;
          questionId: string | null;
          origin: "manual";
          catalogItemId: string | null;
          catalogRevision: number | null;
          ruleIds: null;
          sources: null;
          generatedAt: null;
          createdAt: Date;
        };
      };
  try {
    txResult = await db.transaction(async (tx) => {
      if ((await lockEstimateRevision(tx, submissionId)) === null) return { status: "not_found" as const };
      let catalogRevision: number | null = null;
      if (catalogItemId) {
        const [item] = await tx.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, catalogItemId)).limit(1);
        if (!item || !catalogSnapshot(item)?.active) {
          return { status: "invalid" as const, reason: "catalog_invalid" as const };
        }
        catalogRevision = item.revisionNumber;
      }
      const line = {
        id: randomUUID(),
        submissionId,
        ...prepared.values,
        origin: "manual" as const,
        catalogItemId,
        catalogRevision,
        ruleIds: null,
        sources: null,
        generatedAt: null,
        createdAt: now,
      };
      await tx.insert(estimateLine).values(line);
      await bumpEstimateRevision(tx, submissionId);
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: "estimate_line_added",
        detail: { body: prepared.values.description },
        createdAt: now,
      });
      return { status: "ok" as const, line };
    });
  } catch (error) {
    if (mysqlErrorCode(error) === "ER_DUP_ENTRY") {
      return { kind: "conflict" as const, reason: "duplicate_catalog_item" as const satisfies EstimateLineConflictReason };
    }
    throw error;
  }
  if (txResult.status === "not_found") return { kind: "not_found" as const };
  if (txResult.status === "invalid") return { kind: "invalid" as const, reason: txResult.reason };
  const view = estimateLineView(txResult.line);
  if (!view) return { kind: "invalid" as const, reason: "pricing_invalid" as const };
  return { kind: "ok" as const, line: view };
}

export async function updateEstimateLine(
  actor: ProjectActor,
  submissionId: string,
  lineId: string,
  input: EstimateLineInput,
) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  const prepared = prepareEstimateLine(input);
  if (!prepared.ok) return { kind: "invalid" as const, reason: prepared.reason };

  const txResult = await db.transaction(async (tx) => {
    if ((await lockEstimateRevision(tx, submissionId)) === null) return { status: "not_found" as const };
    const [existing] = await tx
      .select()
      .from(estimateLine)
      .where(and(eq(estimateLine.id, lineId), eq(estimateLine.submissionId, submissionId)))
      .limit(1);
    if (!existing) return { status: "not_found" as const };
    if (
      prepared.values.questionId !== existing.questionId &&
      !isBillableSubmissionQuestion(access.brief, prepared.values.questionId)
    ) {
      return { status: "invalid" as const, reason: "question_invalid" as const };
    }
    const origin = existing.origin === "manual" ? ("manual" as const) : ("manual_override" as const);
    await tx
      .update(estimateLine)
      .set({ ...prepared.values, origin })
      .where(and(eq(estimateLine.id, lineId), eq(estimateLine.submissionId, submissionId)));
    await bumpEstimateRevision(tx, submissionId);
    if (origin === "manual_override") {
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: "estimate_overridden",
        detail: { body: prepared.values.description },
      });
    }
    return { status: "ok" as const, existing, origin };
  });
  if (txResult.status === "not_found") return { kind: "not_found" as const };
  if (txResult.status === "invalid") return { kind: "invalid" as const, reason: txResult.reason };
  const view = estimateLineView({ ...txResult.existing, ...prepared.values, origin: txResult.origin });
  if (!view) return { kind: "invalid" as const, reason: "pricing_invalid" as const };
  return { kind: "ok" as const, line: view };
}

export async function removeEstimateLine(actor: ProjectActor, submissionId: string, lineId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const now = new Date();
  const status = await db.transaction(async (tx) => {
    if ((await lockEstimateRevision(tx, submissionId)) === null) return "not_found" as const;
    const [existing] = await tx
      .select()
      .from(estimateLine)
      .where(and(eq(estimateLine.id, lineId), eq(estimateLine.submissionId, submissionId)))
      .limit(1);
    if (!existing) return "not_found" as const;
    await tx.delete(estimateLine).where(eq(estimateLine.id, lineId));
    if (existing.catalogItemId) {
      await tx
        .insert(estimateDismissal)
        .values({
          id: randomUUID(),
          submissionId,
          catalogItemId: existing.catalogItemId,
          actorId: actor.id,
          createdAt: now,
        })
        .onDuplicateKeyUpdate({ set: { actorId: actor.id, createdAt: now } });
    }
    await recordProjectActivity(tx, {
      submissionId,
      actorId: actor.id,
      kind: "estimate_line_removed",
      detail: { body: existing.description },
      createdAt: now,
    });
    await bumpEstimateRevision(tx, submissionId);
    return "ok" as const;
  });
  return { kind: status };
}
