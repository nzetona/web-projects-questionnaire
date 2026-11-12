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

    // Retrieve staff1 current fingerprint
    const { listUsers } = await import("../src/server/auth/accounts");
    const userList = await listUsers(adminActor);
    const staff1User = userList.users!.find((u) => u.id === staff1.id)!;
    const fp1 = staff1User.fingerprint!;

    // Reject archive if expectedFingerprint is missing or invalid
    // @ts-expect-error test missing fingerprint
    expect(await archiveUser(adminActor, staff1.id, "test-password", "unassign", null)).toMatchObject({ kind: "invalid" });
    expect(await archiveUser(adminActor, staff1.id, "test-password", "unassign", null, "invalid-fp")).toMatchObject({ kind: "invalid" });

    // Reject archive if assignmentAction is "keep" when assignments exist
    // @ts-expect-error test invalid option
    const keepAttempt = await archiveUser(adminActor, staff1.id, "test-password", "keep", null, fp1);
    expect(keepAttempt).toMatchObject({ kind: "invalid" });

    // Reject archive if reassignTo is invalid or missing
    const missingTarget = await archiveUser(adminActor, staff1.id, "test-password", "reassign", null, fp1);
    expect(missingTarget).toMatchObject({ kind: "invalid" });

    const selfTarget = await archiveUser(adminActor, staff1.id, "test-password", "reassign", staff1.id, fp1);
    expect(selfTarget).toMatchObject({ kind: "invalid" });

    // Archive staff1 and transfer all projects to staff2
    const archived = await archiveUser(adminActor, staff1.id, "test-password", "reassign", staff2.id, fp1);
    expect(archived).toMatchObject({ kind: "ok" });

    // Verify staff1 is archived
    const [staff1Row] = await db.select().from(user).where(eq(user.id, staff1.id));
    expect(staff1Row?.status).toBe("archived");

    // Verify submissions transferred to staff2
    const subsAfterTransfer = await db.select({ id: submission.id, ownerId: submission.ownerId }).from(submission).where(inArray(submission.id, [sub1, sub2]));
    expect(subsAfterTransfer.every((s) => s.ownerId === staff2.id)).toBe(true);

    // Now test unassignment: deactivate staff2 and archive with "unassign"
    expect(await deactivateUser(adminActor, staff2.id, "test-password", "keep")).toMatchObject({ kind: "ok" });
    const userList2 = await listUsers(adminActor);
    const staff2User = userList2.users!.find((u) => u.id === staff2.id)!;
    const fp2 = staff2User.fingerprint!;
    const archivedUnassign = await archiveUser(adminActor, staff2.id, "test-password", "unassign", null, fp2);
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
    const { listUsers } = await import("../src/server/auth/accounts");
    const uList = await listUsers(adminActor);
    const staffUser = uList.users!.find((u) => u.id === staff.id)!;
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, staffUser.fingerprint!)).toMatchObject({ kind: "ok" });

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
    const { listUsers } = await import("../src/server/auth/accounts");
    const uList = await listUsers(adminActor);
    const staffUser = uList.users!.find((u) => u.id === staff.id)!;
    expect(await archiveUser(adminActor, staff.id, "test-password", "reassign", other.id, staffUser.fingerprint!)).toMatchObject({ kind: "ok" });

    // Restore to deactivated (requires valid fingerprint)
    const archivedList = await listUsers(adminActor);
    const archivedUser = archivedList.users!.find((u) => u.id === staff.id)!;
    const fpArchived = archivedUser.fingerprint!;

    // Rejects missing/malformed fingerprint on restore
    // @ts-expect-error test missing fp
    expect(await restoreUser(adminActor, staff.id)).toMatchObject({ kind: "invalid" });
    expect(await restoreUser(adminActor, staff.id, "invalid-fp")).toMatchObject({ kind: "invalid" });

    const restored = await restoreUser(adminActor, staff.id, fpArchived);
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
    const staffReactivated = await listUsers(adminActor);
    const staffReactivatedUser = staffReactivated.users!.find((u) => u.id === staff.id)!;
    expect(await restoreUser(adminActor, staff.id, staffReactivatedUser.fingerprint!)).toMatchObject({ kind: "conflict" });
  });

  it("enforces admin safeguards: permissions, self-archiving, password verification, and state validation", async () => {
    loadLocalEnv();
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser, listUsers, restoreUser } = await import("../src/server/auth/accounts");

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

    const uList = await listUsers(adminActor);
    const adminUser = uList.users!.find((u) => u.id === admin.id)!;
    const staffUser = uList.users!.find((u) => u.id === staff.id)!;

    // Staff cannot archive
    expect(await archiveUser(staffActor, staff.id, "test-password", "unassign", null, staffUser.fingerprint!)).toMatchObject({ kind: "forbidden" });

    // Staff cannot restore
    expect(await restoreUser(staffActor, staff.id, staffUser.fingerprint!)).toMatchObject({ kind: "forbidden" });

    // Admin cannot self-archive
    expect(await archiveUser(adminActor, admin.id, "test-password", "unassign", null, adminUser.fingerprint!)).toMatchObject({ kind: "conflict" });

    // Cannot archive an active account (must be deactivated first)
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, staffUser.fingerprint!)).toMatchObject({ kind: "conflict" });

    // Admin password required (wrong password rejected)
    expect(await deactivateUser(adminActor, staff.id, "test-password", "unassign")).toMatchObject({ kind: "ok" });
    const uListDeactivated = await listUsers(adminActor);
    const staffDeactivatedUser = uListDeactivated.users!.find((u) => u.id === staff.id)!;
    expect(await archiveUser(adminActor, staff.id, "wrong-password", "unassign", null, staffDeactivatedUser.fingerprint!)).toMatchObject({ kind: "reauth" });

    // Cannot reassign to non-existent user
    expect(await archiveUser(adminActor, staff.id, "test-password", "reassign", "non-existent-id", staffDeactivatedUser.fingerprint!)).toMatchObject({ kind: "invalid" });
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
    const { listUsers } = await import("../src/server/auth/accounts");
    const uListHistory = await listUsers(adminActor);
    const staffUserHistory = uListHistory.users!.find((u) => u.id === staff.id)!;
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, staffUserHistory.fingerprint!)).toMatchObject({ kind: "ok" });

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

  it("coordinates concurrency with synchronization barriers between deactivation and reassignment", async () => {
    loadLocalEnv();
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser } = await import("../src/server/auth/accounts");
    const { updateProject } = await import("../src/server/staff/project");
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const mysql = (await import("mysql2/promise")).default;

    const admin = await createStaffAccount({
      email: `barrier-admin-${randomUUID()}@example.com`,
      name: "TEST barrier admin",
      password: "test-password",
      role: "admin",
    });
    const staffSource = await createStaffAccount({
      email: `barrier-source-${randomUUID()}@example.com`,
      name: "TEST barrier source",
      password: "test-password",
      role: "staff",
    });
    const staffTarget = await createStaffAccount({
      email: `barrier-target-${randomUUID()}@example.com`,
      name: "TEST barrier target",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staffSource.id, staffTarget.id);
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
      answers: { b_name: "Barrier Sub" },
      stage: "New Discovery",
      ownerId: staffSource.id,
      createdAt: new Date(),
    });

    // Deactivate staffSource first (keeping assignments)
    expect(await deactivateUser(adminActor, staffSource.id, "test-password", "keep")).toMatchObject({ kind: "ok" });

    // Order 1: Recipient deactivation commits first -> reassignment must fail without partial changes
    const conn = await mysql.createConnection({ uri: process.env.TEST_DATABASE_URL });
    try {
      await conn.beginTransaction();
      // Lock staffTarget and deactivate it on separate connection
      await conn.query("SELECT id, status FROM user WHERE id = ? FOR UPDATE", [staffTarget.id]);
      await conn.query("UPDATE user SET status = 'deactivated' WHERE id = ?", [staffTarget.id]);

      const { listUsers } = await import("../src/server/auth/accounts");
      const srcList = await listUsers(adminActor);
      const srcUser = srcList.users!.find((u) => u.id === staffSource.id)!;

      // Concurrent archive with reassignment to staffTarget:
      // archiveUser starts in db connection, attempts to lock staffTarget FOR UPDATE,
      // and will wait until conn commits or rolls back.
      let archivePromiseResolved = false;
      const archivePromise = archiveUser(adminActor, staffSource.id, "test-password", "reassign", staffTarget.id, srcUser.fingerprint!).then((res) => {
        archivePromiseResolved = true;
        return res;
      });

      // Explicit synchronization barrier: poll SHOW PROCESSLIST until the background archive connection is seen executing FOR UPDATE
      let competingFound = false;
      for (let i = 0; i < 50; i++) {
        const [procs] = await conn.query("SHOW PROCESSLIST");
        const list = procs as Array<{ Id: number; Info: string | null; State: string | null }>;
        const match = list.find((pr) => pr.Id !== (conn as unknown as { threadId: number }).threadId && pr.Info && pr.Info.toLowerCase().includes("for update"));
        if (match) {
          competingFound = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(competingFound).toBe(true);
      expect(archivePromiseResolved).toBe(false);

      // Now commit deactivation on conn
      await conn.commit();

      // archiveUser now unblocks, sees staffTarget is deactivated, and must return invalid
      const archiveResult = await archivePromise;
      expect(archiveResult).toMatchObject({ kind: "invalid" });

      // Verify submission owner remained staffSource (no partial transfer)
      const [subAfterFailed] = await db.select({ ownerId: submission.ownerId }).from(submission).where(eq(submission.id, subId));
      expect(subAfterFailed?.ownerId).toBe(staffSource.id);

      // Verify staffSource was NOT archived
      const [sourceUser] = await db.select({ status: user.status }).from(user).where(eq(user.id, staffSource.id));
      expect(sourceUser?.status).toBe("deactivated");
    } finally {
      await conn.end();
    }

    // Order 2: Concurrent updateProject versus deactivation (deactivation commits first)
    // Reactivate staffTarget
    const { reactivateUser } = await import("../src/server/auth/accounts");
    expect(await reactivateUser(adminActor, staffTarget.id)).toMatchObject({ kind: "ok" });

    const conn2 = await mysql.createConnection({ uri: process.env.TEST_DATABASE_URL });
    try {
      await conn2.beginTransaction();
      // Lock staffTarget and deactivate it on conn2
      await conn2.query("SELECT id, status FROM user WHERE id = ? FOR UPDATE", [staffTarget.id]);
      await conn2.query("UPDATE user SET status = 'deactivated' WHERE id = ?", [staffTarget.id]);

      // Concurrent updateProject attempting to assign subId to staffTarget:
      // updateProject starts transaction, tries SELECT ... FROM user WHERE id = staffTarget FOR UPDATE,
      // and must block waiting for conn2.
      let updatePromiseResolved = false;
      const updatePromise = updateProject(adminActor, subId, { ownerId: staffTarget.id }).then((res) => {
        updatePromiseResolved = true;
        return res;
      });

      // Explicit synchronization barrier: poll SHOW PROCESSLIST until updateProject connection is waiting for lock
      let competingFound2 = false;
      for (let i = 0; i < 50; i++) {
        const [procs] = await conn2.query("SHOW PROCESSLIST");
        const list = procs as Array<{ Id: number; Info: string | null }>;
        const match = list.find((pr) => pr.Id !== (conn2 as unknown as { threadId: number }).threadId && pr.Info && pr.Info.includes(staffTarget.id));
        if (match) {
          competingFound2 = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(competingFound2).toBe(true);
      expect(updatePromiseResolved).toBe(false);

      // Now commit deactivation on conn2
      await conn2.commit();

      // updateProject now unblocks, sees staffTarget is deactivated, and returns invalid
      const updateResult = await updatePromise;
      expect(updateResult).toMatchObject({ kind: "invalid" });

      // Verify submission owner remained staffSource
      const [subAfterReject] = await db.select({ ownerId: submission.ownerId }).from(submission).where(eq(submission.id, subId));
      expect(subAfterReject?.ownerId).toBe(staffSource.id);
    } finally {
      await conn2.end();
    }

    // Order 3: Transfer commits first -> subsequent deactivation must follow explicit assignment-handling policy
    // Reactivate staffTarget
    expect(await reactivateUser(adminActor, staffTarget.id)).toMatchObject({ kind: "ok" });

    // Assign project to staffTarget
    expect(await updateProject(adminActor, subId, { ownerId: staffTarget.id })).toMatchObject({ kind: "ok" });

    // staffTarget now has an assignment. Deactivating staffTarget requires assignment policy
    // Attempting to deactivate without moving assignments when policy is "keep":
    const deactKeep = await deactivateUser(adminActor, staffTarget.id, "test-password", "keep");
    expect(deactKeep).toMatchObject({ kind: "ok" });

    // Verify submission still belongs to staffTarget (kept as allowed by explicit keep policy)
    const [subKept] = await db.select({ ownerId: submission.ownerId }).from(submission).where(eq(submission.id, subId));
    expect(subKept?.ownerId).toBe(staffTarget.id);
  });

  it("enforces fingerprint staleness protection: changed assignments reject, lifecycle changes reject, and refreshed fingerprint succeeds", async () => {
    loadLocalEnv();
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { archiveUser, deactivateUser, listUsers, reactivateUser, restoreUser } = await import("../src/server/auth/accounts");
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, user } = await import("../src/server/db/schema");

    const admin = await createStaffAccount({
      email: `reg-admin-${randomUUID()}@example.com`,
      name: "TEST reg admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `reg-staff-${randomUUID()}@example.com`,
      name: "TEST reg staff",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, staff.id);
    const adminActor = { id: admin.id, role: "admin" as const };

    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    const sub1 = randomUUID();
    submissionIds.push(sub1);
    await db.insert(submission).values({
      id: sub1,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: pub.versionId,
      locale: "en",
      serviceId: "business",
      answers: { b_name: "Reg Sub 1" },
      stage: "New Discovery",
      ownerId: staff.id,
      createdAt: new Date(),
    });

    // Deactivate staff (keeping project 1)
    expect(await deactivateUser(adminActor, staff.id, "test-password", "keep")).toMatchObject({ kind: "ok" });

    // 1. Validate /^[a-f0-9]{64}$/ regex enforcement
    // Non-hex 64-char string must be rejected
    const nonHex64 = "z".repeat(64);
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, nonHex64)).toMatchObject({ kind: "invalid" });
    expect(await restoreUser(adminActor, staff.id, nonHex64)).toMatchObject({ kind: "invalid" });

    // Read initial snapshot and fingerprint
    const list1 = await listUsers(adminActor);
    const staffSnap1 = list1.users!.find((u) => u.id === staff.id)!;
    const oldFingerprint = staffSnap1.fingerprint!;
    expect(staffSnap1.assignedCount).toBe(1);

    // 2. Concurrently add project 2 to staff while archive dialog is open
    const sub2 = randomUUID();
    submissionIds.push(sub2);
    await db.insert(submission).values({
      id: sub2,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: pub.versionId,
      locale: "en",
      serviceId: "business",
      answers: { b_name: "Reg Sub 2" },
      stage: "New Discovery",
      ownerId: staff.id,
      createdAt: new Date(),
    });

    // Archive attempt with oldFingerprint must be rejected without mutations
    const rejectChangedProjects = await archiveUser(adminActor, staff.id, "test-password", "unassign", null, oldFingerprint);
    expect(rejectChangedProjects).toMatchObject({ kind: "conflict" });

    // Verify no mutations occurred: user is still deactivated, submissions still owned by staff
    const [staffAfterReject] = await db.select().from(user).where(eq(user.id, staff.id));
    expect(staffAfterReject?.status).toBe("deactivated");
    const subsAfterReject = await db.select({ id: submission.id, ownerId: submission.ownerId }).from(submission).where(inArray(submission.id, [sub1, sub2]));
    expect(subsAfterReject).toEqual(expect.arrayContaining([
      { id: sub1, ownerId: staff.id },
      { id: sub2, ownerId: staff.id },
    ]));

    // 3. A valid refreshed fingerprint succeeds
    const listRefreshed = await listUsers(adminActor);
    const staffRefreshed = listRefreshed.users!.find((u) => u.id === staff.id)!;
    expect(staffRefreshed.assignedCount).toBe(2);
    expect(staffRefreshed.fingerprint).not.toBe(oldFingerprint);

    // Archive with refreshed fingerprint succeeds
    const archiveSuccess = await archiveUser(adminActor, staff.id, "test-password", "unassign", null, staffRefreshed.fingerprint!);
    expect(archiveSuccess).toMatchObject({ kind: "ok" });

    // Verify mutations took effect: status is archived, projects unassigned
    const [staffArchived] = await db.select().from(user).where(eq(user.id, staff.id));
    expect(staffArchived?.status).toBe("archived");
    const subsArchived = await db.select({ id: submission.id, ownerId: submission.ownerId }).from(submission).where(inArray(submission.id, [sub1, sub2]));
    expect(subsArchived).toEqual(expect.arrayContaining([
      { id: sub1, ownerId: null },
      { id: sub2, ownerId: null },
    ]));

    // 4. Lifecycle transitions reject old fingerprints
    // Restore staff to deactivated
    const listArchived = await listUsers(adminActor);
    const staffArchivedUser = listArchived.users!.find((u) => u.id === staff.id)!;
    const archivedFp = staffArchivedUser.fingerprint!;
    expect(await restoreUser(adminActor, staff.id, archivedFp)).toMatchObject({ kind: "ok" });

    // Stale restore request using the same archivedFp must return conflict (status changed to deactivated)
    expect(await restoreUser(adminActor, staff.id, archivedFp)).toMatchObject({ kind: "conflict" });

    // For archive: take deactivated snapshot
    const listDeact = await listUsers(adminActor);
    const deactUser = listDeact.users!.find((u) => u.id === staff.id)!;
    const deactFp = deactUser.fingerprint!;

    // Transition to reactivated
    expect(await reactivateUser(adminActor, staff.id)).toMatchObject({ kind: "ok" });

    // Attempt archive with pre-reactivation fingerprint -> rejected with conflict
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, deactFp)).toMatchObject({ kind: "conflict" });

    // Transition back to deactivated
    await new Promise((r) => setTimeout(r, 15)); // ensure clock tick
    expect(await deactivateUser(adminActor, staff.id, "test-password", "keep")).toMatchObject({ kind: "ok" });

    // Attempt archive with the stale pre-cycle fingerprint -> rejected with conflict due to updatedAt
    expect(await archiveUser(adminActor, staff.id, "test-password", "unassign", null, deactFp)).toMatchObject({ kind: "conflict" });
  });
});
