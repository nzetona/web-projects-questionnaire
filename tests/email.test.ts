import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import { renderProposalEmail } from "../src/server/email/proposal-message";
import type { MailSender, OutboundMessage } from "../src/server/email/transport";
import type { ProposalStorage } from "../src/server/proposals/storage";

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

function memoryStorage(files: Map<string, Uint8Array>): ProposalStorage {
  return {
    async put(key, bytes) {
      files.set(key, bytes);
    },
    async read(key) {
      return files.get(key) ?? null;
    },
    async remove(key) {
      files.delete(key);
    },
  };
}

describe("proposal email", () => {
  it("uses the project language and leaves out internal notes", () => {
    const english = renderProposalEmail({ locale: "en", clientName: "Acme <b>", reference: "EMAILTEST0000001" });
    const arabic = renderProposalEmail({ locale: "ar", clientName: "أكمي", reference: "مرجع" });
    expect(english.subject).toBe("Proposal for Acme <b>");
    expect(english.html).toContain("Acme &lt;b&gt;");
    expect(english.html).toContain("effective-logo-light.png");
    expect(english.html).toContain("https://effective.ae/");
    expect(english.html).toContain("EMAILTEST0000001");
    expect(english.html).not.toContain("Call the client tomorrow");
    expect(english.html).not.toContain("<b>");
    expect(arabic.html).toContain('dir="rtl"');
    expect(arabic.html).toContain("عرض السعر");
    expect(arabic.html).toContain("مرحبًا أكمي،");
  });
});

