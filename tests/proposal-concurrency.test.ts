import { createHash, randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import type { ProposalStorage } from "../src/server/proposals/storage";

function memoryStorage(): ProposalStorage & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(key, bytes) {
      if (files.has(key)) throw new Error("Proposal file already exists.");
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

function hash(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("approved proposal files", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { proposalRevision, submission, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  async function submittedRevision() {
    const { db } = await import("../src/server/db");
    const { proposalRevision, questionnairePublication, submission, user } = await import("../src/server/db/schema");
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
      name: "Approval Admin",
      email: `approval-${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const submissionId = randomUUID();
    const revisionId = randomUUID();
    submissionIds.push(submissionId);
    const reference = randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    await db.insert(submission).values({
      id: submissionId,
      publicReference: reference,
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_email: "ada@example.com", contact_name: "Ada" },
      stage: "New Discovery",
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
      status: "submitted",
      snapshot: document,
      submittedBy: adminId,
      createdAt: now,
    });
    return { adminId, submissionId, revisionId };
  }

  it("keeps one file when two approvals run together", async () => {
    const { approveProposalRevision, readRevisionPdf } = await import("../src/server/proposals/revisions");
    const { db } = await import("../src/server/db");
    const { proposalRevision } = await import("../src/server/db/schema");
    const { adminId, submissionId, revisionId } = await submittedRevision();
    const storage = memoryStorage();
    let n = 0;
    const renderer = {
      async render() {
        n += 1;
        return Uint8Array.from([n]);
      },
    };
    const actor = { id: adminId, role: "admin" as const };
    const [first, second] = await Promise.all([
      approveProposalRevision(actor, submissionId, revisionId, renderer, storage),
      approveProposalRevision(actor, submissionId, revisionId, renderer, storage),
    ]);
    const results = [first, second];
    expect(results.filter((result) => result.kind === "ok")).toHaveLength(1);
    expect(results.filter((result) => result.kind === "conflict")).toHaveLength(1);
    const [row] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, revisionId));
    expect(row?.status).toBe("approved");
    expect(row?.storageKey).toBeTruthy();
    const stored = storage.files.get(row?.storageKey ?? "");
    expect(stored).toBeTruthy();
    expect(storage.files.size).toBe(1);
    const approvedHash = hash(stored ?? new Uint8Array());
    const again = await approveProposalRevision(actor, submissionId, revisionId, renderer, storage);
    expect(again.kind).toBe("conflict");
    const read = await readRevisionPdf(actor, submissionId, revisionId, { async render() { return Uint8Array.from([9]); } }, storage);
    expect(read.kind).toBe("ok");
    if (read.kind === "ok") expect(hash(read.bytes)).toBe(approvedHash);
    expect(storage.files.size).toBe(1);
  });

  it("does not leave a file when return wins, and does not clear a file when approval wins", async () => {
    const { approveProposalRevision, returnProposalRevision } = await import("../src/server/proposals/revisions");
    const { db } = await import("../src/server/db");
    const { proposalRevision } = await import("../src/server/db/schema");
    const { adminId, submissionId, revisionId } = await submittedRevision();
    const storage = memoryStorage();
    const bytes = Uint8Array.from([4, 5, 6]);
    const actor = { id: adminId, role: "admin" as const };
    const [approved, returned] = await Promise.all([
      approveProposalRevision(actor, submissionId, revisionId, { async render() { return bytes; } }, storage),
      returnProposalRevision(actor, submissionId, revisionId, "Please revise the scope."),
    ]);
    const [row] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, revisionId));
    expect([approved.kind, returned.kind].sort()).toEqual(["conflict", "ok"]);
    if (row?.status === "approved") {
      expect(hash(storage.files.get(row.storageKey ?? "") ?? new Uint8Array())).toBe(hash(bytes));
      expect(await returnProposalRevision(actor, submissionId, revisionId, "Too late.")).toMatchObject({ kind: "conflict" });
      const [after] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, revisionId));
      expect(after?.storageKey).toBe(row.storageKey);
      expect(hash(storage.files.get(after?.storageKey ?? "") ?? new Uint8Array())).toBe(hash(bytes));
    } else {
      expect(row?.status).toBe("returned");
      expect(row?.storageKey).toBeNull();
      expect(storage.files.size).toBe(0);
    }
  });
});
