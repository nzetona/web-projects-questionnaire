import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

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

describe("archive users", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];
  const recipients: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountAudit, accountToken, emailJob, projectActivity, proposalRevision, session, submission, submissionNote, user } =
      await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(projectActivity).where(inArray(projectActivity.submissionId, submissionIds));
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submissionNote).where(inArray(submissionNote.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (recipients.length > 0) await db.delete(emailJob).where(inArray(emailJob.recipient, recipients));
    if (userIds.length > 0) {
      await db.delete(accountToken).where(inArray(accountToken.userId, userIds));
      await db.delete(session).where(inArray(session.userId, userIds));
      await db.delete(accountAudit).where(inArray(accountAudit.targetUserId, userIds));
      await db.delete(accountAudit).where(inArray(accountAudit.actorId, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("handles project reassignment and unassignment during archive", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser } = await import("../src/server/auth/accounts");

    const admin = await createStaffAccount({
      email: `archive-admin-1-${randomUUID()}@example.com`,
      name: "TEST archive admin 1",
      password: "test-password",
      role: "admin",
    });
    const staff1 = await createStaffAccount({
      email: `archive-staff-1-${randomUUID()}@example.com`,
      name: "TEST archive staff 1",
      password: "test-password",
      role: "staff",
    });
    const staff2 = await createStaffAccount({
      email: `archive-staff-2-${randomUUID()}@example.com`,
      name: "TEST archive staff 2",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staff1.id, staff2.id);

    const adminActor = { id: admin.id, role: "admin" as const };
    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    const sub1 = randomUUID();
    const sub2 = randomUUID();
    submissionIds.push(sub1, sub2);

    await db.insert(submission).values([
      {
        id: sub1,
        publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
        versionId: pub.versionId,
        locale: "en",
        serviceId: "business",
        answers: { b_name: "Sub 1" },
        stage: "New Discovery",
        ownerId: staff1.id,
        createdAt: new Date(),
      },
      {
        id: sub2,
        publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
        versionId: pub.versionId,
        locale: "en",
        serviceId: "business",
        answers: { b_name: "Sub 2" },
        stage: "Call Scheduled",
        ownerId: staff1.id,
        createdAt: new Date(),
      },
    ]);

    // Deactivate staff1 first (keep assignments to test archive with assignments)
    expect(await deactivateUser(adminActor, staff1.id, "test-password", "keep")).toMatchObject({ kind: "ok" });

    // Reject archive if assignmentAction is "keep" when assignments exist
    // @ts-expect-error test invalid option
    const keepAttempt = await archiveUser(adminActor, staff1.id, "test-password", "keep");
    expect(keepAttempt).toMatchObject({ kind: "invalid" });

    // Reject archive if reassignTo is invalid or missing
    const missingTarget = await archiveUser(adminActor, staff1.id, "test-password", "reassign", null);
    expect(missingTarget).toMatchObject({ kind: "invalid" });

    const selfTarget = await archiveUser(adminActor, staff1.id, "test-password", "reassign", staff1.id);
    expect(selfTarget).toMatchObject({ kind: "invalid" });

    // Archive staff1 and transfer all projects to staff2
    const archived = await archiveUser(adminActor, staff1.id, "test-password", "reassign", staff2.id);
    expect(archived).toMatchObject({ kind: "ok" });

    // Verify staff1 is archived
    const [staff1Row] = await db.select().from(user).where(eq(user.id, staff1.id));
    expect(staff1Row?.status).toBe("archived");

    // Verify submissions transferred to staff2
    const subsAfterTransfer = await db.select({ id: submission.id, ownerId: submission.ownerId }).from(submission).where(inArray(submission.id, [sub1, sub2]));
    expect(subsAfterTransfer.every((s) => s.ownerId === staff2.id)).toBe(true);

    // Now test unassignment: deactivate staff2 and archive with "unassign"
    expect(await deactivateUser(adminActor, staff2.id, "test-password", "keep")).toMatchObject({ kind: "ok" });
    const archivedUnassign = await archiveUser(adminActor, staff2.id, "test-password", "unassign");
    expect(archivedUnassign).toMatchObject({ kind: "ok" });

    const subsAfterUnassign = await db.select({ id: submission.id, ownerId: submission.ownerId }).from(submission).where(inArray(submission.id, [sub1, sub2]));
    expect(subsAfterUnassign.every((s) => s.ownerId === null)).toBe(true);
  });

  it("enforces access blocking, session/token revocation, and cancels queued emails", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountToken, emailJob, session } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const {
      archiveUser,
      deactivateUser,
      prepareAccountEmail,
      requestEmailChange,
      updateUserName,
    } = await import("../src/server/auth/accounts");
    const { loadAccountAccess } = await import("../src/server/auth/access");
    const { adminSendPasswordReset, preparePasswordResetEmail } = await import("../src/server/auth/password-reset");

    const admin = await createStaffAccount({
      email: `access-admin-block-${randomUUID()}@example.com`,
      name: "TEST access admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `access-staff-block-${randomUUID()}@example.com`,
      name: "TEST access staff",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staff.id);
    recipients.push(staff.email);
    const adminActor = { id: admin.id, role: "admin" as const };

    // Create session and accountToken for staff
    const sessionId = randomUUID();
    await db.insert(session).values({
      id: sessionId,
      token: randomUUID(),
      userId: staff.id,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const tokenId = randomUUID();
    await db.insert(accountToken).values({
      id: tokenId,
      userId: staff.id,
      purpose: "password_reset",
      secretHash: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    });

    // Create queued email jobs for staff's email
    const jobId1 = randomUUID();
    const jobId2 = randomUUID();
    await db.insert(emailJob).values([
      {
        id: jobId1,
        recipient: staff.email,
        jobType: "password_recovery",
        locale: "en",
        status: "queued",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        id: jobId2,
        recipient: staff.email,
        jobType: "invitation",
        locale: "en",
        status: "queued",
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);

    // Deactivate staff then archive
    expect(await deactivateUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "ok" });
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "ok" });

    // Verify session was deleted
    const sessions = await db.select().from(session).where(eq(session.userId, staff.id));
    expect(sessions).toHaveLength(0);

    // Verify token was revoked
    const tokens = await db.select().from(accountToken).where(eq(accountToken.id, tokenId));
    expect(tokens[0]?.revokedAt).not.toBeNull();

    // Verify queued email jobs were failed with "Account archived."
    const jobs = await db.select().from(emailJob).where(inArray(emailJob.id, [jobId1, jobId2]));
    expect(jobs.every((j) => j.status === "failed" && j.error === "Account archived.")).toBe(true);

    // Access check: loadAccountAccess returns null
    expect(await loadAccountAccess(staff.id)).toBeNull();

    // preparePasswordResetEmail fails
    expect(await preparePasswordResetEmail(staff.email, "en")).toMatchObject({ kind: "failed", error: "No active account." });

    // prepareAccountEmail fails
    expect(await prepareAccountEmail("invitation", staff.email)).toMatchObject({ kind: "failed" });
    expect(await prepareAccountEmail("email_change", staff.email)).toMatchObject({ kind: "failed" });

    // adminSendPasswordReset fails with conflict
    expect(await adminSendPasswordReset(adminActor, staff.id, "en", "disabled")).toMatchObject({ kind: "conflict" });

    // updateUserName fails with conflict
    expect(await updateUserName(adminActor, staff.id, "New Name")).toMatchObject({ kind: "conflict" });

    // requestEmailChange fails with conflict
    expect(await requestEmailChange(adminActor, staff.id, `new-${randomUUID()}@example.com`, "test-password", "disabled")).toMatchObject({ kind: "conflict" });

    // deactivateUser on already archived user fails with conflict
    expect(await deactivateUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "conflict" });
  });

  it("handles restore to deactivated without automatically reactivating or restoring assignments", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountAudit, questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser, restoreUser } = await import("../src/server/auth/accounts");
    const { loadAccountAccess } = await import("../src/server/auth/access");

    const admin = await createStaffAccount({
      email: `restore-admin-${randomUUID()}@example.com`,
      name: "TEST restore admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `restore-staff-${randomUUID()}@example.com`,
      name: "TEST restore staff",
      password: "test-password",
      role: "staff",
    });
    const other = await createStaffAccount({
      email: `restore-other-${randomUUID()}@example.com`,
      name: "TEST restore other",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staff.id, other.id);
    const adminActor = { id: admin.id, role: "admin" as const };

    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    const subId = randomUUID();
    submissionIds.push(subId);
    await db.insert(submission).values({
      id: subId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: pub.versionId,
      locale: "en",
      serviceId: "business",
      answers: { b_name: "Restore sub" },
      stage: "New Discovery",
      ownerId: staff.id,
      createdAt: new Date(),
    });

    // Deactivate and archive staff with transfer to other
    expect(await deactivateUser(adminActor, staff.id, "test-password", "keep")).toMatchObject({ kind: "ok" });
    expect(await archiveUser(adminActor, staff.id, "test-password", "reassign", other.id)).toMatchObject({ kind: "ok" });

    // Restore to deactivated
    const restored = await restoreUser(adminActor, staff.id);
    expect(restored).toMatchObject({ kind: "ok", status: "deactivated" });

    // Verify status is deactivated
    const [restoredUser] = await db.select().from(user).where(eq(user.id, staff.id));
    expect(restoredUser?.status).toBe("deactivated");

    // Restoration must NOT reactivate access
    expect(await loadAccountAccess(staff.id)).toBeNull();

    // Restoration must NOT restore former assignments automatically
    const [subAfterRestore] = await db.select({ ownerId: submission.ownerId }).from(submission).where(eq(submission.id, subId));
    expect(subAfterRestore?.ownerId).toBe(other.id);

    // Audit contains restored event
    const audits = await db
      .select()
      .from(accountAudit)
      .where(and(eq(accountAudit.targetUserId, staff.id), eq(accountAudit.event, "restored")));
    expect(audits.length).toBeGreaterThan(0);
    expect(audits[0]?.detail).toMatchObject({ status: "deactivated" });

    // Attempting to restore a user that is not archived returns conflict
    expect(await restoreUser(adminActor, staff.id)).toMatchObject({ kind: "conflict" });
  });

  it("enforces admin safeguards: permissions, self-archiving, password verification, and state validation", async () => {
    loadLocalEnv();
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser, restoreUser } = await import("../src/server/auth/accounts");

    const admin = await createStaffAccount({
      email: `safeguard-admin-${randomUUID()}@example.com`,
      name: "TEST safeguard admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `safeguard-staff-${randomUUID()}@example.com`,
      name: "TEST safeguard staff",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staff.id);

    const adminActor = { id: admin.id, role: "admin" as const };
    const staffActor = { id: staff.id, role: "staff" as const };

    // Staff cannot archive
    expect(await archiveUser(staffActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "forbidden" });

    // Staff cannot restore
    expect(await restoreUser(staffActor, staff.id)).toMatchObject({ kind: "forbidden" });

    // Admin cannot self-archive
    expect(await archiveUser(adminActor, admin.id, "test-password", "unassign")).toMatchObject({ kind: "conflict" });

    // Cannot archive an active account (must be deactivated first)
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "conflict" });

    // Admin password required (wrong password rejected)
    expect(await deactivateUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "ok" });
    expect(await archiveUser(adminActor, staff.id, "wrong-password", "unassign")).toMatchObject({ kind: "reauth" });

    // Cannot reassign to non-existent user
    expect(await archiveUser(adminActor, staff.id, "test-password", "reassign", "non-existent-id")).toMatchObject({ kind: "invalid" });
  });

  it("preserves account ID, name, past notes, proposal authorship, approvals, and activity", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const {
      accountAudit,
      projectActivity,
      proposalRevision,
      questionnairePublication,
      submission,
      submissionNote,
      user,
    } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser } = await import("../src/server/auth/accounts");

    const admin = await createStaffAccount({
      email: `history-admin-${randomUUID()}@example.com`,
      name: "TEST history admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `history-staff-${randomUUID()}@example.com`,
      name: "TEST history staff",
      password: "test-password",
      role: "staff",
    });
    const reviewer = await createStaffAccount({
      email: `history-reviewer-${randomUUID()}@example.com`,
      name: "TEST history reviewer",
      password: "test-password",
      role: "admin",
    });
    userIds.push(admin.id, staff.id, reviewer.id);
    const adminActor = { id: admin.id, role: "admin" as const };

    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    const subId = randomUUID();
    submissionIds.push(subId);
    await db.insert(submission).values({
      id: subId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: pub.versionId,
      locale: "en",
      serviceId: "business",
      answers: { b_name: "History sub" },
      stage: "New Discovery",
      ownerId: staff.id,
      createdAt: new Date(),
    });

    // Create note by staff
    const noteId = randomUUID();
    await db.insert(submissionNote).values({
      id: noteId,
      submissionId: subId,
      authorId: staff.id,
      body: "Important client note from staff",
      createdAt: new Date(),
    });

    // Create proposal revision submitted by staff, reviewed by reviewer
    const revId = randomUUID();
    await db.insert(proposalRevision).values({
      id: revId,
      submissionId: subId,
      revisionNumber: 1,
      status: "approved",
      storageKey: "proposals/test.pdf",
      snapshot: { items: [] },
      submittedBy: staff.id,
      reviewedBy: reviewer.id,
      createdAt: new Date(),
      reviewedAt: new Date(),
    });

    // Create project activity by staff
    const actId = randomUUID();
    await db.insert(projectActivity).values({
      id: actId,
      submissionId: subId,
      actorId: staff.id,
      kind: "owner_changed",
      detail: { note: "activity by staff" },
      createdAt: new Date(),
    });

    // Deactivate and archive staff (unassign project)
    expect(await deactivateUser(adminActor, staff.id, "test-password", "keep")).toMatchObject({ kind: "ok" });
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "ok" });

    // Verify staff account ID and name preserved
    const [staffRow] = await db.select().from(user).where(eq(user.id, staff.id));
    expect(staffRow?.id).toBe(staff.id);
    expect(staffRow?.name).toBe("TEST history staff");
    expect(staffRow?.status).toBe("archived");

    // Verify submission note author preserved
    const [noteRow] = await db.select().from(submissionNote).where(eq(submissionNote.id, noteId));
    expect(noteRow?.authorId).toBe(staff.id);
    expect(noteRow?.body).toBe("Important client note from staff");

    // Verify proposal revision submittedBy and reviewedBy preserved
    const [revRow] = await db.select().from(proposalRevision).where(eq(proposalRevision.id, revId));
    expect(revRow?.submittedBy).toBe(staff.id);
    expect(revRow?.reviewedBy).toBe(reviewer.id);

    // Verify project activity actor preserved
    const [actRow] = await db.select().from(projectActivity).where(eq(projectActivity.id, actId));
    expect(actRow?.actorId).toBe(staff.id);

    // Verify account audit contains archived event
    const audits = await db
      .select()
      .from(accountAudit)
      .where(and(eq(accountAudit.targetUserId, staff.id), eq(accountAudit.event, "archived")));
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorId).toBe(admin.id);
    expect(audits[0]?.detail).toMatchObject({ count: 1, assignments: "unassign" });
  });
});
