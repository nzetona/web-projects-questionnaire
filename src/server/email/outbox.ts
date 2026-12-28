import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, lte, notInArray, or } from "drizzle-orm";
import {
  BRIEF_EMAIL_JOB_TYPES,
  type BriefEmailJobType,
  type BriefEmailJobView,
  type EmailJobStatus,
  type EmailJobView,
} from "../../features/email/job.ts";
import { readProposalDocument } from "../../features/proposals/document.ts";
import type { Answers, Definition, Locale } from "../../features/questionnaire/types.ts";
import { briefFields, projectToRuntime } from "../../features/questionnaire/v2.ts";
import { selectedServiceName } from "../../features/staff/brief.ts";
import { db } from "../db/index.ts";
import { emailJob, proposalRevision, submission } from "../db/schema.ts";
import type { ProposalStorage } from "../proposals/storage.ts";
import { loadVersionSource } from "../questionnaire/publish.ts";
import { recordProjectActivity } from "../staff/activity.ts";
import { loadAccessibleProject, type ProjectActor } from "../staff/project.ts";
import { prepareAccountEmail } from "../auth/accounts.ts";
import { preparePasswordResetEmail } from "../auth/password-reset.ts";
import { appUrl } from "../auth/tokens.ts";
import { renderAccountEmail } from "./account-message.ts";
import { renderBriefNotificationEmail, renderBriefReceiptEmail } from "./brief-receipt-message.ts";
import { canQueueEmail, currentEmailMode, type EmailMode } from "./mode.ts";
import { renderProposalEmail } from "./proposal-message.ts";
import type { MailSender } from "./transport.ts";
import { deliveryIsUncertain } from "./uncertain.ts";

export const BRIEF_PDF_JOB_TYPES = BRIEF_EMAIL_JOB_TYPES;

export type BriefPdfRenderer = (input: {
  definition: Definition;
  answers: Answers;
  locale: Locale;
}) => Promise<Uint8Array>;

function answersOf(value: unknown): Answers {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as Answers;
}

const JOB_TYPE = "proposal";
const EARLIER_STAGES = ["New Discovery", "Call Scheduled"] as const;
const DEFAULT_CLAIM_MS = 2 * 60 * 1000;
const DEFAULT_DISPATCH_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_JOBS_PER_RUN = 25;

function retryDelay(attempts: number) {
  return Math.min(15 * 60 * 1000, 15_000 * 2 ** Math.max(0, attempts - 1));
}

const claimReset = {
  attempts: 0,
  deliveryUncertain: false,
  claimExpiresAt: null,
  claimToken: null,
  dispatchToken: null,
  nextAttemptAt: null,
};

type OwnedClaim = {
  id: string;
  claimToken: string;
  attempts: number;
};

type WorkerTiming = {
  claimMs?: number;
  dispatchMs?: number;
};

type WorkerHooks = {
  afterClaim?: (claim: OwnedClaim) => Promise<void>;
  beforeDispatch?: (claim: OwnedClaim) => Promise<void>;
};

function asStatus(value: string): EmailJobStatus | null {
  if (value === "queued" || value === "sending" || value === "accepted" || value === "failed" || value === "bounced") {
    return value;
  }
  return null;
}

function asView(row: {
  id: string;
  revisionId: string | null;
  recipient: string;
  status: string;
  deliveryUncertain?: boolean | number | null;
  error?: string | null;
  dispatchToken?: string | null;
}): EmailJobView | null {
  const status = asStatus(row.status);
  if (!status || !row.revisionId) return null;
  return {
    id: row.id,
    revisionId: row.revisionId,
    recipient: row.recipient,
    status,
    uncertain: deliveryIsUncertain({
      status,
      deliveryUncertain: row.deliveryUncertain ?? false,
      error: row.error ?? null,
    }),
    dispatchActive: Boolean(row.dispatchToken),
  };
}

function recipientAddress(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  return email;
}

