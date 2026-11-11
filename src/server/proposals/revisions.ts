import { randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { partyTotals, type FrozenEstimateLine } from "../../features/estimates/money.ts";
import { buildProposalDocument, readProposalDocument, type ProposalDocument } from "../../features/proposals/document.ts";
import type { ProposalRevisionView, RevisionStatus } from "../../features/proposals/revision.ts";
import { db } from "../db/index.ts";
import { estimateLine, proposalRevision, submission, user } from "../db/schema.ts";
import { estimateLineView, freezeEstimateLine } from "../staff/estimate.ts";
import { renderProposalHtml } from "../pdf/proposal-template.ts";
import { questionnaireFonts } from "../pdf/puppeteer-renderer.ts";
import type { PdfRenderer } from "../pdf/renderer.ts";
import { recordProjectActivity } from "../staff/activity.ts";
import { loadAccessibleProject, type ProjectActor } from "../staff/project.ts";
import { proposalStorageKey, type ProposalStorage } from "./storage.ts";

const RETURN_NOTE_MAX = 2000;

function asStatus(value: string): RevisionStatus | null {
  if (value === "submitted" || value === "returned" || value === "approved") return value;
  return null;
}

function asView(row: {
  id: string;
  revisionNumber: number;
  status: string;
  returnNote: string | null;
  createdAt: Date;
  reviewedAt: Date | null;
  submittedByName?: string;
  snapshot?: unknown;
}): ProposalRevisionView | null {
  const status = asStatus(row.status);
  if (!status) return null;
  const document = row.snapshot === undefined ? null : readProposalDocument(row.snapshot);
  return {
    id: row.id,
    number: row.revisionNumber,
    status,
    returnNote: row.returnNote,
    createdAt: row.createdAt.toISOString(),
    reviewedAt: row.reviewedAt ? row.reviewedAt.toISOString() : null,
    submittedByName: row.submittedByName ?? "",
    totals: (document?.totals ?? []).map((total) => ({
      cadence: total.cadence,
      party: total.party,
      amount: total.amount,
    })),
  };
}

export async function loadProposalRevisions(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const rows = await db
    .select({
      id: proposalRevision.id,
      revisionNumber: proposalRevision.revisionNumber,
      status: proposalRevision.status,
      returnNote: proposalRevision.returnNote,
      createdAt: proposalRevision.createdAt,
      reviewedAt: proposalRevision.reviewedAt,
      submittedByName: user.name,
      snapshot: proposalRevision.snapshot,
    })
    .from(proposalRevision)
    .innerJoin(user, eq(user.id, proposalRevision.submittedBy))
    .where(eq(proposalRevision.submissionId, submissionId))
    .orderBy(desc(proposalRevision.revisionNumber));

  return { kind: "ok" as const, revisions: rows.flatMap((row) => asView(row) ?? []) };
}

export async function submitProposalRevision(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select({ id: submission.id })
      .from(submission)
      .where(eq(submission.id, submissionId))
      .for("update")
      .limit(1);
    if (!locked) return { kind: "not_found" as const };

    const rows = await tx
      .select()
      .from(estimateLine)
      .where(eq(estimateLine.submissionId, submissionId))
      .orderBy(asc(estimateLine.createdAt));
    if (rows.length === 0) return { kind: "empty" as const };
    const lines: FrozenEstimateLine[] = rows.flatMap((row) => {
      const view = estimateLineView(row);
      return view ? [freezeEstimateLine(view)] : [];
    });
    if (!lines.some((line) => line.showOnProposal)) return { kind: "empty" as const };
    const document = buildProposalDocument({
      locale: access.locale,
      clientName: access.project.projectName || access.project.contactName,
      reference: access.project.publicReference,
      lines,
    });
    const pricingSnapshot = { lines, totals: partyTotals(lines) };

    const [pending] = await tx
      .select({ id: proposalRevision.id })
      .from(proposalRevision)
      .where(and(eq(proposalRevision.submissionId, submissionId), eq(proposalRevision.status, "submitted")))
      .limit(1);
    if (pending) return { kind: "pending" as const };

    const [latest] = await tx
      .select({ revisionNumber: proposalRevision.revisionNumber })
      .from(proposalRevision)
      .where(eq(proposalRevision.submissionId, submissionId))
      .orderBy(desc(proposalRevision.revisionNumber))
      .limit(1);

    const createdAt = new Date();
    const row = {
      id: randomUUID(),
      submissionId,
      revisionNumber: (latest?.revisionNumber ?? 0) + 1,
      status: "submitted",
      snapshot: document,
      pricingSnapshot,
      returnNote: null,
      storageKey: null,
      submittedBy: actor.id,
      reviewedBy: null,
      createdAt,
      reviewedAt: null,
    };
    await tx.insert(proposalRevision).values(row);
    await recordProjectActivity(tx, {
      submissionId,
      actorId: actor.id,
      kind: "revision_submitted",
      detail: { revisionNumber: String(row.revisionNumber) },
      createdAt,
    });
    const view = asView(row);
    if (!view) return { kind: "not_found" as const };
    return { kind: "ok" as const, revision: view };
  });
}

