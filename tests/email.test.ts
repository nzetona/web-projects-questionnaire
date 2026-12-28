import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import { renderAccountEmail } from "../src/server/email/account-message";
import { renderBriefNotificationEmail, renderBriefReceiptEmail } from "../src/server/email/brief-receipt-message";
import { renderProposalEmail } from "../src/server/email/proposal-message";
import { resendSender, type MailSender, type OutboundMessage, type ResendEmailClient } from "../src/server/email/transport";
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
    expect(english.html).not.toMatch(/<table\b[^>]*\balign="/i);
    expect(arabic.html).not.toMatch(/<table\b[^>]*\balign="/i);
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
    const [requeued] = await db.select().from(emailJob).where(eq(emailJob.id, queued.job.id)).limit(1);
    expect(requeued?.attempts).toBe(0);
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

function signWebhookPayload(secret: string, id: string, timestamp: string, payload: string) {
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const digest = createHmac("sha256", key).update(`${id}.${timestamp}.${payload}`).digest("base64");
  return `v1,${digest}`;
}

describe("resend transport, live outbox, webhooks, cron, and account templates", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, proposalRevision, submission, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) {
      await db.update(user).set({ status: "deactivated", deactivatedAt: new Date(), updatedAt: new Date() }).where(inArray(user.id, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("renders branded account emails in English and Arabic with escaped links", () => {
    const inviteEn = renderAccountEmail({
      kind: "invitation",
      locale: "en",
      url: "https://example.com/setup?token=abc<1>&locale=en",
    });
    expect(inviteEn.subject).toBe("Set up your Effective account");
    expect(inviteEn.html).toContain("effective-logo-light.png");
    expect(inviteEn.html).toContain("https://effective.ae/");
    expect(inviteEn.html).toContain("Choose a password");
    expect(inviteEn.html).toContain("abc&lt;1&gt;&amp;locale=en");
    expect(inviteEn.html).not.toContain("abc<1>");
    expect(inviteEn.html).toContain("If the button does not work, copy and paste this link into your browser:");
    expect(inviteEn.html.match(/abc&lt;1&gt;&amp;locale=en/g)).toHaveLength(3);
    expect(inviteEn.html).not.toMatch(/<table\b[^>]*\balign="/i);

    const inviteAr = renderAccountEmail({
      kind: "invitation",
      locale: "ar",
      url: "https://example.com/setup?token=tok123&locale=ar",
    });
    expect(inviteAr.html).toContain('dir="rtl"');
    expect(inviteAr.html).toContain("اختيار كلمة المرور");
    expect(inviteAr.html).not.toMatch(/<table\b[^>]*\balign="/i);

    const changeEn = renderAccountEmail({
      kind: "email_change",
      locale: "en",
      url: "https://example.com/confirm-email?token=tok456&locale=en",
    });
    expect(changeEn.html).toContain("Confirm email");
    expect(changeEn.html).not.toMatch(/<table\b[^>]*\balign="/i);

    const noticeAr = renderAccountEmail({ kind: "email_notice", locale: "ar" });
    expect(noticeAr.html).toContain('dir="rtl"');
    expect(noticeAr.html).toContain("حالة الحساب");
    expect(noticeAr.html).not.toMatch(/<table\b[^>]*\balign="/i);
  });

  it("sends idempotencyKey, tags, replyTo, and base64 PDF attachments via resendSender", async () => {
    const calls: { payload: unknown; options: unknown }[] = [];
    const mockClient: ResendEmailClient = {
      emails: {
        async send(payload, options) {
          calls.push({ payload, options });
          return { data: { id: "re_msg_123" }, error: null, headers: null };
        },
      },
    };
    const sender = resendSender({
      apiKey: "re_test_key",
      from: "Effective <test@example.com>",
      replyTo: "reply@example.com",
      client: mockClient,
    });
    const pdf = Uint8Array.from([37, 80, 68, 70]);
    await sender.send({
      to: "client@example.com",
      subject: "Proposal",
      html: "<p>Hello</p>",
      filename: "proposal-REF1.pdf",
      pdf,
      idempotencyKey: "dispatch-uuid-1",
      jobId: "job-uuid-1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.payload).toEqual({
      from: "Effective <test@example.com>",
      to: ["client@example.com"],
      replyTo: "reply@example.com",
      subject: "Proposal",
      html: "<p>Hello</p>",
      attachments: [{ filename: "proposal-REF1.pdf", content: Buffer.from(pdf).toString("base64") }],
      tags: [{ name: "job_id", value: "job-uuid-1" }],
    });
    expect(calls[0]?.options).toEqual({ idempotencyKey: "dispatch-uuid-1" });

    const failingSender = resendSender({
      apiKey: "re_test_key",
      from: "Effective <test@example.com>",
      client: {
        emails: {
          async send() {
            return { data: null, error: { name: "validation_error", message: "Invalid sender", statusCode: 422 }, headers: null };
          },
        },
      },
    });
    await expect(
      failingSender.send({ to: "client@example.com", subject: "Hi", html: "<p>Hi</p>" }),
    ).rejects.toThrow("Invalid sender");
  });

  it("queues and delivers live jobs with idempotencyKey, handles signed bounce webhooks idempotently, and guards cron", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, projectActivity, proposalRevision, questionnairePublication, submission, user } = await import(
      "../src/server/db/schema"
    );
    const { queueProposalEmail, runEmailWorker } = await import("../src/server/email/outbox");
    const { POST: resendWebhook } = await import("../src/app/api/webhooks/resend/route");
    const { GET: cronEmailWorker } = await import("../src/app/api/cron/email-worker/route");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const adminId = randomUUID();
    const submissionId = randomUUID();
    const revisionId = randomUUID();
    userIds.push(adminId);
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();

    await db.insert(user).values({
      id: adminId,
      name: "Live Email Admin",
      email: `live-admin-${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: "client-live@example.com", contact_name: "Ada", b_name: "Acme" },
      stage: "Call Scheduled",
      createdAt: now,
    });
    const document = buildProposalDocument({ locale: "en", clientName: "Acme", reference, lines: [] });
    const storageKey = `${submissionId}/${revisionId}.pdf`;
    const pdf = Uint8Array.from([37, 80, 68, 70, 45]);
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

    const prevKey = process.env.RESEND_API_KEY;
    const prevFrom = process.env.EMAIL_FROM;
    const prevWebhookSecret = process.env.RESEND_WEBHOOK_SECRET;
    const prevCronSecret = process.env.CRON_SECRET;

    try {
      process.env.RESEND_API_KEY = "re_test_live";
      process.env.EMAIL_FROM = "Effective <proposals@example.com>";

      const queued = await queueProposalEmail({ id: adminId, role: "admin" }, submissionId, revisionId, "live");
      expect(queued).toMatchObject({ kind: "ok", job: { status: "queued" } });
      if (queued.kind !== "ok") return;

      const sent: OutboundMessage[] = [];
      const transport: MailSender = {
        async send(message) {
          sent.push(message);
        },
      };
      const storage = memoryStorage(new Map([[storageKey, pdf]]));
      const worked = await runEmailWorker({ mode: "live", transport, storage });
      expect(worked).toEqual({ claimed: 1, accepted: 1, failed: 0 });
      expect(sent[0]?.idempotencyKey).toBeTruthy();
      expect(sent[0]?.jobId).toBe(queued.job.id);
      expect(sent[0]?.pdf).toEqual(pdf);

      delete process.env.RESEND_WEBHOOK_SECRET;
      expect(
        (
          await resendWebhook(
            new Request("http://localhost/api/webhooks/resend", { method: "POST", body: "{}" }),
          )
        ).status,
      ).toBe(503);

      const secret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
      process.env.RESEND_WEBHOOK_SECRET = secret;
      const payload = JSON.stringify({
        type: "email.bounced",
        created_at: now.toISOString(),
        data: {
          created_at: now.toISOString(),
          email_id: "re_msg_1",
          message_id: "<msg@example.com>",
          from: "Effective <proposals@example.com>",
          to: ["client-live@example.com"],
          subject: "Proposal for Acme",
          tags: { job_id: queued.job.id },
        },
      });
      const timestamp = String(Math.floor(Date.now() / 1000));
      const msgId = `msg_${randomUUID()}`;

      const badSigRes = await resendWebhook(
        new Request("http://localhost/api/webhooks/resend", {
          method: "POST",
          headers: {
            "svix-id": msgId,
            "svix-timestamp": timestamp,
            "svix-signature": "v1,invalid",
          },
          body: payload,
        }),
      );
      expect(badSigRes.status).toBe(400);

      const validSig = signWebhookPayload(secret, msgId, timestamp, payload);
      const okRes = await resendWebhook(
        new Request("http://localhost/api/webhooks/resend", {
          method: "POST",
          headers: {
            "svix-id": msgId,
            "svix-timestamp": timestamp,
            "svix-signature": validSig,
          },
          body: payload,
        }),
      );
      expect(okRes.status).toBe(200);

      const dupRes = await resendWebhook(
        new Request("http://localhost/api/webhooks/resend", {
          method: "POST",
          headers: {
            "svix-id": msgId,
            "svix-timestamp": timestamp,
            "svix-signature": validSig,
          },
          body: payload,
        }),
      );
      expect(dupRes.status).toBe(200);

      const [bouncedJob] = await db.select().from(emailJob).where(eq(emailJob.id, queued.job.id)).limit(1);
      expect(bouncedJob?.status).toBe("bounced");
      const bounceActivities = await db
        .select()
        .from(projectActivity)
        .where(and(eq(projectActivity.submissionId, submissionId), eq(projectActivity.kind, "email_bounced")));
      expect(bounceActivities).toHaveLength(1);

      delete process.env.CRON_SECRET;
      expect((await cronEmailWorker(new Request("http://localhost/api/cron/email-worker"))).status).toBe(503);

      process.env.CRON_SECRET = "cron-secret-123";
      expect(
        (
          await cronEmailWorker(
            new Request("http://localhost/api/cron/email-worker", {
              headers: { authorization: "Bearer wrong" },
            }),
          )
        ).status,
      ).toBe(401);

      const cronOk = await cronEmailWorker(
        new Request("http://localhost/api/cron/email-worker", {
          headers: { authorization: "Bearer cron-secret-123" },
        }),
      );
      expect(cronOk.status).toBe(200);
      expect(await cronOk.json()).toEqual({ claimed: 0, accepted: 0, failed: 0 });
    } finally {
      if (prevKey === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = prevKey;
      if (prevFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevFrom;
      if (prevWebhookSecret === undefined) delete process.env.RESEND_WEBHOOK_SECRET;
      else process.env.RESEND_WEBHOOK_SECRET = prevWebhookSecret;
      if (prevCronSecret === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = prevCronSecret;
    }
  });

  it("renders EN/AR brief receipt and team notification emails with escaped fields", () => {
    const receiptEn = renderBriefReceiptEmail({
      locale: "en",
      reference: "BRIEFREF12345678",
      clientName: "Ada <Studio>",
      serviceName: "Business Website",
    });
    expect(receiptEn.subject).toBe("We received your project brief (BRIEFREF12345678)");
    expect(receiptEn.filename).toBe("questionnaire-BRIEFREF12345678.pdf");
    expect(receiptEn.html).toContain("Ada &lt;Studio&gt;");
    expect(receiptEn.html).not.toContain("Ada <Studio>");
    expect(receiptEn.html).toContain("Business Website");
    expect(receiptEn.html).toContain("BRIEFREF12345678");
    expect(receiptEn.html).not.toMatch(/<table\b[^>]*\balign="/i);

    const receiptAr = renderBriefReceiptEmail({
      locale: "ar",
      reference: "BRIEFREF12345678",
      clientName: "سارة",
      serviceName: "متجر إلكتروني",
    });
    expect(receiptAr.subject).toBe("استلمنا ملخص مشروعك (BRIEFREF12345678)");
    expect(receiptAr.filename).toBe("questionnaire-BRIEFREF12345678.pdf");
    expect(receiptAr.html).toContain('dir="rtl"');
    expect(receiptAr.html).toContain("مرحبًا سارة،");
    expect(receiptAr.html).toContain("متجر إلكتروني");
    expect(receiptAr.html).not.toMatch(/<table\b[^>]*\balign="/i);

    const notify = renderBriefNotificationEmail({
      reference: "BRIEFREF12345678",
      submissionId: "sub-id-42",
      locale: "ar",
      clientName: "Ada <Studio>",
      contactEmail: "ada@example.com",
      projectName: "Acme <Corp>",
      serviceName: "E-commerce",
    });
    expect(notify.subject).toBe("New project brief: Acme <Corp> (BRIEFREF12345678)");
    expect(notify.filename).toBe("questionnaire-BRIEFREF12345678.pdf");
    expect(notify.html).toContain("Reference");
    expect(notify.html).toContain("BRIEFREF12345678");
    expect(notify.html).toContain("Client");
    expect(notify.html).toContain("Ada &lt;Studio&gt;");
    expect(notify.html).toContain("Email");
    expect(notify.html).toContain("ada@example.com");
    expect(notify.html).toContain("Project");
    expect(notify.html).toContain("Acme &lt;Corp&gt;");
    expect(notify.html).toContain("Service");
    expect(notify.html).toContain("E-commerce");
    expect(notify.html).toContain("Language");
    expect(notify.html).toContain("Arabic");
    expect(notify.html).toContain("/staff/projects/sub-id-42");
    expect(notify.html).not.toContain(" | ");
    expect(notify.html).not.toMatch(/<table\b[^>]*\balign="/i);
  });

  it("delivers brief_receipt and brief_notification with PDF attachments and respects excludeJobTypes", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, questionnairePublication, submission } = await import("../src/server/db/schema");
    const { BRIEF_PDF_JOB_TYPES, runEmailWorker } = await import("../src/server/email/outbox");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    const receiptJobId = randomUUID();
    const notifyJobId = randomUUID();

    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: "same@example.com", contact_name: "Ada", b_name: "Acme" },
      stage: "New Discovery",
      createdAt: now,
    });

    await db.insert(emailJob).values([
      {
        id: receiptJobId,
        submissionId,
        revisionId: null,
        recipient: "same@example.com",
        jobType: "brief_receipt",
        locale: "en",
        status: "queued",
        error: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: notifyJobId,
        submissionId,
        revisionId: null,
        recipient: "same@example.com",
        jobType: "brief_notification",
        locale: "en",
        status: "queued",
        error: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const sent: OutboundMessage[] = [];
    const transport: MailSender = {
      async send(message) {
        sent.push(message);
      },
    };
    const storage = memoryStorage(new Map());
    const briefPdf = Uint8Array.from([37, 80, 68, 70, 45, 66, 82]);
    let renderCalls = 0;
    const renderBriefPdf = async () => {
      renderCalls += 1;
      return briefPdf;
    };

    const skipped = await runEmailWorker({
      mode: "live",
      transport,
      storage,
      excludeJobTypes: BRIEF_PDF_JOB_TYPES,
      renderBriefPdf,
    });
    expect(skipped).toEqual({ claimed: 0, accepted: 0, failed: 0 });
    expect(renderCalls).toBe(0);
    expect(sent).toHaveLength(0);

    const delivered = await runEmailWorker({
      mode: "live",
      transport,
      storage,
      renderBriefPdf,
    });
    expect(delivered).toEqual({ claimed: 2, accepted: 2, failed: 0 });
    expect(renderCalls).toBe(2);
    expect(sent).toHaveLength(2);

    for (const msg of sent) {
      expect(msg.to).toBe("same@example.com");
      expect(msg.filename).toBe(`questionnaire-${reference}.pdf`);
      expect(msg.pdf).toEqual(briefPdf);
      expect(msg.idempotencyKey).toBeTruthy();
    }
    const receiptSent = sent.find((m) => m.jobId === receiptJobId);
    const notifySent = sent.find((m) => m.jobId === notifyJobId);
    expect(receiptSent?.html).toContain("Your project brief has been received");
    expect(notifySent?.html).toContain("New project brief received");
    expect(notifySent?.html).toContain(`/staff/projects/${submissionId}`);

    const jobs = await db.select().from(emailJob).where(eq(emailJob.submissionId, submissionId));
    expect(jobs).toHaveLength(2);
    expect(jobs.every((job) => job.status === "accepted")).toBe(true);

    const [subAfter] = await db.select({ stage: submission.stage }).from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(subAfter?.stage).toBe("New Discovery");
  });

  it("exposes failed brief email jobs, resets attempts on admin retry, and delivers them", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, projectActivity, questionnairePublication, submission, user } = await import(
      "../src/server/db/schema"
    );
    const { loadBriefEmailJobs, retryBriefEmailJob, runEmailWorker } = await import("../src/server/email/outbox");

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
        name: "Brief Owner",
        email: `brief-owner-${ownerId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminId,
        name: "Brief Admin",
        email: `brief-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    const failedJobId = randomUUID();
    const uncertainJobId = randomUUID();
    const acceptedJobId = randomUUID();

    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: "client@example.com", contact_name: "Ada", b_name: "Acme" },
      ownerId,
      stage: "New Discovery",
      createdAt: now,
    });

    await db.insert(emailJob).values([
      {
        id: failedJobId,
        submissionId,
        revisionId: null,
        recipient: "client@example.com",
        jobType: "brief_receipt",
        locale: "en",
        status: "failed",
        attempts: 5,
        error: "Delivery attempts are exhausted.",
        deliveryUncertain: false,
        dispatchToken: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: uncertainJobId,
        submissionId,
        revisionId: null,
        recipient: "team@example.com",
        jobType: "brief_notification",
        locale: "en",
        status: "failed",
        attempts: 5,
        error: "Uncertain delivery: timeout",
        deliveryUncertain: true,
        dispatchToken: randomUUID(),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: acceptedJobId,
        submissionId,
        revisionId: null,
        recipient: "done@example.com",
        jobType: "brief_receipt",
        locale: "en",
        status: "accepted",
        attempts: 1,
        error: null,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const admin = { id: adminId, role: "admin" as const };
    const owner = { id: ownerId, role: "staff" as const };

    const loaded = await loadBriefEmailJobs(owner, submissionId);
    expect(loaded.kind).toBe("ok");
    if (loaded.kind !== "ok") return;
    expect(loaded.jobs.map((job) => job.id).sort()).toEqual([failedJobId, uncertainJobId].sort());
    expect(loaded.jobs.find((job) => job.id === uncertainJobId)).toMatchObject({
      uncertain: true,
      dispatchActive: true,
    });

    expect(await retryBriefEmailJob(owner, submissionId, failedJobId, "mailpit")).toMatchObject({ kind: "forbidden" });
    expect(await retryBriefEmailJob(admin, submissionId, failedJobId, "disabled")).toMatchObject({ kind: "disabled" });
    expect(await retryBriefEmailJob(admin, submissionId, uncertainJobId, "mailpit")).toMatchObject({
      kind: "dispatch_active",
    });
    expect(await retryBriefEmailJob(admin, submissionId, uncertainJobId, "mailpit", false, true)).toMatchObject({
      kind: "confirmation_required",
    });

    const retried = await retryBriefEmailJob(admin, submissionId, failedJobId, "mailpit");
    expect(retried).toMatchObject({ kind: "ok", job: { id: failedJobId, status: "queued", uncertain: false, dispatchActive: false } });
    const [requeued] = await db.select().from(emailJob).where(eq(emailJob.id, failedJobId)).limit(1);
    expect(requeued?.attempts).toBe(0);
    expect(requeued?.error).toBeNull();

    const retriedUncertain = await retryBriefEmailJob(admin, submissionId, uncertainJobId, "mailpit", true, true);
    expect(retriedUncertain).toMatchObject({
      kind: "ok",
      job: { id: uncertainJobId, status: "queued", uncertain: false, dispatchActive: false },
    });
    const [requeuedUncertain] = await db.select().from(emailJob).where(eq(emailJob.id, uncertainJobId)).limit(1);
    expect(requeuedUncertain?.attempts).toBe(0);

    const activity = await db.select().from(projectActivity).where(eq(projectActivity.submissionId, submissionId));
    expect(activity.some((row) => row.kind === "email_queued")).toBe(true);
    expect(activity.some((row) => row.kind === "email_resend_confirmed")).toBe(true);

    const sent: OutboundMessage[] = [];
    const delivered = await runEmailWorker({
      mode: "mailpit",
      transport: {
        async send(message) {
          sent.push(message);
        },
      },
      storage: memoryStorage(new Map()),
      renderBriefPdf: async () => Uint8Array.from([37, 80, 68, 70]),
    });
    expect(delivered).toEqual({ claimed: 2, accepted: 2, failed: 0 });
    expect(sent).toHaveLength(2);

    const after = await loadBriefEmailJobs(admin, submissionId);
    expect(after).toEqual({ kind: "ok", jobs: [] });
  });
});