function failureText(error: unknown): string {
  const message = error instanceof Error ? error.message : "The message was not accepted.";
  return message.slice(0, 500);
}

function ownedWhere(claim: OwnedClaim) {
  return and(eq(emailJob.id, claim.id), eq(emailJob.claimToken, claim.claimToken), eq(emailJob.status, "sending"));
}

function asBriefJobType(value: string): BriefEmailJobType | null {
  if (value === "brief_receipt" || value === "brief_notification") return value;
  return null;
}

function asBriefView(row: {
  id: string;
  jobType: string;
  recipient: string;
  status: string;
  deliveryUncertain?: boolean | number | null;
  error?: string | null;
  dispatchToken?: string | null;
}): BriefEmailJobView | null {
  const status = asStatus(row.status);
  const jobType = asBriefJobType(row.jobType);
  if (!status || !jobType) return null;
  return {
    id: row.id,
    jobType,
    recipient: row.recipient,
    status,
    error: row.error ?? null,
    uncertain: deliveryIsUncertain({
      status,
      deliveryUncertain: row.deliveryUncertain ?? false,
      error: row.error ?? null,
    }),
    dispatchActive: Boolean(row.dispatchToken),
  };
}

export async function loadEmailJobs(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const rows = await db
    .select({
      id: emailJob.id,
      revisionId: emailJob.revisionId,
      recipient: emailJob.recipient,
      status: emailJob.status,
      deliveryUncertain: emailJob.deliveryUncertain,
      error: emailJob.error,
      dispatchToken: emailJob.dispatchToken,
    })
    .from(emailJob)
    .where(and(eq(emailJob.submissionId, submissionId), eq(emailJob.jobType, JOB_TYPE)))
    .orderBy(asc(emailJob.createdAt));

  return { kind: "ok" as const, jobs: rows.flatMap((row) => asView(row) ?? []) };
}

export async function loadBriefEmailJobs(actor: ProjectActor, submissionId: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  const rows = await db
    .select({
      id: emailJob.id,
      jobType: emailJob.jobType,
      recipient: emailJob.recipient,
      status: emailJob.status,
      deliveryUncertain: emailJob.deliveryUncertain,
      error: emailJob.error,
      dispatchToken: emailJob.dispatchToken,
    })
    .from(emailJob)
    .where(
      and(
        eq(emailJob.submissionId, submissionId),
        inArray(emailJob.jobType, [...BRIEF_PDF_JOB_TYPES]),
        inArray(emailJob.status, ["queued", "sending", "failed", "bounced"]),
      ),
    )
    .orderBy(asc(emailJob.createdAt));

  return { kind: "ok" as const, jobs: rows.flatMap((row) => asBriefView(row) ?? []) };
}

export async function retryBriefEmailJob(
  actor: ProjectActor,
  submissionId: string,
  jobId: string,
  mode: EmailMode = currentEmailMode(),
  providerNotAccepted = false,
  dispatchAbandoned = false,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(emailJob)
      .where(
        and(
          eq(emailJob.id, jobId),
          eq(emailJob.submissionId, submissionId),
          inArray(emailJob.jobType, [...BRIEF_PDF_JOB_TYPES]),
        ),
      )
      .for("update")
      .limit(1);
    if (!existing) return { kind: "not_found" as const };
    if (mode === "disabled") return { kind: "disabled" as const };
    if (!canQueueEmail(mode)) return { kind: "unavailable" as const };

    const status = existing.status === "failed" || existing.status === "bounced" ? "queued" : existing.status;
    const uncertain = deliveryIsUncertain(existing);
    if (status !== existing.status && existing.dispatchToken && !dispatchAbandoned) {
      return { kind: "dispatch_active" as const };
    }
    if (status !== existing.status && uncertain && !providerNotAccepted) {
      return { kind: "confirmation_required" as const };
    }
    if (status !== existing.status) {
      await tx
        .update(emailJob)
        .set({ status, error: null, updatedAt: new Date(), ...claimReset })
        .where(eq(emailJob.id, existing.id));
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: uncertain || dispatchAbandoned ? "email_resend_confirmed" : "email_queued",
        detail: {
          recipient: existing.recipient,
          ...(dispatchAbandoned ? { dispatchAbandoned: true } : {}),
          ...(uncertain ? { providerNotAccepted: true } : {}),
        },
      });
    }
    const view = asBriefView(
      status !== existing.status
        ? { ...existing, status, deliveryUncertain: false, error: null, dispatchToken: null }
        : existing,
    );
    if (!view) return { kind: "not_found" as const };
    return { kind: "ok" as const, job: view };
  });
}