export async function returnProposalRevision(actor: ProjectActor, submissionId: string, revisionId: string, rawNote: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const note = rawNote.trim();
  if (note.length > RETURN_NOTE_MAX) return { kind: "invalid" as const };

  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(proposalRevision)
      .where(and(eq(proposalRevision.id, revisionId), eq(proposalRevision.submissionId, submissionId)))
      .for("update")
      .limit(1);
    if (!row) return { kind: "not_found" as const };
    if (row.status !== "submitted") return { kind: "conflict" as const };

    const reviewedAt = new Date();
    await tx
      .update(proposalRevision)
      .set({
        status: "returned",
        returnNote: note.length > 0 ? note : null,
        reviewedBy: actor.id,
        reviewedAt,
      })
      .where(eq(proposalRevision.id, revisionId));
    await recordProjectActivity(tx, {
      submissionId,
      actorId: actor.id,
      kind: "revision_returned",
      detail: { revisionNumber: String(row.revisionNumber) },
      createdAt: reviewedAt,
    });

    const view = asView({ ...row, status: "returned", returnNote: note.length > 0 ? note : null, reviewedAt });
    if (!view) return { kind: "not_found" as const };
    return { kind: "ok" as const, revision: view };
  });
}

export async function approveProposalRevision(
  actor: ProjectActor,
  submissionId: string,
  revisionId: string,
  renderer: PdfRenderer,
  storage: ProposalStorage,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const [existing] = await db
    .select()
    .from(proposalRevision)
    .where(and(eq(proposalRevision.id, revisionId), eq(proposalRevision.submissionId, submissionId)))
    .limit(1);
  if (!existing) return { kind: "not_found" as const };
  if (existing.status !== "submitted") return { kind: "conflict" as const };
  const document = readProposalDocument(existing.snapshot);
  if (!document) return { kind: "failed" as const };

  let bytes: Uint8Array;
  try {
    bytes = await renderSnapshot(document, renderer);
  } catch {
    return { kind: "failed" as const };
  }

  const storageKey = proposalStorageKey(submissionId, revisionId);
  try {
    await storage.put(storageKey, bytes);
  } catch {
    return { kind: "failed" as const };
  }

  const reviewedAt = new Date();
  const updated = await db
    .update(proposalRevision)
    .set({ status: "approved", storageKey, reviewedBy: actor.id, reviewedAt })
    .where(and(eq(proposalRevision.id, revisionId), eq(proposalRevision.status, "submitted")));
  if (updated[0].affectedRows !== 1) {
    await storage.remove(storageKey);
    return { kind: "conflict" as const };
  }
  await recordProjectActivity(db, {
    submissionId,
    actorId: actor.id,
    kind: "revision_approved",
    detail: { revisionNumber: String(existing.revisionNumber) },
    createdAt: reviewedAt,
  });

  const view = asView({ ...existing, status: "approved", reviewedAt });
  if (!view) return { kind: "not_found" as const };
  return { kind: "ok" as const, revision: view };
}

export async function readRevisionPdf(
  actor: ProjectActor,
  submissionId: string,
  revisionId: string,
  renderer: PdfRenderer,
  storage: ProposalStorage,
) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const [row] = await db
    .select()
    .from(proposalRevision)
    .where(and(eq(proposalRevision.id, revisionId), eq(proposalRevision.submissionId, submissionId)))
    .limit(1);
  if (!row) return { kind: "not_found" as const };

  const filename = `proposal-${access.project.publicReference}-r${row.revisionNumber}.pdf`;
  if (row.status === "approved") {
    if (!row.storageKey) return { kind: "failed" as const };
    const stored = await storage.read(row.storageKey);
    if (!stored) return { kind: "failed" as const };
    return { kind: "ok" as const, bytes: stored, filename };
  }

  const document = readProposalDocument(row.snapshot);
  if (!document) return { kind: "failed" as const };
  try {
    const bytes = await renderSnapshot(document, renderer);
    return { kind: "ok" as const, bytes, filename };
  } catch {
    return { kind: "failed" as const };
  }
}

async function renderSnapshot(document: ProposalDocument, renderer: PdfRenderer): Promise<Uint8Array> {
  const html = renderProposalHtml(document, await questionnaireFonts());
  return renderer.render(html);
}
