import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import type { MailSender, OutboundMessage } from "../src/server/email/transport";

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

function sender(sent: OutboundMessage[], accept = true): MailSender {
  return {
    async send(message) {
      sent.push(message);
      if (!accept) throw new Error("Mailbox refused the message.");
    },
  };
}

describe("account access", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];
  const recipients: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountAudit, emailJob, proposalRevision, submission, submissionNote, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, submissionIds));
      await db.delete(submissionNote).where(inArray(submissionNote.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (recipients.length > 0) await db.delete(emailJob).where(inArray(emailJob.recipient, recipients));
    if (userIds.length > 0) {
      await db.delete(accountAudit).where(inArray(accountAudit.targetUserId, userIds));
      await db.delete(accountAudit).where(inArray(accountAudit.actorId, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("keeps the last active admin and rejects a duplicate address", async () => {
    loadLocalEnv();
    const { lastAdminBlocked } = await import("../src/server/auth/accounts");
    const { db } = await import("../src/server/db");
    const { user } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { adminRemovalAllowed, changeRole, inviteUser } = await import("../src/server/auth/accounts");

    expect(lastAdminBlocked(["only"], "only")).toBe(true);
    expect(lastAdminBlocked(["a", "b"], "a")).toBe(false);

    const admin = await createStaffAccount({
      email: `access-admin-${randomUUID()}@example.com`,
      name: "TEST access admin",
      password: "test-password",
      role: "admin",
    });
    userIds.push(admin.id);
    const staff = await createStaffAccount({
      email: `access-staff-${randomUUID()}@example.com`,
      name: "TEST access staff",
      password: "test-password",
      role: "staff",
    });
    userIds.push(staff.id);
    const actor = { id: admin.id, role: "admin" as const };
    const duplicate = await inviteUser(actor, { name: "Again", email: admin.email, role: "staff" }, "disabled");
    expect(duplicate).toMatchObject({ kind: "conflict" });
    expect(await inviteUser({ id: staff.id, role: "staff" }, { name: "Nope", email: `nope-${randomUUID()}@example.com`, role: "staff" }, "disabled")).toMatchObject({ kind: "forbidden" });

    expect(await adminRemovalAllowed(admin.id)).toBe(false);
    expect(await changeRole(actor, admin.id, "staff", "test-password", "keep")).toMatchObject({ kind: "last_admin" });
    const second = await createStaffAccount({
      email: `access-admin-2-${randomUUID()}@example.com`,
      name: "TEST access admin two",
      password: "test-password",
      role: "admin",
    });
    userIds.push(second.id);
    expect(await adminRemovalAllowed(admin.id)).toBe(true);
    expect(await changeRole(actor, admin.id, "staff", "test-password", "keep")).toMatchObject({ kind: "ok" });
    const remaining = await db.select({ id: user.id }).from(user).where(and(eq(user.role, "admin"), eq(user.status, "active")));
    expect(remaining.some((row) => row.id === admin.id)).toBe(false);
    expect(remaining.some((row) => row.id === second.id)).toBe(true);
    expect(await adminRemovalAllowed(second.id)).toBe(false);
  });

  it("rejects an uncertain invitation resend until an admin confirms it", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountAudit, emailJob } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { inviteUser, resendInvitation } = await import("../src/server/auth/accounts");
    const admin = await createStaffAccount({
      email: `resend-admin-${randomUUID()}@example.com`,
      name: "TEST resend admin",
      password: "test-password",
      role: "admin",
    });
    userIds.push(admin.id);
    const actor = { id: admin.id, role: "admin" as const };
    const email = `resend-invite-${randomUUID()}@example.com`;
    recipients.push(email);
    const invited = await inviteUser(actor, { name: "TEST uncertain invite", email, role: "staff" }, "disabled");
    expect(invited).toMatchObject({ kind: "ok" });
    if (invited.kind !== "ok") return;
    userIds.push(invited.id);
    const now = new Date();
    await db.insert(emailJob).values({
      id: randomUUID(),
      submissionId: null,
      revisionId: null,
      recipient: email,
      jobType: "invitation",
      locale: "en",
      status: "failed",
      error: "Uncertain delivery: mailbox unavailable",
      deliveryUncertain: true,
      attempts: 1,
      createdAt: now,
      updatedAt: now,
    });
    expect(await resendInvitation(actor, invited.id, "mailpit", "en")).toMatchObject({ kind: "confirmation_required" });
    const [blocked] = await db.select().from(emailJob).where(eq(emailJob.recipient, email));
    expect(blocked?.status).toBe("failed");
    expect(await resendInvitation(actor, invited.id, "mailpit", "en", true)).toMatchObject({ kind: "ok", delivery: "queued" });
    const audits = await db.select().from(accountAudit).where(eq(accountAudit.targetUserId, invited.id));
    expect(audits.some((row) => row.event === "invitation_resend_confirmed" && row.actorId === admin.id)).toBe(true);
    const jobs = await db.select().from(emailJob).where(eq(emailJob.recipient, email));
    expect(jobs.some((job) => job.status === "queued")).toBe(true);
    expect(jobs.some((job) => job.status === "failed")).toBe(true);
  });

  it("invites through local capture and rejects bad setup links", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { accountToken, emailJob, session, user } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { completeInvitation, inviteUser, revokeInvitation } = await import("../src/server/auth/accounts");
    const { loadAccountAccess } = await import("../src/server/auth/access");
    const { runEmailWorker } = await import("../src/server/email/outbox");
    const admin = await createStaffAccount({
      email: `invite-admin-${randomUUID()}@example.com`,
      name: "TEST invite admin",
      password: "test-password",
      role: "admin",
    });
    userIds.push(admin.id);
    const actor = { id: admin.id, role: "admin" as const };
    const blockedEmail = `invite-off-${randomUUID()}@example.com`;
    recipients.push(blockedEmail);
    const blocked = await inviteUser(actor, { name: "TEST invited off", email: blockedEmail, role: "staff" }, "disabled");
    expect(blocked).toMatchObject({ kind: "ok", delivery: "disabled" });
    expect(blocked).not.toHaveProperty("token");
    if (blocked.kind === "ok") userIds.push(blocked.id);
    expect(await db.select().from(emailJob).where(eq(emailJob.recipient, blockedEmail))).toHaveLength(0);
    expect(await db.select().from(accountToken).where(eq(accountToken.userId, blocked.kind === "ok" ? blocked.id : ""))).toHaveLength(0);

    const email = `invite-on-${randomUUID()}@example.com`;
    recipients.push(email);
    const invited = await inviteUser(actor, { name: "TEST invited on", email, role: "staff" }, "mailpit");
    expect(invited).toMatchObject({ kind: "ok", delivery: "queued" });
    if (invited.kind !== "ok") return;
    userIds.push(invited.id);
    expect(await loadAccountAccess(invited.id)).toBeNull();
    const sent: OutboundMessage[] = [];
    const accepted = await runEmailWorker({ mode: "mailpit", transport: sender(sent), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    expect(accepted.accepted).toBeGreaterThan(0);
    const token = sent.find((message) => message.to === email)?.html.match(/token=([^"&]+)/)?.[1] ?? "";
    expect(token).toBeTruthy();
    expect(JSON.stringify(sent)).not.toContain("test-password");

    expect(await completeInvitation("not-a-token", "password12", "password12")).toMatchObject({ kind: "invalid" });
    await db.update(accountToken).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(accountToken.userId, invited.id));
    expect(await completeInvitation(token, "password12", "password12")).toMatchObject({ kind: "invalid" });

    const freshEmail = `fresh-${randomUUID()}@example.com`;
    recipients.push(freshEmail);
    const fresh = await inviteUser(actor, { name: "TEST invited fresh", email: freshEmail, role: "staff" }, "mailpit");
    if (fresh.kind !== "ok") throw new Error("fresh invite failed");
    userIds.push(fresh.id);
    const freshSent: OutboundMessage[] = [];
    await runEmailWorker({ mode: "mailpit", transport: sender(freshSent), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    const freshToken = freshSent.find((message) => message.to === freshEmail)?.html.match(/token=([^"&]+)/)?.[1] ?? "";
    const [once, twice] = await Promise.all([
      completeInvitation(freshToken, "password12", "password12"),
      completeInvitation(freshToken, "password12", "password12"),
    ]);
    expect([once.kind, twice.kind].filter((kind) => kind === "ok")).toHaveLength(1);
    const [active] = await db.select({ status: user.status }).from(user).where(eq(user.id, fresh.id));
    expect(active?.status).toBe("active");

    const revokedEmail = `revoked-${randomUUID()}@example.com`;
    recipients.push(revokedEmail);
    const revoked = await inviteUser(actor, { name: "TEST revoked", email: revokedEmail, role: "staff" }, "mailpit");
    if (revoked.kind !== "ok") throw new Error("revoked invite failed");
    userIds.push(revoked.id);
    const revokedSent: OutboundMessage[] = [];
    await runEmailWorker({ mode: "mailpit", transport: sender(revokedSent), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    const revokedToken = revokedSent.find((message) => message.to === revokedEmail)?.html.match(/token=([^"&]+)/)?.[1] ?? "";
    expect(await revokeInvitation(actor, revoked.id)).toMatchObject({ kind: "ok" });
    expect(await completeInvitation(revokedToken, "password12", "password12")).toMatchObject({ kind: "invalid" });
    await db.insert(session).values({
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      token: randomUUID(),
      createdAt: new Date(),
      updatedAt: new Date(),
      userId: fresh.id,
    });
    expect(await loadAccountAccess(fresh.id)).toMatchObject({ user: { role: "staff" } });
  });

  it("changes access, passwords, email, and project ownership without rewriting answers", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { proposalRevision, questionnairePublication, session, submission, user } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { addProjectNote } = await import("../src/server/staff/project");
    const {
      changeOwnPassword,
      changeRole,
      confirmEmailChange,
      deactivateUser,
      listAccountAudit,
      requestEmailChange,
    } = await import("../src/server/auth/accounts");
    const { loadAccountAccess } = await import("../src/server/auth/access");
    const { completePasswordReset, queuePasswordReset } = await import("../src/server/auth/password-reset");
    const { runEmailWorker } = await import("../src/server/email/outbox");

    const admin = await createStaffAccount({
      email: `owner-admin-${randomUUID()}@example.com`,
      name: "TEST owner admin",
      password: "test-password",
      role: "admin",
    });
    const member = await createStaffAccount({
      email: `owner-staff-${randomUUID()}@example.com`,
      name: "TEST owner staff",
      password: "test-password",
      role: "staff",
    });
    const other = await createStaffAccount({
      email: `owner-other-${randomUUID()}@example.com`,
      name: "TEST other staff",
      password: "test-password",
      role: "staff",
    });
    userIds.push(admin.id, member.id, other.id);
    const actor = { id: admin.id, role: "admin" as const };
    const [current] = await db.select({ versionId: questionnairePublication.versionId }).from(questionnairePublication).where(eq(questionnairePublication.id, "current")).limit(1);
    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const answers = { b_name: "Keep this answer" };
    const snapshot = { marker: "frozen" };
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers,
      stage: "New Discovery",
      ownerId: member.id,
      createdAt: new Date(),
    });
    await db.insert(proposalRevision).values({
      id: randomUUID(),
      submissionId,
      revisionNumber: 1,
      status: "submitted",
      snapshot,
      submittedBy: member.id,
      createdAt: new Date(),
    });
    expect(await addProjectNote({ id: member.id, role: "staff" }, submissionId, "Assigned note")).toMatchObject({ kind: "ok" });
    expect(await addProjectNote({ id: other.id, role: "staff" }, submissionId, "Hidden note")).toMatchObject({ kind: "forbidden" });

    const sessionId = randomUUID();
    await db.insert(session).values({
      id: sessionId,
      expiresAt: new Date(Date.now() + 60_000),
      token: randomUUID(),
      createdAt: new Date(),
      updatedAt: new Date(),
      userId: member.id,
    });
    expect(await changeRole(actor, member.id, "admin", "test-password", "keep")).toMatchObject({ kind: "ok" });
    expect(await db.select().from(session).where(eq(session.id, sessionId))).toHaveLength(0);
    expect(await changeRole(actor, member.id, "staff", "test-password", "keep")).toMatchObject({ kind: "ok" });

    const nextEmail = `moved-${randomUUID()}@example.com`;
    recipients.push(member.email, nextEmail);
    const pending = await requestEmailChange(actor, member.id, nextEmail, "test-password", "mailpit");
    expect(pending).toMatchObject({ kind: "ok", delivery: "queued" });
    const [waiting] = await db.select({ email: user.email, pendingEmail: user.pendingEmail }).from(user).where(eq(user.id, member.id));
    expect(waiting).toMatchObject({ email: member.email, pendingEmail: nextEmail });
    const sent: OutboundMessage[] = [];
    await runEmailWorker({ mode: "mailpit", transport: sender(sent), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    const token = sent.find((message) => message.to === nextEmail)?.html.match(/token=([^"&]+)/)?.[1] ?? "";
    const taken = await createStaffAccount({
      email: `taken-${randomUUID()}@example.com`,
      name: "TEST taken email",
      password: "test-password",
      role: "staff",
    });
    userIds.push(taken.id);
    await db.update(user).set({ email: nextEmail }).where(eq(user.id, taken.id));
    expect(await confirmEmailChange(token)).toMatchObject({ kind: "conflict" });
    await db.update(user).set({ email: `taken-${randomUUID()}@example.com` }).where(eq(user.id, taken.id));
    expect(await confirmEmailChange(token)).toMatchObject({ kind: "ok" });
    const [moved] = await db.select({ email: user.email, pendingEmail: user.pendingEmail }).from(user).where(eq(user.id, member.id));
    expect(moved).toMatchObject({ email: nextEmail, pendingEmail: null });

    expect(await changeOwnPassword({ id: member.id, role: "staff" }, "test-password", "changed-password", "changed-password")).toMatchObject({ kind: "ok" });
    expect(await db.select().from(session).where(eq(session.userId, member.id))).toHaveLength(0);
    expect(await queuePasswordReset(nextEmail, "en", "disabled")).toMatchObject({ kind: "disabled" });
    expect(await deactivateUser(actor, member.id, "test-password", "reassign", other.id)).toMatchObject({ kind: "ok" });
    const [kept] = await db.select({ answers: submission.answers, ownerId: submission.ownerId }).from(submission).where(eq(submission.id, submissionId));
    expect(kept?.ownerId).toBe(other.id);
    expect(kept?.answers).toMatchObject(answers);
    const [revision] = await db.select({ snapshot: proposalRevision.snapshot }).from(proposalRevision).where(eq(proposalRevision.submissionId, submissionId));
    expect(revision?.snapshot).toMatchObject(snapshot);
    expect(await loadAccountAccess(member.id)).toBeNull();
    expect(await queuePasswordReset(nextEmail, "en", "mailpit")).toMatchObject({ kind: "ok" });
    expect(await completePasswordReset("stale-token", "changed-password")).toMatchObject({ kind: "invalid" });
    const [deactivated] = await db.select({ status: user.status }).from(user).where(eq(user.id, member.id));
    expect(deactivated?.status).toBe("deactivated");

    const audit = await listAccountAudit(actor);
    expect(audit.kind).toBe("ok");
    if (audit.kind === "ok") {
      const text = JSON.stringify(audit.events);
      expect(text).not.toContain("test-password");
      expect(text).not.toContain("changed-password");
      expect(text).not.toContain(token);
      expect(audit.events.some((event) => event.event === "deactivated" && event.targetName === "TEST owner staff")).toBe(true);
    }
  });

  it("reports accepted and bounced invitation delivery statuses in listUsers", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { emailJob } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { inviteUser, listUsers } = await import("../src/server/auth/accounts");
    const { recordEmailBounce, runEmailWorker } = await import("../src/server/email/outbox");

    const admin = await createStaffAccount({
      email: `delivery-admin-${randomUUID()}@example.com`,
      name: "TEST delivery admin",
      password: "test-password",
      role: "admin",
    });
    userIds.push(admin.id);
    const actor = { id: admin.id, role: "admin" as const };

    const acceptedEmail = `delivery-accepted-${randomUUID()}@example.com`;
    const bouncedEmail = `delivery-bounced-${randomUUID()}@example.com`;
    recipients.push(acceptedEmail, bouncedEmail);

    const acceptedInvite = await inviteUser(actor, { name: "TEST Delivery Accepted", email: acceptedEmail, role: "staff" }, "mailpit");
    const bouncedInvite = await inviteUser(actor, { name: "TEST Delivery Bounced", email: bouncedEmail, role: "staff" }, "mailpit");
    expect(acceptedInvite).toMatchObject({ kind: "ok", delivery: "queued" });
    expect(bouncedInvite).toMatchObject({ kind: "ok", delivery: "queued" });
    if (acceptedInvite.kind !== "ok" || bouncedInvite.kind !== "ok") return;
    userIds.push(acceptedInvite.id, bouncedInvite.id);

    const sent: OutboundMessage[] = [];
    await runEmailWorker({
      mode: "mailpit",
      transport: sender(sent),
      storage: { async put() {}, async read() { return null; }, async remove() {} },
    });

    const afterSend = await listUsers(actor);
    expect(afterSend.kind).toBe("ok");
    if (afterSend.kind === "ok") {
      expect(afterSend.users.find((u) => u.id === acceptedInvite.id)?.invitationDelivery).toBe("accepted");
      expect(afterSend.users.find((u) => u.id === bouncedInvite.id)?.invitationDelivery).toBe("accepted");
    }

    const [bouncedJob] = await db
      .select({ id: emailJob.id })
      .from(emailJob)
      .where(eq(emailJob.recipient, bouncedEmail))
      .limit(1);
    expect(bouncedJob?.id).toBeTruthy();
    if (!bouncedJob) return;

    expect(await recordEmailBounce(bouncedJob.id)).toMatchObject({ kind: "ok" });

    const afterBounce = await listUsers(actor);
    expect(afterBounce.kind).toBe("ok");
    if (afterBounce.kind === "ok") {
      expect(afterBounce.users.find((u) => u.id === acceptedInvite.id)?.invitationDelivery).toBe("accepted");
      expect(afterBounce.users.find((u) => u.id === bouncedInvite.id)?.invitationDelivery).toBe("bounced");
    }
  });
});