export async function queueProposalEmail(
  actor: ProjectActor,
  submissionId: string,
  revisionId: string,
  mode: EmailMode = currentEmailMode(),
  providerNotAccepted = false,
  dispatchAbandoned = false,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  const recipient = recipientAddress(access.project.contactEmail);
  if (!recipient) return { kind: "invalid" as const };

  return db.transaction(async (tx) => {
    const [revision] = await tx
      .select({ id: proposalRevision.id, status: proposalRevision.status })
      .from(proposalRevision)
      .where(and(eq(proposalRevision.id, revisionId), eq(proposalRevision.submissionId, submissionId)))
      .for("update")
      .limit(1);
    if (!revision) return { kind: "not_found" as const };
    if (revision.status !== "approved") return { kind: "conflict" as const };
    if (mode === "disabled") return { kind: "disabled" as const };
    if (!canQueueEmail(mode)) return { kind: "unavailable" as const };

    const [existing] = await tx
      .select()
      .from(emailJob)
      .where(
        and(eq(emailJob.revisionId, revisionId), eq(emailJob.recipient, recipient), eq(emailJob.jobType, JOB_TYPE)),
      )
      .for("update")
      .limit(1);
    if (existing) {
      const status = existing.status === "failed" || existing.status === "bounced" ? "queued" : existing.status;
      const uncertain = deliveryIsUncertain(existing);
      if (status !== existing.status && existing.dispatchToken && !dispatchAbandoned) {
        return { kind: "dispatch_active" as const };
      }
      if (status !== existing.status && uncertain && !providerNotAccepted) return { kind: "confirmation_required" as const };
      if (status !== existing.status) {
        await tx
          .update(emailJob)
          .set({ status, error: null, updatedAt: new Date(), ...claimReset })
          .where(eq(emailJob.id, existing.id));
        await recordProjectActivity(tx, {
          submissionId,
          actorId: actor.id,
          kind: uncertain || dispatchAbandoned ? "email_resend_confirmed" : "email_queued",
          detail: {
            recipient,
            ...(dispatchAbandoned ? { dispatchAbandoned: true } : {}),
            ...(uncertain ? { providerNotAccepted: true } : {}),
          },
        });
      }
      const view = asView({ ...existing, status, deliveryUncertain: false, error: null, dispatchToken: null });
      if (!view) return { kind: "not_found" as const };
      return { kind: "ok" as const, job: view };
    }

    const now = new Date();
    const row = {
      id: randomUUID(),
      submissionId,
      revisionId,
      recipient,
      jobType: JOB_TYPE,
      status: "queued",
      error: null,
      createdAt: now,
      updatedAt: now,
    };
    await tx.insert(emailJob).values(row);
    await recordProjectActivity(tx, {
      submissionId,
      actorId: actor.id,
      kind: "email_queued",
      detail: { recipient },
      createdAt: now,
    });
    const view = asView(row);
    if (!view) return { kind: "not_found" as const };
    return { kind: "ok" as const, job: view };
  });
}

