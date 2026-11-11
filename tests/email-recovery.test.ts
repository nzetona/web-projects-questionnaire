import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import type { MailSender } from "../src/server/email/transport";
import type { ProposalStorage } from "../src/server/proposals/storage";

function storageFor(files: Map<string, Uint8Array>, failRead = false): ProposalStorage {
  return {
    async put(key, bytes) {
      files.set(key, bytes);
    },
    async read(key) {
      if (failRead) throw new Error("storage unavailable");
      return files.get(key) ?? null;
    },
    async remove(key) {
      files.delete(key);
    },
  };
}

describe("email job recovery", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision, submission, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  async function approvedJob() {
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision, questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");
    const now = new Date();
    const adminId = randomUUID();
    userIds.push(adminId);
    await db.insert(user).values({
      id: adminId,
      name: "Mail Admin",
      email: `mail-${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const submissionId = randomUUID();
    const revisionId = randomUUID();
    const jobId = randomUUID();
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    const storageKey = `${submissionId}/${revisionId}/${randomUUID()}.pdf`;
    const pdf = Uint8Array.from([37, 80, 68, 70, 1]);
    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: `ada-${jobId}@example.com`, contact_name: "Ada" },
      stage: "Call Scheduled",
      ownerId: adminId,
      createdAt: now,
    });
    const document = buildProposalDocument({
      locale: "en",
      clientName: "Acme",
      reference,
      lines: [
        {
          description: "Design",
          pricingMethod: "fixed",
          hours: null,
          hourlyRate: null,
          amount: "10.00",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
          internalNotes: null,
          questionId: null,
          origin: "manual",
          catalogItemId: null,
          catalogRevision: null,
          ruleIds: [],
          sources: [],
        },
      ],
    });
    await db.insert(proposalRevision).values({
      id: revisionId,
      submissionId,
      revisionNumber: 1,
      status: "approved",
      snapshot: document,
      storageKey,
      submittedBy: adminId,
      reviewedBy: adminId,
      createdAt: now,
      reviewedAt: now,
    });
    await db.insert(emailJob).values({
      id: jobId,
      submissionId,
      revisionId,
      recipient: `ada-${jobId}@example.com`,
      jobType: "proposal",
      status: "queued",
      createdAt: now,
      updatedAt: now,
    });
    return { adminId, submissionId, revisionId, jobId, storageKey, pdf };
  }

  it("recovers an expired claim, retries storage errors, and does not resend an uncertain delivery", async () => {
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision } = await import("../src/server/db/schema");
    const { runEmailWorker } = await import("../src/server/email/outbox");
    const interrupted = await approvedJob();
    const files = new Map([[interrupted.storageKey, interrupted.pdf]]);
    await db
      .update(emailJob)
      .set({ status: "sending", claimExpiresAt: new Date(Date.now() - 60_000), deliveryUncertain: false, attempts: 1 })
      .where(eq(emailJob.id, interrupted.jobId));
    const sent: string[] = [];
    const transport: MailSender = { async send(message) { sent.push(message.to); } };
    const recovered = await runEmailWorker({ mode: "mailpit", transport, storage: storageFor(files) });
    expect(recovered.accepted).toBe(1);
    expect(sent).toEqual([`ada-${interrupted.jobId}@example.com`]);

    const uncertain = await approvedJob();
    const uncertainFiles = new Map([[uncertain.storageKey, uncertain.pdf]]);
    let uncertainReads = 0;
    await db
      .update(emailJob)
      .set({ status: "sending", claimExpiresAt: new Date(Date.now() - 60_000), deliveryUncertain: true, attempts: 1 })
      .where(eq(emailJob.id, uncertain.jobId));
    await runEmailWorker({
      mode: "mailpit",
      transport: { async send() { sent.push("unexpected"); } },
      storage: { async put() {}, async remove() {}, async read() { uncertainReads += 1; return uncertainFiles.get(uncertain.storageKey) ?? null; } },
    });
    const [closed] = await db.select().from(emailJob).where(eq(emailJob.id, uncertain.jobId));
    expect(closed?.status).toBe("failed");
    expect(closed?.error).toMatch(/not sent again/);
    expect(uncertainReads).toBe(0);
    const [unchangedPdf] = await db.select({ storageKey: proposalRevision.storageKey }).from(proposalRevision).where(eq(proposalRevision.id, uncertain.revisionId));
    expect(unchangedPdf?.storageKey).toBe(uncertain.storageKey);

    const stored = await approvedJob();
    const storedFiles = new Map([[stored.storageKey, stored.pdf]]);
    await runEmailWorker({ mode: "mailpit", transport, storage: storageFor(storedFiles, true) });
    const [waiting] = await db.select().from(emailJob).where(eq(emailJob.id, stored.jobId));
    expect(waiting?.status).toBe("queued");
    expect(waiting?.nextAttemptAt && waiting.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    await db.update(emailJob).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(emailJob.id, stored.jobId));
    await runEmailWorker({ mode: "mailpit", transport, storage: storageFor(storedFiles) });
    const [storedAccepted] = await db.select({ status: emailJob.status }).from(emailJob).where(eq(emailJob.id, stored.jobId));
    expect(storedAccepted?.status).toBe("accepted");

    const dropped = await approvedJob();
    const droppedFiles = new Map([[dropped.storageKey, dropped.pdf]]);
    await runEmailWorker({
      mode: "mailpit",
      transport: { async send() { throw new Error("connection reset"); } },
      storage: storageFor(droppedFiles),
    });
    const [uncertainJob] = await db.select().from(emailJob).where(eq(emailJob.id, dropped.jobId));
    expect(uncertainJob?.status).toBe("failed");
    expect(uncertainJob?.error).toMatch(/Uncertain delivery/);
    expect(uncertainJob?.deliveryUncertain).toBe(true);
    const before = Buffer.from(droppedFiles.get(dropped.storageKey) ?? []);
    await runEmailWorker({ mode: "mailpit", transport: { async send() { sent.push("resent"); } }, storage: storageFor(droppedFiles) });
    expect(sent).not.toContain("resent");
    expect(Buffer.from(droppedFiles.get(dropped.storageKey) ?? [])).toEqual(before);
  });

  it("lets two workers claim different jobs without sending one job twice", async () => {
    const { runEmailWorker } = await import("../src/server/email/outbox");
    const first = await approvedJob();
    const second = await approvedJob();
    const files = new Map<string, Uint8Array>([
      [first.storageKey, first.pdf],
      [second.storageKey, second.pdf],
    ]);
    const sent: string[] = [];
    const transport: MailSender = {
      async send(message) {
        await new Promise((resolve) => setTimeout(resolve, 40));
        sent.push(message.to);
      },
    };
    await Promise.all([
      runEmailWorker({ mode: "mailpit", transport, storage: storageFor(files) }),
      runEmailWorker({ mode: "mailpit", transport, storage: storageFor(files) }),
    ]);
    expect(sent.sort()).toEqual([`ada-${first.jobId}@example.com`, `ada-${second.jobId}@example.com`].sort());
  });

  it("ignores a stale worker after another claim takes ownership", async () => {
    const { db } = await import("../src/server/db");
    const { emailJob, projectActivity } = await import("../src/server/db/schema");
    const { runEmailWorker } = await import("../src/server/email/outbox");
    const job = await approvedJob();
    const files = new Map([[job.storageKey, job.pdf]]);
    const sent: string[] = [];
    let releaseA!: () => void;
    const pauseA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let aReachedDispatch = false;

    const workerA = runEmailWorker({
      mode: "mailpit",
      transport: {
        async send(message) {
          sent.push(`A:${message.to}`);
        },
      },
      storage: storageFor(files),
      timing: { claimMs: 40, dispatchMs: 200 },
      hooks: {
        beforeDispatch: async () => {
          aReachedDispatch = true;
          await pauseA;
        },
      },
    });

    for (let attempt = 0; attempt < 40 && !aReachedDispatch; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(aReachedDispatch).toBe(true);
    await db
      .update(emailJob)
      .set({ claimExpiresAt: new Date(Date.now() - 1_000) })
      .where(eq(emailJob.id, job.jobId));

    const workerB = runEmailWorker({
      mode: "mailpit",
      transport: {
        async send(message) {
          sent.push(`B:${message.to}`);
        },
      },
      storage: storageFor(files),
      timing: { claimMs: 2_000, dispatchMs: 2_000 },
    });
    await workerB;
    releaseA();
    await workerA;

    expect(sent).toEqual([`B:ada-${job.jobId}@example.com`]);
    const [accepted] = await db.select().from(emailJob).where(eq(emailJob.id, job.jobId));
    expect(accepted?.status).toBe("accepted");
    const activity = await db.select().from(projectActivity).where(eq(projectActivity.submissionId, job.submissionId));
    expect(activity.filter((row) => row.kind === "email_accepted")).toHaveLength(1);
  });

  it("does not automatically resend when a claim expires during a blocked provider call", async () => {
    const { db } = await import("../src/server/db");
    const { emailJob, projectActivity, submission } = await import("../src/server/db/schema");
    const { queueProposalEmail, runEmailWorker } = await import("../src/server/email/outbox");
    const job = await approvedJob();
    const files = new Map([[job.storageKey, job.pdf]]);
    let releaseSend!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseSend = resolve;
    });
    let sends = 0;

    const worker = runEmailWorker({
      mode: "mailpit",
      transport: {
        async send() {
          sends += 1;
          await blocked;
        },
      },
      storage: storageFor(files),
      timing: { claimMs: 30, dispatchMs: 40 },
    });

    for (let attempt = 0; attempt < 40 && sends === 0; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(sends).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const recovered = await runEmailWorker({
      mode: "mailpit",
      transport: {
        async send() {
          sends += 1;
        },
      },
      storage: storageFor(files),
      timing: { claimMs: 1_000, dispatchMs: 1_000 },
    });
    expect(recovered.accepted).toBe(0);
    const [closed] = await db.select().from(emailJob).where(eq(emailJob.id, job.jobId));
    expect(closed?.status).toBe("failed");
    expect(closed?.dispatchToken).toBeTruthy();
    expect(closed?.error).toMatch(/not sent again/);
    expect(sends).toBe(1);

    const admin = { id: job.adminId, role: "admin" as const };
    // Provider-not-accepted alone must not bypass an unresolved open dispatch.
    expect(await queueProposalEmail(admin, job.submissionId, job.revisionId, "mailpit", true)).toMatchObject({
      kind: "dispatch_active",
    });
    const [stillBlocked] = await db.select().from(emailJob).where(eq(emailJob.id, job.jobId));
    expect(stillBlocked?.status).toBe("failed");
    expect(stillBlocked?.dispatchToken).toBe(closed?.dispatchToken);

    releaseSend();
    await worker;
    expect(sends).toBe(1);
    const [afterLate] = await db.select().from(emailJob).where(eq(emailJob.id, job.jobId));
    expect(afterLate?.status).toBe("accepted");
    expect(afterLate?.dispatchToken).toBeNull();
    const [stage] = await db.select({ stage: submission.stage }).from(submission).where(eq(submission.id, job.submissionId));
    expect(stage?.stage).toBe("Proposal Sent");
    const accepted = await db.select().from(projectActivity).where(eq(projectActivity.submissionId, job.submissionId));
    expect(accepted.filter((row) => row.kind === "email_accepted")).toHaveLength(1);
  });

  it("claims the next job only when the previous owned job finishes", async () => {
    const { runEmailWorker } = await import("../src/server/email/outbox");
    const first = await approvedJob();
    const second = await approvedJob();
    const files = new Map<string, Uint8Array>([
      [first.storageKey, first.pdf],
      [second.storageKey, second.pdf],
    ]);
    const events: string[] = [];
    await runEmailWorker({
      mode: "mailpit",
      transport: {
        async send(message) {
          events.push(`send:${message.to}`);
          await new Promise((resolve) => setTimeout(resolve, 20));
        },
      },
      storage: storageFor(files),
      timing: { claimMs: 1_000, dispatchMs: 1_000 },
      hooks: {
        afterClaim: async (claim) => {
          events.push(`claim:${claim.id}`);
        },
      },
    });
    expect(events[0]?.startsWith("claim:")).toBe(true);
    expect(events[1]?.startsWith("send:")).toBe(true);
    expect(events[2]?.startsWith("claim:")).toBe(true);
    expect(events[3]?.startsWith("send:")).toBe(true);
    expect(events).toHaveLength(4);
  });
});
