import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { PdfRenderer } from "../src/server/pdf/renderer";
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

function memoryStorage(): ProposalStorage & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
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

function renderer(bytes: Uint8Array): PdfRenderer {
  return { async render() { return bytes; } };
}

describe("proposal storage", () => {
  it("keeps approved files inside the private directory", async () => {
    const { localProposalStorage } = await import("../src/server/proposals/storage");
    const root = await mkdtemp(path.join(tmpdir(), "proposal-"));
    try {
      const storage = localProposalStorage(root);
      const id = "11111111-1111-4111-8111-111111111111";
      const { writeFile, mkdir } = await import("node:fs/promises");
      await mkdir(root + "/" + id, { recursive: true });
      await writeFile(`${root}/${id}/${id}.pdf`, Uint8Array.from([9]));
      expect(Buffer.from((await storage.read(`${id}/${id}.pdf`)) ?? [])).toEqual(Buffer.from([9]));
      const key = `${id}/${id}/${id}.pdf`;
      await storage.put(key, Uint8Array.from([1]));
      await expect(storage.put(key, Uint8Array.from([2]))).rejects.toThrow();
      expect(Buffer.from((await storage.read(key)) ?? [])).toEqual(Buffer.from([1]));
      await expect(storage.put(`../${id}.pdf`, Uint8Array.from([2]))).rejects.toThrow(/Invalid proposal storage key/);
      expect(await storage.read("../secret.pdf")).toBeNull();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe("proposal revisions", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob, estimateLine, proposalRevision, submission, submissionNote, user } = await import(
      "../src/server/db/schema"
    );
    if (submissionIds.length > 0) {
      await db.delete(emailJob).where(inArray(emailJob.submissionId, submissionIds));
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, submissionIds));
      await db.delete(submissionNote).where(inArray(submissionNote.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  it("freezes a revision, starts a new one after an edit, and stores the approved file", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { proposalRevision, questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const { addEstimateLine } = await import("../src/server/staff/estimate");
    const { addProjectNote } = await import("../src/server/staff/project");
    const { approveProposalRevision, readRevisionPdf, returnProposalRevision, submitProposalRevision } = await import(
      "../src/server/proposals/revisions"
    );
    const { queueProposalEmail } = await import("../src/server/email/outbox");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const ownerId = randomUUID();
    const otherId = randomUUID();
    const adminId = randomUUID();
    userIds.push(ownerId, otherId, adminId);
    await db.insert(user).values([
      {
        id: ownerId,
        name: "Revision Owner",
        email: `revision-owner-${ownerId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: otherId,
        name: "Revision Other",
        email: `revision-other-${otherId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminId,
        name: "Revision Admin",
        email: `revision-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    await db.insert(submission).values({
      id: submissionId,
      publicReference: "REVTEST000000001",
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_name: "Ada", contact_email: "ada@example.com", b_name: "Acme" },
      stage: "Call Scheduled",
      ownerId,
      createdAt: now,
    });

    const owner = { id: ownerId, role: "staff" as const };
    const other = { id: otherId, role: "staff" as const };
    const admin = { id: adminId, role: "admin" as const };
    expect(await submitProposalRevision(owner, submissionId)).toMatchObject({ kind: "empty" });
    await addProjectNote(admin, submissionId, "Call the client tomorrow.");
    await addEstimateLine(owner, submissionId, {
      description: "Design",
      pricingMethod: "fixed",
      amount: "10.005",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      questionId: "b_name",
    });
    await addEstimateLine(owner, submissionId, {
      description: "Hosting",
      pricingMethod: "fixed",
      amount: "50",
      billingFrequency: "once",
      billingParty: "provider",
      showOnProposal: true,
    });
    await addEstimateLine(owner, submissionId, {
      description: "Research",
      pricingMethod: "hourly",
      hours: "2.25",
      hourlyRate: "64",
      billingFrequency: "monthly",
      billingParty: "effective",
      showOnProposal: true,
      internalNotes: "internal-only",
      questionId: "secret_question",
    });

    expect(await submitProposalRevision(other, submissionId)).toMatchObject({ kind: "forbidden" });
    const first = await submitProposalRevision(owner, submissionId);
    expect(first).toMatchObject({ kind: "ok", revision: { number: 1, status: "submitted" } });
    if (first.kind !== "ok") return;

    const [stored] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, first.revision.id)).limit(1);
    const snapshot = JSON.stringify(stored?.snapshot);
    const pricing = JSON.stringify(stored?.pricingSnapshot);
    expect(snapshot).toContain("Hosting");
    expect(snapshot).toContain("50.00");
    expect(snapshot).toContain("144.00");
    expect(snapshot).toContain("Monthly");
    expect(snapshot).not.toContain("Call the client tomorrow");
    expect(snapshot).not.toContain("b_name");
    expect(snapshot).not.toContain("2.25");
    expect(snapshot).not.toContain("64.00");
    expect(snapshot).not.toContain("internal-only");
    expect(snapshot).not.toContain("secret_question");
    expect(pricing).toContain("2.25");
    expect(pricing).toContain("64.00");
    expect(pricing).toContain("internal-only");
    const parsed = typeof stored?.snapshot === "string" ? JSON.parse(stored.snapshot) : stored?.snapshot;
    expect(parsed.totals[0].amount).toBe("10.01");
    expect(parsed.totals.find((total: { cadence: string; party: string }) => total.cadence === "monthly" && total.party === "effective").amount).toBe("144.00");
    expect(await submitProposalRevision(owner, submissionId)).toMatchObject({ kind: "pending" });

    await addEstimateLine(owner, submissionId, {
      description: "Copy",
      pricingMethod: "fixed",
      amount: "5",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    const returned = await returnProposalRevision(admin, submissionId, first.revision.id, "Add the copy line.");
    expect(returned).toMatchObject({ kind: "ok", revision: { status: "returned", returnNote: "Add the copy line." } });
    const [afterReturn] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, first.revision.id)).limit(1);
    expect(JSON.stringify(afterReturn?.snapshot)).toBe(snapshot);
    expect(JSON.stringify(afterReturn?.snapshot)).not.toContain("Add the copy line.");

    const second = await submitProposalRevision(owner, submissionId);
    expect(second).toMatchObject({ kind: "ok", revision: { number: 2, status: "submitted" } });
    if (second.kind !== "ok") return;
    const [secondRow] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, second.revision.id)).limit(1);
    expect(JSON.stringify(secondRow?.snapshot)).toContain("15.01");
    expect(JSON.stringify(secondRow?.snapshot)).toContain("Copy");
    const [firstStill] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, first.revision.id)).limit(1);
    expect(JSON.stringify(firstStill?.snapshot)).not.toContain("15.01");

    const storage = memoryStorage();
    const approvedBytes = Uint8Array.from([37, 80, 68, 70, 45, 1]);
    expect(
      await approveProposalRevision(other, submissionId, second.revision.id, renderer(approvedBytes), storage),
    ).toMatchObject({ kind: "forbidden" });
    expect(
      await approveProposalRevision(admin, submissionId, first.revision.id, renderer(approvedBytes), storage),
    ).toMatchObject({ kind: "conflict" });
    const approved = await approveProposalRevision(
      admin,
      submissionId,
      second.revision.id,
      renderer(approvedBytes),
      storage,
    );
    expect(approved).toMatchObject({ kind: "ok", revision: { status: "approved" } });
    expect(storage.files.size).toBe(1);
    expect([...storage.files.values()][0]).toEqual(approvedBytes);

    const read = await readRevisionPdf(
      owner,
      submissionId,
      second.revision.id,
      renderer(Uint8Array.from([9, 9, 9])),
      storage,
    );
    expect(read).toMatchObject({ kind: "ok", filename: "proposal-REVTEST000000001-r2.pdf" });
    if (read.kind === "ok") expect(read.bytes).toEqual(approvedBytes);
    expect(await readRevisionPdf(other, submissionId, second.revision.id, renderer(approvedBytes), storage)).toMatchObject({
      kind: "forbidden",
    });

    const approvedSnapshot = JSON.stringify(secondRow?.snapshot);
    const approvedPricing = JSON.stringify(secondRow?.pricingSnapshot);
    await addEstimateLine(owner, submissionId, {
      description: "Extra",
      pricingMethod: "fixed",
      amount: "7",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    const [approvedStill] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, second.revision.id)).limit(1);
    expect(JSON.stringify(approvedStill?.snapshot)).toBe(approvedSnapshot);
    expect(JSON.stringify(approvedStill?.pricingSnapshot)).toBe(approvedPricing);
    expect(approvedSnapshot).not.toContain("Extra");
    expect(await queueProposalEmail(admin, submissionId, second.revision.id, "mailpit")).toMatchObject({
      kind: "ok",
      job: { status: "queued" },
    });

    const third = await submitProposalRevision(owner, submissionId);
    expect(third).toMatchObject({ kind: "ok", revision: { number: 3, status: "submitted" } });
    if (third.kind !== "ok") return;
    expect(await queueProposalEmail(admin, submissionId, third.revision.id, "mailpit")).toMatchObject({ kind: "conflict" });
    const thirdApproved = await approveProposalRevision(
      admin,
      submissionId,
      third.revision.id,
      renderer(Uint8Array.from([37, 80, 68, 70, 45, 3])),
      storage,
    );
    expect(thirdApproved).toMatchObject({ kind: "ok", revision: { status: "approved" } });
    const [thirdRow] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, third.revision.id)).limit(1);
    expect(JSON.stringify(thirdRow?.snapshot)).toContain("Extra");
    expect(JSON.stringify(thirdRow?.snapshot)).toContain("22.01");
    const [secondStill] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, second.revision.id)).limit(1);
    expect(JSON.stringify(secondStill?.snapshot)).toBe(approvedSnapshot);
    expect(JSON.stringify(secondStill?.snapshot)).not.toContain("22.01");
  });
});