export async function recordEmailBounce(jobId: string) {
  const [job] = await db
    .select({
      id: emailJob.id,
      submissionId: emailJob.submissionId,
      status: emailJob.status,
      recipient: emailJob.recipient,
    })
    .from(emailJob)
    .where(eq(emailJob.id, jobId))
    .limit(1);
  if (!job) return { kind: "not_found" as const };
  if (job.status !== "bounced") {
    await db.update(emailJob).set({ status: "bounced", updatedAt: new Date() }).where(eq(emailJob.id, jobId));
    if (job.submissionId) {
      await recordProjectActivity(db, {
        submissionId: job.submissionId,
        actorId: null,
        kind: "email_bounced",
        detail: { recipient: job.recipient ?? null },
      });
    }
  }
  if (!job.submissionId) return { kind: "ok" as const, stage: "" };

  const [submissionRow] = await db
    .select({ stage: submission.stage })
    .from(submission)
    .where(eq(submission.id, job.submissionId))
    .limit(1);
  return { kind: "ok" as const, stage: submissionRow?.stage ?? "" };
}

/**
 * Claim protocol:
 * 1. Claim one due job at a time with a unique claim_token and short lease.
 * 2. Prepare the message while owned.
 * 3. Before the provider call, atomically verify ownership + an unexpired lease, set
 *    delivery_uncertain, store dispatch_token, and renew the lease for the dispatch window.
 * 4. Send only after that transition succeeds.
 * 5. Accept/fail and project activity are gated by claim_token, with late acceptance
 *    allowed against the same dispatch_token after lease expiry.
 *
 * An open dispatch_token blocks automatic reclaim and admin retry. Admin confirmation that
 * the provider did not accept the message is not enough while that dispatch may still run;
 * the admin must also confirm the old dispatch has stopped (dispatchAbandoned). Claim tokens
 * are forwarded as provider Idempotency-Key values (keyed by dispatch_token) when sending live.
 */
export async function runEmailWorker(input: {
  mode?: EmailMode;
  transport: MailSender;
  storage: ProposalStorage;
  timing?: WorkerTiming;
  hooks?: WorkerHooks;
  excludeJobTypes?: readonly string[];
  renderBriefPdf?: BriefPdfRenderer;
}) {
  const mode = input.mode ?? currentEmailMode();
  if (mode !== "mailpit" && mode !== "live") return { claimed: 0, accepted: 0, failed: 0 };

  const claimMs = input.timing?.claimMs ?? DEFAULT_CLAIM_MS;
  const dispatchMs = input.timing?.dispatchMs ?? DEFAULT_DISPATCH_MS;
  let claimed = 0;
  let accepted = 0;
  let failed = 0;

  for (let index = 0; index < MAX_JOBS_PER_RUN; index += 1) {
    const next = await claimNextJob(claimMs, input.excludeJobTypes);
    if (!next) break;
    if (next.kind === "closed") {
      failed += 1;
      continue;
    }
    claimed += 1;
    if (input.hooks?.afterClaim) await input.hooks.afterClaim(next.claim);
    try {
      const outcome = await deliverOwnedJob(
        next.claim,
        input.transport,
        input.storage,
        dispatchMs,
        input.hooks,
        input.renderBriefPdf,
      );
      if (outcome === "accepted") accepted += 1;
      else if (outcome === "stale") {
        // Another owner already moved the job.
      } else failed += 1;
    } catch (error) {
      const marked = await markFailedOwned(next.claim, failureText(error));
      if (marked) failed += 1;
    }
  }

  return { claimed, accepted, failed };
}