describe("proposal outbox", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision, submission, submissionNote, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submissionNote).where(inArray(submissionNote.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) {
      await db.update(user).set({ status: "deactivated", deactivatedAt: new Date(), updatedAt: new Date() }).where(inArray(user.id, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("keeps one job per recipient and sets Proposal Sent only after acceptance", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision, questionnairePublication, submission, user } = await import(
      "../src/server/db/schema"
    );
    const { queueProposalEmail, recordEmailBounce, runEmailWorker } = await import("../src/server/email/outbox");
    const { addProjectNote } = await import("../src/server/staff/project");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const ownerId = randomUUID();
    const adminId = randomUUID();
    userIds.push(ownerId, adminId);
    await db.insert(user).values([
      {
        id: ownerId,
        name: "Email Owner",
        email: `email-owner-${ownerId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminId,
        name: "Email Admin",
        email: `email-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const [orphan] = await db
      .select({ id: submission.id })
      .from(submission)
      .where(eq(submission.publicReference, "EMAILTEST0000001"))
      .limit(1);
    if (orphan) {
      await db.delete(emailJob).where(eq(emailJob.submissionId, orphan.id));
      await db.delete(proposalRevision).where(eq(proposalRevision.submissionId, orphan.id));
      const { submissionNote } = await import("../src/server/db/schema");
      await db.delete(submissionNote).where(eq(submissionNote.submissionId, orphan.id));
      await db.delete(submission).where(eq(submission.id, orphan.id));
    }

    const submissionId = randomUUID();
    const revisionId = randomUUID();
    const draftId = randomUUID();
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: "Ada@Example.com", contact_name: "Ada", b_name: "Acme" },
      stage: "Call Scheduled",
      ownerId,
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
          amount: "10.01",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
          internalNotes: "Call the client tomorrow.",
          questionId: "b_name",
          origin: "manual" as const,
          catalogItemId: null,
          catalogRevision: null,
          ruleIds: [],
          sources: [],
        },
      ],
    });
    const storageKey = `${submissionId}/${revisionId}.pdf`;
    const pdf = Uint8Array.from([37, 80, 68, 70, 45, 9]);
    await db.insert(proposalRevision).values([
      {
        id: draftId,
        submissionId,
        revisionNumber: 1,
        status: "submitted",
        snapshot: document,
        submittedBy: adminId,
        createdAt: now,
      },
      {
        id: revisionId,
        submissionId,
        revisionNumber: 2,
        status: "approved",
        snapshot: document,
        storageKey,
        submittedBy: adminId,
        reviewedBy: adminId,
        createdAt: now,
        reviewedAt: now,
      },
    ]);

    const admin = { id: adminId, role: "admin" as const };
    const owner = { id: ownerId, role: "staff" as const };
    await addProjectNote(admin, submissionId, "Call the client tomorrow.");
    expect(await queueProposalEmail(owner, submissionId, revisionId, "mailpit")).toMatchObject({ kind: "forbidden" });
    expect(await queueProposalEmail(admin, submissionId, revisionId, "disabled")).toMatchObject({ kind: "disabled" });
    expect(await db.select().from(emailJob).where(eq(emailJob.submissionId, submissionId))).toHaveLength(0);
    expect(await queueProposalEmail(admin, submissionId, revisionId, "live")).toMatchObject({ kind: "unavailable" });
    expect(await queueProposalEmail(admin, submissionId, draftId, "mailpit")).toMatchObject({ kind: "conflict" });

    const queued = await queueProposalEmail(admin, submissionId, revisionId, "mailpit");
    expect(queued).toMatchObject({ kind: "ok", job: { status: "queued", recipient: "ada@example.com" } });
    if (queued.kind !== "ok") return;
    const again = await queueProposalEmail(admin, submissionId, revisionId, "mailpit");
    expect(again).toMatchObject({ kind: "ok", job: { id: queued.job.id, status: "queued" } });
    const beforeSend = await db.select().from(emailJob).where(eq(emailJob.submissionId, submissionId));
    expect(beforeSend).toHaveLength(1);

    const files = new Map<string, Uint8Array>([[storageKey, pdf]]);
    const storage = memoryStorage(files);
    const failing: MailSender = {
      async send() {
        throw new Error("mailbox unavailable");
      },
    };
    await runEmailWorker({ mode: "mailpit", transport: failing, storage });
    const [failed] = await db.select().from(emailJob).where(eq(emailJob.id, queued.job.id)).limit(1);
    const [stillScheduled] = await db.select({ stage: submission.stage }).from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(failed?.status).toBe("failed");
    expect(stillScheduled?.stage).toBe("Call Scheduled");

    expect(await queueProposalEmail(admin, submissionId, revisionId, "mailpit")).toMatchObject({ kind: "confirmation_required" });
    const [blocked] = await db.select().from(emailJob).where(eq(emailJob.id, queued.job.id)).limit(1);
    expect(blocked?.status).toBe("failed");
    const retried = await queueProposalEmail(admin, submissionId, revisionId, "mailpit", true);
    expect(retried).toMatchObject({ kind: "ok", job: { id: queued.job.id, status: "queued" } });
    const { projectActivity } = await import("../src/server/db/schema");
    const activity = await db.select().from(projectActivity).where(eq(projectActivity.submissionId, submissionId));
    expect(activity.some((row) => row.kind === "email_resend_confirmed")).toBe(true);
    const sent: OutboundMessage[] = [];
    const accepting: MailSender = {
      async send(message) {
        sent.push(message);
      },
    };
    await runEmailWorker({ mode: "mailpit", transport: accepting, storage });
    const [accepted] = await db.select().from(emailJob).where(eq(emailJob.id, queued.job.id)).limit(1);
    const [sentStage] = await db.select({ stage: submission.stage }).from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(accepted?.status).toBe("accepted");
    expect(sentStage?.stage).toBe("Proposal Sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.pdf).toEqual(pdf);
    expect(sent[0]?.html).not.toContain("Call the client tomorrow");
    expect(await db.select().from(emailJob).where(eq(emailJob.submissionId, submissionId))).toHaveLength(1);

    await db.update(emailJob).set({ status: "queued" }).where(eq(emailJob.id, queued.job.id));
    await runEmailWorker({ mode: "mailpit", transport: failing, storage });
    const [afterFailure] = await db.select({ stage: submission.stage }).from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(afterFailure?.stage).toBe("Proposal Sent");
    const bounced = await recordEmailBounce(queued.job.id);
    expect(bounced).toMatchObject({ kind: "ok", stage: "Proposal Sent" });
    expect(await db.select().from(emailJob).where(eq(emailJob.submissionId, submissionId))).toHaveLength(1);
  });
});