async function claimNextJob(claimMs: number, excludeJobTypes?: readonly string[]) {
  const now = new Date();
  const dueWhere = or(
    and(eq(emailJob.status, "queued"), or(isNull(emailJob.nextAttemptAt), lte(emailJob.nextAttemptAt, now))),
    and(eq(emailJob.status, "sending"), lte(emailJob.claimExpiresAt, now)),
  );
  const where =
    excludeJobTypes && excludeJobTypes.length > 0
      ? and(dueWhere, notInArray(emailJob.jobType, [...excludeJobTypes]))
      : dueWhere;

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        id: emailJob.id,
        attempts: emailJob.attempts,
        status: emailJob.status,
        deliveryUncertain: emailJob.deliveryUncertain,
        dispatchToken: emailJob.dispatchToken,
      })
      .from(emailJob)
      .where(where)
      .orderBy(asc(emailJob.createdAt))
      .limit(1)
      .for("update");
    if (!row) return null;

    const expired = row.status === "sending";
    // An open dispatch may still call the provider. Close the lease without reclaiming.
    if (expired && (row.deliveryUncertain || row.dispatchToken)) {
      await tx
        .update(emailJob)
        .set({
          status: "failed",
          error: "The email provider did not confirm delivery. The message was not sent again.",
          claimToken: null,
          claimExpiresAt: null,
          deliveryUncertain: true,
          updatedAt: now,
        })
        .where(eq(emailJob.id, row.id));
      return { kind: "closed" as const };
    }
    if (row.attempts >= MAX_ATTEMPTS) {
      await tx
        .update(emailJob)
        .set({
          status: "failed",
          error: "Delivery attempts are exhausted.",
          claimToken: null,
          claimExpiresAt: null,
          dispatchToken: null,
          updatedAt: now,
        })
        .where(eq(emailJob.id, row.id));
      return { kind: "closed" as const };
    }

    const claimToken = randomUUID();
    const attempts = row.attempts + 1;
    await tx
      .update(emailJob)
      .set({
        status: "sending",
        attempts,
        claimExpiresAt: new Date(now.getTime() + claimMs),
        claimToken,
        dispatchToken: null,
        deliveryUncertain: false,
        nextAttemptAt: null,
        updatedAt: now,
      })
      .where(eq(emailJob.id, row.id));
    return { kind: "claimed" as const, claim: { id: row.id, claimToken, attempts } };
  });
}

async function deliverOwnedJob(
  claim: OwnedClaim,
  transport: MailSender,
  storage: ProposalStorage,
  dispatchMs: number,
  hooks?: WorkerHooks,
  renderBriefPdf?: BriefPdfRenderer,
) {
  const [job] = await db.select().from(emailJob).where(eq(emailJob.id, claim.id)).limit(1);
  if (!job || job.status !== "sending" || job.claimToken !== claim.claimToken) return "stale" as const;
  if (job.jobType === "password_recovery") {
    return deliverPasswordReset(claim, job.recipient, job.locale, transport, dispatchMs, hooks);
  }
  if (job.jobType === "invitation" || job.jobType === "email_change" || job.jobType === "email_notice") {
    return deliverAccountEmail(claim, job.jobType, job.recipient, job.locale, transport, dispatchMs, hooks);
  }
  if (job.jobType === "brief_receipt" || job.jobType === "brief_notification") {
    return deliverBriefEmail(
      claim,
      job.jobType,
      job.submissionId,
      job.recipient,
      job.locale,
      transport,
      dispatchMs,
      renderBriefPdf,
      hooks,
    );
  }
  const revisionId = job.revisionId;
  const submissionId = job.submissionId;
  if (!revisionId || !submissionId) {
    await markFailedOwned(claim, "The stored proposal file is missing.", {
      submissionId: job.submissionId,
      recipient: job.recipient,
    });
    return "failed" as const;
  }

  const [revision] = await db
    .select({
      storageKey: proposalRevision.storageKey,
      snapshot: proposalRevision.snapshot,
    })
    .from(proposalRevision)
    .where(eq(proposalRevision.id, revisionId))
    .limit(1);
  const document = readProposalDocument(revision?.snapshot);
  let pdf: Uint8Array | null = null;
  try {
    pdf = revision?.storageKey ? await storage.read(revision.storageKey) : null;
  } catch (error) {
    await retryLaterOwned(claim, failureText(error), { submissionId: job.submissionId, recipient: job.recipient });
    return "failed" as const;
  }
  if (!document || !pdf) {
    await markFailedOwned(claim, "The stored proposal file is missing.", {
      submissionId: job.submissionId,
      recipient: job.recipient,
    });
    return "failed" as const;
  }

  const message = renderProposalEmail(document);
  if (hooks?.beforeDispatch) await hooks.beforeDispatch(claim);
  if (!(await markUncertainOwned(claim, dispatchMs))) return "stale" as const;
  try {
    await transport.send({
      to: job.recipient,
      subject: message.subject,
      html: message.html,
      filename: message.filename,
      pdf,
      idempotencyKey: claim.claimToken,
      jobId: claim.id,
    });
  } catch (error) {
    await markFailedOwned(claim, `Uncertain delivery: ${failureText(error)}`, {
      submissionId: job.submissionId,
      recipient: job.recipient,
      keepDispatch: true,
    });
    return "failed" as const;
  }

  const accepted = await finalizeProposalAcceptance(claim, submissionId, job.recipient);
  return accepted ? ("accepted" as const) : ("stale" as const);
}

async function deliverPasswordReset(
  claim: OwnedClaim,
  recipient: string,
  locale: string | null,
  transport: MailSender,
  dispatchMs: number,
  hooks?: WorkerHooks,
) {
  const prepared = await preparePasswordResetEmail(recipient, locale === "ar" ? "ar" : "en");
  if (prepared.kind === "failed") {
    await markFailedOwned(claim, prepared.error);
    return "failed" as const;
  }

  if (hooks?.beforeDispatch) await hooks.beforeDispatch(claim);
  if (!(await markUncertainOwned(claim, dispatchMs))) return "stale" as const;
  try {
    await transport.send({
      to: recipient,
      subject: prepared.subject,
      html: prepared.html,
      idempotencyKey: claim.claimToken,
      jobId: claim.id,
    });
  } catch (error) {
    await markFailedOwned(claim, `Uncertain delivery: ${failureText(error)}`, { keepDispatch: true });
    return "failed" as const;
  }

  return (await finalizeSimpleAcceptance(claim)) ? ("accepted" as const) : ("stale" as const);
}

async function deliverAccountEmail(
  claim: OwnedClaim,
  jobType: "invitation" | "email_change" | "email_notice",
  recipient: string,
  locale: string | null,
  transport: MailSender,
  dispatchMs: number,
  hooks?: WorkerHooks,
) {
  const language = locale === "ar" ? "ar" : "en";
  const prepared = await prepareAccountEmail(jobType, recipient);
  if (prepared.kind === "failed") {
    await markFailedOwned(claim, prepared.error);
    return "failed" as const;
  }
  const message = renderAccountEmail({
    kind: jobType,
    locale: language,
    url: prepared.kind === "token" ? appUrl(prepared.purpose === "invitation" ? "/setup" : "/confirm-email", prepared.token, language) : undefined,
  });
  if (hooks?.beforeDispatch) await hooks.beforeDispatch(claim);
  if (!(await markUncertainOwned(claim, dispatchMs))) return "stale" as const;
  try {
    await transport.send({
      to: recipient,
      subject: message.subject,
      html: message.html,
      idempotencyKey: claim.claimToken,
      jobId: claim.id,
    });
  } catch (error) {
    await markFailedOwned(claim, `Uncertain delivery: ${failureText(error)}`, { keepDispatch: true });
    return "failed" as const;
  }
  return (await finalizeSimpleAcceptance(claim)) ? ("accepted" as const) : ("stale" as const);
}

async function deliverBriefEmail(
  claim: OwnedClaim,
  jobType: "brief_receipt" | "brief_notification",
  submissionId: string | null,
  recipient: string,
  locale: string | null,
  transport: MailSender,
  dispatchMs: number,
  renderBriefPdf?: BriefPdfRenderer,
  hooks?: WorkerHooks,
) {
  if (!submissionId) {
    await markFailedOwned(claim, "The submitted brief is missing.");
    return "failed" as const;
  }

  const [sub] = await db
    .select({
      id: submission.id,
      publicReference: submission.publicReference,
      versionId: submission.versionId,
      locale: submission.locale,
      answers: submission.answers,
    })
    .from(submission)
    .where(eq(submission.id, submissionId))
    .limit(1);
  if (!sub) {
    await markFailedOwned(claim, "The submitted brief is missing.", { submissionId, recipient });
    return "failed" as const;
  }

  const source = await loadVersionSource(sub.versionId);
  if (!source) {
    await markFailedOwned(claim, "The stored questionnaire version is missing.", { submissionId, recipient });
    return "failed" as const;
  }

  const language: Locale = (locale ?? sub.locale) === "ar" ? "ar" : "en";
  const answers = answersOf(sub.answers);
  const runtime = projectToRuntime(source.definition);
  const brief = briefFields(source.definition, answers);
  const serviceName = selectedServiceName(runtime, answers, language);

  let pdf: Uint8Array;
  try {
    const renderPdf: BriefPdfRenderer =
      renderBriefPdf ??
      (async ({ definition, answers: pdfAnswers, locale: pdfLocale }) => {
        const [{ buildQuestionnaireDocument }, { renderQuestionnairePdf }] = await Promise.all([
          import("../pdf/document.ts"),
          import("../pdf/puppeteer-renderer.ts"),
        ]);
        return renderQuestionnairePdf(buildQuestionnaireDocument(definition, pdfAnswers, pdfLocale));
      });
    pdf = await renderPdf({ definition: runtime, answers, locale: language });
  } catch (error) {
    await retryLaterOwned(claim, failureText(error), { submissionId, recipient });
    return "failed" as const;
  }

  const message =
    jobType === "brief_receipt"
      ? renderBriefReceiptEmail({
          locale: language,
          reference: sub.publicReference,
          clientName: brief.contactName,
          serviceName,
        })
      : renderBriefNotificationEmail({
          reference: sub.publicReference,
          submissionId,
          locale: language,
          clientName: brief.contactName,
          contactEmail: brief.contactEmail,
          projectName: brief.projectName,
          serviceName,
        });

  if (hooks?.beforeDispatch) await hooks.beforeDispatch(claim);
  if (!(await markUncertainOwned(claim, dispatchMs))) return "stale" as const;
  try {
    await transport.send({
      to: recipient,
      subject: message.subject,
      html: message.html,
      filename: message.filename,
      pdf,
      idempotencyKey: claim.claimToken,
      jobId: claim.id,
    });
  } catch (error) {
    await markFailedOwned(claim, `Uncertain delivery: ${failureText(error)}`, {
      submissionId,
      recipient,
      keepDispatch: true,
    });
    return "failed" as const;
  }

  return (await finalizeSimpleAcceptance(claim)) ? ("accepted" as const) : ("stale" as const);
}

async function markUncertainOwned(claim: OwnedClaim, dispatchMs: number) {
  const now = new Date();
  const updated = await db
    .update(emailJob)
    .set({
      deliveryUncertain: true,
      dispatchToken: claim.claimToken,
      claimExpiresAt: new Date(now.getTime() + dispatchMs),
      updatedAt: now,
    })
    .where(
      and(
        eq(emailJob.id, claim.id),
        eq(emailJob.claimToken, claim.claimToken),
        eq(emailJob.status, "sending"),
        gt(emailJob.claimExpiresAt, now),
      ),
    );
  return updated[0].affectedRows === 1;
}

async function finalizeProposalAcceptance(claim: OwnedClaim, submissionId: string, recipient: string) {
  return db.transaction(async (tx) => {
    let updated = await tx
      .update(emailJob)
      .set({
        status: "accepted",
        error: null,
        claimToken: null,
        claimExpiresAt: null,
        dispatchToken: null,
        deliveryUncertain: false,
        updatedAt: new Date(),
      })
      .where(ownedWhere(claim));
    if (updated[0].affectedRows !== 1) {
      updated = await tx
        .update(emailJob)
        .set({
          status: "accepted",
          error: null,
          claimToken: null,
          claimExpiresAt: null,
          dispatchToken: null,
          deliveryUncertain: false,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(emailJob.id, claim.id),
            eq(emailJob.dispatchToken, claim.claimToken),
            inArray(emailJob.status, ["sending", "failed"]),
          ),
        );
    }
    if (updated[0].affectedRows !== 1) return false;
    await tx
      .update(submission)
      .set({ stage: "Proposal Sent" })
      .where(and(eq(submission.id, submissionId), inArray(submission.stage, [...EARLIER_STAGES])));
    await recordProjectActivity(tx, {
      submissionId,
      actorId: null,
      kind: "email_accepted",
      detail: { recipient },
    });
    return true;
  });
}

async function finalizeSimpleAcceptance(claim: OwnedClaim) {
  let updated = await db
    .update(emailJob)
    .set({
      status: "accepted",
      error: null,
      claimToken: null,
      claimExpiresAt: null,
      dispatchToken: null,
      deliveryUncertain: false,
      updatedAt: new Date(),
    })
    .where(ownedWhere(claim));
  if (updated[0].affectedRows === 1) return true;
  updated = await db
    .update(emailJob)
    .set({
      status: "accepted",
      error: null,
      claimToken: null,
      claimExpiresAt: null,
      dispatchToken: null,
      deliveryUncertain: false,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(emailJob.id, claim.id),
        eq(emailJob.dispatchToken, claim.claimToken),
        inArray(emailJob.status, ["sending", "failed"]),
      ),
    );
  return updated[0].affectedRows === 1;
}

async function retryLaterOwned(
  claim: OwnedClaim,
  error: string,
  context?: { submissionId: string | null; recipient: string },
) {
  const [row] = await db.select({ attempts: emailJob.attempts }).from(emailJob).where(eq(emailJob.id, claim.id)).limit(1);
  const attempts = row?.attempts ?? claim.attempts;
  if (attempts >= MAX_ATTEMPTS) {
    await markFailedOwned(claim, error, context);
    return;
  }
  const now = new Date();
  await db
    .update(emailJob)
    .set({
      status: "queued",
      error,
      deliveryUncertain: false,
      claimExpiresAt: null,
      claimToken: null,
      dispatchToken: null,
      nextAttemptAt: new Date(now.getTime() + retryDelay(attempts)),
      updatedAt: now,
    })
    .where(ownedWhere(claim));
}

async function markFailedOwned(
  claim: OwnedClaim,
  error: string,
  context?: { submissionId?: string | null; recipient?: string; keepDispatch?: boolean },
) {
  // Clearing dispatch_token means this worker attempt has stopped. Recovery leaves
  // dispatch_token set so a still-running send cannot be retried until abandoned.
  const values = {
    status: "failed" as const,
    error,
    claimToken: null,
    claimExpiresAt: null,
    dispatchToken: null,
    deliveryUncertain: Boolean(context?.keepDispatch),
    updatedAt: new Date(),
  };
  let updated = await db.update(emailJob).set(values).where(ownedWhere(claim));
  if (updated[0].affectedRows !== 1) {
    updated = await db
      .update(emailJob)
      .set(values)
      .where(
        and(
          eq(emailJob.id, claim.id),
          eq(emailJob.dispatchToken, claim.claimToken),
          inArray(emailJob.status, ["sending", "failed"]),
        ),
      );
  }
  if (updated[0].affectedRows !== 1) return false;
  if (!context?.submissionId) return true;
  await recordProjectActivity(db, {
    submissionId: context.submissionId,
    actorId: null,
    kind: "email_failed",
    detail: { recipient: context.recipient ?? null },
  });
  return true;
}
