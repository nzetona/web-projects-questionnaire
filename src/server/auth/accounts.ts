import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, desc, eq, inArray, isNull, ne } from "drizzle-orm";
import type { ResultSetHeader } from "mysql2";
import { db } from "../db/index.ts";
import { account, accountAudit, accountToken, emailJob, session, submission, user } from "../db/schema.ts";
import { canQueueEmail, currentEmailMode, type EmailMode } from "../email/mode.ts";
import { deliveryIsUncertain } from "../email/uncertain.ts";
import { validPassword } from "./password-policy.ts";
import { allowAttempt } from "./rate-limit.ts";
import { issueAccountToken, revokeAccountTokens, secretHash, takeAccountToken, type TokenPurpose } from "./tokens.ts";

export type AccountActor = { id: string; role: "admin" | "staff" };
export type AccountRole = "admin" | "staff";
export type AccountStatus = "invited" | "active" | "deactivated" | "archived";
type Delivery = "disabled" | "unavailable" | "queued";

export function computeAccountFingerprint(input: {
  userId: string;
  status: string;
  updatedAt: Date | string;
  assignedProjectIds: string[];
}) {
  const dateIso = input.updatedAt instanceof Date ? input.updatedAt.toISOString() : new Date(input.updatedAt).toISOString();
  const sortedIds = [...input.assignedProjectIds].sort();
  const serialized = JSON.stringify({
    userId: input.userId,
    status: input.status,
    updatedAt: dateIso,
    assignedProjectIds: sortedIds,
  });
  return secretHash(serialized);
}

const WINDOW_MS = 15 * 60 * 1000;
const FINGERPRINT_FORMAT = /^[a-f0-9]{64}$/;

function emailAddress(value: string) {
  const email = value.trim().toLowerCase();
  if (!email || email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  return email;
}

function deliveryLabel(status?: string) {
  if (status === "accepted" || status === "sent") return "accepted";
  if (status === "queued" || status === "sending") return "queued";
  if (status === "bounced") return "bounced";
  if (status === "failed") return "failed";
  return "disabled";
}

function deliveryFor(mode: EmailMode): Delivery | null {
  if (mode === "disabled") return "disabled";
  if (canQueueEmail(mode)) return "queued";
  if (mode === "live") return "unavailable";
  return null;
}

async function audit(
  tx: Pick<typeof db, "insert">,
  input: {
    actorId?: string | null;
    actorLabel?: "user" | "system" | "unauthenticated" | "cli";
    targetUserId?: string | null;
    event: string;
    detail: Record<string, unknown>;
  },
) {
  await tx.insert(accountAudit).values({
    id: randomUUID(),
    actorId: input.actorId ?? null,
    actorLabel: input.actorLabel ?? (input.actorId ? "user" : "system"),
    targetUserId: input.targetUserId ?? null,
    event: input.event,
    detail: input.detail,
    createdAt: new Date(),
  });
}

async function queueAccountJob(
  tx: Pick<typeof db, "insert" | "update">,
  input: { recipient: string; jobType: "invitation" | "email_change" | "email_notice" | "password_recovery"; locale: "en" | "ar" },
) {
  const now = new Date();
  await tx
    .update(emailJob)
    .set({ status: "failed", error: "Replaced by a newer message.", updatedAt: now })
    .where(and(eq(emailJob.recipient, input.recipient), eq(emailJob.jobType, input.jobType), eq(emailJob.status, "queued")));
  await tx.insert(emailJob).values({
    id: randomUUID(),
    submissionId: null,
    revisionId: null,
    recipient: input.recipient,
    jobType: input.jobType,
    locale: input.locale,
    status: "queued",
    error: null,
    createdAt: now,
    updatedAt: now,
  });
}

export function lastAdminBlocked(activeAdminIds: string[], targetId: string) {
  return activeAdminIds.length === 1 && activeAdminIds[0] === targetId;
}

export async function adminRemovalAllowed(targetId: string) {
  return db.transaction(async (tx) => {
    const ids = await lockActiveAdminIds(tx);
    return !lastAdminBlocked(ids, targetId);
  });
}

async function lockActiveAdminIds(tx: Pick<typeof db, "select">) {
  const rows = await tx
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.role, "admin"), eq(user.status, "active")))
    .for("update");
  return rows.map((row) => row.id);
}

export async function passwordMatches(userId: string, password: string) {
  const [row] = await db
    .select({ password: account.password })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
    .limit(1);
  if (!row?.password) return false;
  return verifyPassword({ hash: row.password, password });
}

async function requireAdminPassword(actor: AccountActor, password: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  if (!(await passwordMatches(actor.id, password))) return { kind: "reauth" as const };
  return { kind: "ok" as const };
}

export async function listUsers(actor: AccountActor) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      pendingEmail: user.pendingEmail,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    })
    .from(user)
    .orderBy(desc(user.createdAt));
  const ids = people.map((person) => person.id);
  const assignments = ids.length
    ? await db
        .select({ id: submission.id, ownerId: submission.ownerId })
        .from(submission)
        .where(inArray(submission.ownerId, ids))
    : [];
  const jobs = await db
    .select({ recipient: emailJob.recipient, jobType: emailJob.jobType, status: emailJob.status, createdAt: emailJob.createdAt })
    .from(emailJob)
    .where(inArray(emailJob.jobType, ["invitation", "email_change"]))
    .orderBy(desc(emailJob.createdAt));
  return {
    kind: "ok" as const,
    users: people.map((person) => {
      const invitation = jobs.find((job) => job.jobType === "invitation" && job.recipient === person.email);
      const confirmation = person.pendingEmail
        ? jobs.find((job) => job.jobType === "email_change" && job.recipient === person.pendingEmail)
        : undefined;
      const assignedIds = assignments.filter((row) => row.ownerId === person.id).map((row) => row.id);
      return {
        ...person,
        lastLoginAt: person.lastLoginAt ? person.lastLoginAt.toISOString() : null,
        createdAt: person.createdAt.toISOString(),
        assignedCount: assignedIds.length,
        fingerprint: computeAccountFingerprint({
          userId: person.id,
          status: person.status,
          updatedAt: person.updatedAt,
          assignedProjectIds: assignedIds,
        }),
        invitationDelivery: person.status === "invited" ? deliveryLabel(invitation?.status) : null,
        emailChangeDelivery: person.pendingEmail ? deliveryLabel(confirmation?.status) : null,
      };
    }),
  };
}

export async function listAccountAudit(actor: AccountActor) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const rows = await db.select().from(accountAudit).orderBy(desc(accountAudit.createdAt)).limit(200);
  const ids = [...new Set(rows.flatMap((row) => [row.actorId, row.targetUserId].filter((id): id is string => Boolean(id))))];
  const names = ids.length ? await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids)) : [];
  const nameOf = (id: string | null) => names.find((item) => item.id === id)?.name ?? null;
  return {
    kind: "ok" as const,
    events: rows.map((row) => ({
      id: row.id,
      event: row.event,
      actorLabel: row.actorLabel,
      actorName: row.actorLabel === "user" ? nameOf(row.actorId) : row.actorLabel,
      targetName: nameOf(row.targetUserId),
      detail: row.detail,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function inviteUser(
  actor: AccountActor,
  input: { name: string; email: string; role: AccountRole },
  mode: EmailMode = currentEmailMode(),
  locale: "en" | "ar" = "en",
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const email = emailAddress(input.email);
  const name = input.name.trim();
  if (!email || !name || (input.role !== "admin" && input.role !== "staff")) return { kind: "invalid" as const };
  if (!(await allowAttempt(`invite:${actor.id}`, 20, WINDOW_MS))) return { kind: "limited" as const };
  const delivery = deliveryFor(mode);
  if (!delivery) return { kind: "invalid" as const };

  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email)).for("update").limit(1);
    if (existing) return { kind: "conflict" as const };
    const id = randomUUID();
    const now = new Date();
    await tx.insert(user).values({
      id,
      name,
      email,
      emailVerified: false,
      role: input.role,
      status: "invited",
      createdAt: now,
      updatedAt: now,
    });
    if (delivery === "queued") await queueAccountJob(tx, { recipient: email, jobType: "invitation", locale });
    await audit(tx, {
      actorId: actor.id,
      targetUserId: id,
      event: "invitation_created",
      detail: { role: input.role, delivery },
    });
    return { kind: "ok" as const, id, delivery };
  });
}

export async function resendInvitation(
  actor: AccountActor,
  userId: string,
  mode: EmailMode = currentEmailMode(),
  locale: "en" | "ar" = "en",
  providerNotAccepted = false,
  dispatchAbandoned = false,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  if (!(await allowAttempt(`invite-resend:${userId}`, 10, WINDOW_MS))) return { kind: "limited" as const };
  const delivery = deliveryFor(mode);
  if (!delivery) return { kind: "invalid" as const };
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status !== "invited") return { kind: "conflict" as const };
    const jobs = await tx
      .select({
        status: emailJob.status,
        deliveryUncertain: emailJob.deliveryUncertain,
        error: emailJob.error,
        dispatchToken: emailJob.dispatchToken,
      })
      .from(emailJob)
      .where(and(eq(emailJob.recipient, found.email), eq(emailJob.jobType, "invitation")))
      .for("update");
    const dispatchActive = jobs.some((job) => Boolean(job.dispatchToken));
    if (dispatchActive && !dispatchAbandoned) return { kind: "dispatch_active" as const };
    const uncertain = jobs.some((job) => deliveryIsUncertain(job));
    if (uncertain && !providerNotAccepted) return { kind: "confirmation_required" as const };
    if (dispatchAbandoned) {
      await tx
        .update(emailJob)
        .set({ dispatchToken: null, updatedAt: new Date() })
        .where(and(eq(emailJob.recipient, found.email), eq(emailJob.jobType, "invitation")));
    }
    await revokeAccountTokens(tx, found.id, ["invitation"]);
    if (delivery === "queued") await queueAccountJob(tx, { recipient: found.email, jobType: "invitation", locale });
    await audit(tx, {
      actorId: actor.id,
      targetUserId: found.id,
      event: uncertain || dispatchAbandoned ? "invitation_resend_confirmed" : "invitation_resent",
      detail: {
        delivery,
        ...(uncertain ? { providerNotAccepted: true } : {}),
        ...(dispatchAbandoned ? { dispatchAbandoned: true } : {}),
      },
    });
    return { kind: "ok" as const, delivery };
  });
}

export async function revokeInvitation(actor: AccountActor, userId: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status !== "invited") return { kind: "conflict" as const };
    await revokeAccountTokens(tx, found.id, ["invitation"]);
    await audit(tx, { actorId: actor.id, targetUserId: found.id, event: "invitation_revoked", detail: {} });
    return { kind: "ok" as const };
  });
}

export async function completeInvitation(token: string, password: string, confirmation: string) {
  if (!(await allowAttempt(`setup:${token.slice(0, 12)}`, 10, WINDOW_MS))) return { kind: "limited" as const };
  if (!validPassword(password) || password !== confirmation) return { kind: "invalid" as const };
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const taken = await takeAccountToken(tx, token, "invitation");
    if (!taken) return { kind: "invalid" as const };
    const [found] = await tx.select().from(user).where(eq(user.id, taken.userId)).for("update").limit(1);
    if (!found || found.status !== "invited") return { kind: "invalid" as const };
    const now = new Date();
    const [credential] = await tx
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, found.id), eq(account.providerId, "credential")))
      .limit(1);
    if (credential) {
      await tx.update(account).set({ password: passwordHash, updatedAt: now }).where(eq(account.id, credential.id));
    } else {
      await tx.insert(account).values({
        id: randomUUID(),
        accountId: found.id,
        providerId: "credential",
        userId: found.id,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx
      .update(user)
      .set({ status: "active", activatedAt: now, emailVerified: true, updatedAt: now })
      .where(eq(user.id, found.id));
    await audit(tx, { actorLabel: "unauthenticated", targetUserId: found.id, event: "invitation_completed", detail: {} });
    return { kind: "ok" as const };
  });
}

export async function updateOwnName(actor: AccountActor, name: string) {
  const next = name.trim();
  if (!next) return { kind: "invalid" as const };
  const [found] = await db.select({ name: user.name, status: user.status }).from(user).where(eq(user.id, actor.id)).limit(1);
  if (!found || found.status !== "active") return { kind: "forbidden" as const };
  await db.update(user).set({ name: next, updatedAt: new Date() }).where(eq(user.id, actor.id));
  await audit(db, { actorId: actor.id, targetUserId: actor.id, event: "name_changed", detail: { from: found.name, to: next } });
  return { kind: "ok" as const };
}

export async function updateUserName(actor: AccountActor, userId: string, name: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const next = name.trim();
  if (!next) return { kind: "invalid" as const };
  const [found] = await db.select({ name: user.name, status: user.status }).from(user).where(eq(user.id, userId)).limit(1);
  if (!found) return { kind: "not_found" as const };
  if (found.status === "archived") return { kind: "conflict" as const };
  await db.update(user).set({ name: next, updatedAt: new Date() }).where(eq(user.id, userId));
  await audit(db, { actorId: actor.id, targetUserId: userId, event: "name_changed", detail: { from: found.name, to: next } });
  return { kind: "ok" as const };
}

export async function requestEmailChange(
  actor: AccountActor,
  userId: string,
  nextEmail: string,
  password: string,
  mode: EmailMode = currentEmailMode(),
  locale: "en" | "ar" = "en",
) {
  const gate = await requireAdminPassword(actor, password);
  if (gate.kind !== "ok") return gate;
  const email = emailAddress(nextEmail);
  if (!email) return { kind: "invalid" as const };
  const delivery = deliveryFor(mode);
  if (!delivery) return { kind: "invalid" as const };
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status === "deactivated" || found.status === "archived") return { kind: "conflict" as const };
    if (found.email === email) return { kind: "invalid" as const };
    const [taken] = await tx
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.email, email), ne(user.id, found.id)))
      .limit(1);
    if (taken) return { kind: "conflict" as const };
    await tx.update(user).set({ pendingEmail: email, updatedAt: new Date() }).where(eq(user.id, found.id));
    await revokeAccountTokens(tx, found.id, ["email_change"]);
    if (delivery === "queued") {
      await queueAccountJob(tx, { recipient: email, jobType: "email_change", locale });
      await queueAccountJob(tx, { recipient: found.email, jobType: "email_notice", locale });
    }
    await audit(tx, {
      actorId: actor.id,
      targetUserId: found.id,
      event: "email_change_requested",
      detail: { from: found.email, to: email, delivery },
    });
    return { kind: "ok" as const, delivery };
  });
}

export async function confirmEmailChange(token: string) {
  if (!(await allowAttempt(`email-confirm:${token.slice(0, 12)}`, 10, WINDOW_MS))) return { kind: "limited" as const };
  return db.transaction(async (tx) => {
    const [taken] = await tx.select().from(accountToken).where(eq(accountToken.secretHash, secretHash(token))).for("update").limit(1);
    if (!taken || taken.purpose !== "email_change" || !taken.pendingEmail || taken.consumedAt || taken.revokedAt || taken.expiresAt.getTime() <= Date.now()) {
      return { kind: "invalid" as const };
    }
    const [found] = await tx.select().from(user).where(eq(user.id, taken.userId)).for("update").limit(1);
    if (!found || found.status !== "active" || found.pendingEmail !== taken.pendingEmail) {
      await tx.update(accountToken).set({ consumedAt: new Date() }).where(eq(accountToken.id, taken.id));
      return { kind: "invalid" as const };
    }
    const [other] = await tx
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.email, taken.pendingEmail), ne(user.id, found.id)))
      .for("update")
      .limit(1);
    if (other) return { kind: "conflict" as const };
    const consumed = await tx
      .update(accountToken)
      .set({ consumedAt: new Date() })
      .where(and(eq(accountToken.id, taken.id), isNull(accountToken.consumedAt), isNull(accountToken.revokedAt)));
    if ((consumed[0] as ResultSetHeader).affectedRows !== 1) return { kind: "invalid" as const };
    const now = new Date();
    const updated = await tx
      .update(user)
      .set({ email: taken.pendingEmail, pendingEmail: null, emailVerified: true, updatedAt: now })
      .where(and(eq(user.id, found.id), eq(user.pendingEmail, taken.pendingEmail)));
    if ((updated[0] as ResultSetHeader).affectedRows !== 1) return { kind: "conflict" as const };
    await revokeAccountTokens(tx, found.id, ["invitation", "password_reset", "email_change"]);
    await tx.delete(session).where(eq(session.userId, found.id));
    await audit(tx, {
      actorLabel: "unauthenticated",
      targetUserId: found.id,
      event: "email_change_confirmed",
      detail: { from: found.email, to: taken.pendingEmail },
    });
    return { kind: "ok" as const };
  });
}

export async function changeRole(
  actor: AccountActor,
  userId: string,
  role: AccountRole,
  password: string,
  assignmentAction: "keep" | "reassign" | "unassign",
  reassignTo?: string | null,
) {
  const gate = await requireAdminPassword(actor, password);
  if (gate.kind !== "ok") return gate;
  if (role !== "admin" && role !== "staff") return { kind: "invalid" as const };
  return db.transaction(async (tx) => {
    const admins = await lockActiveAdminIds(tx);
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status !== "active") return { kind: "conflict" as const };
    if (found.role === role) return { kind: "ok" as const, ended: false };
    if (found.role === "admin" && role !== "admin" && lastAdminBlocked(admins, found.id)) return { kind: "last_admin" as const };
    const assigned = await tx.select({ id: submission.id }).from(submission).where(eq(submission.ownerId, found.id));
    if (assigned.length > 0) {
      const moved = await applyAssignmentAction(tx, found.id, assignmentAction, reassignTo);
      if (moved !== "ok") return moved;
    }
    await tx.update(user).set({ role, updatedAt: new Date() }).where(eq(user.id, found.id));
    await tx.delete(session).where(eq(session.userId, found.id));
    await audit(tx, {
      actorId: actor.id,
      targetUserId: found.id,
      event: "role_changed",
      detail: { from: found.role, to: role, assignments: assignmentAction },
    });
    return { kind: "ok" as const, ended: actor.id === found.id };
  });
}

async function applyAssignmentAction(
  tx: Pick<typeof db, "select" | "update">,
  fromUserId: string,
  action: "keep" | "reassign" | "unassign",
  reassignTo?: string | null,
) {
  if (action === "keep") return "ok" as const;
  if (action === "unassign") {
    await tx.update(submission).set({ ownerId: null }).where(eq(submission.ownerId, fromUserId));
    return "ok" as const;
  }
  if (!reassignTo || reassignTo === fromUserId) return { kind: "invalid" as const };
  const [locked] = await tx
    .select({ id: user.id, status: user.status })
    .from(user)
    .where(eq(user.id, reassignTo))
    .for("update")
    .limit(1);
  if (!locked || locked.status !== "active") return { kind: "invalid" as const };
  await tx.update(submission).set({ ownerId: reassignTo }).where(eq(submission.ownerId, fromUserId));
  return "ok" as const;
}

export async function deactivateUser(
  actor: AccountActor,
  userId: string,
  password: string,
  assignmentAction: "keep" | "reassign" | "unassign",
  reassignTo?: string | null,
) {
  const gate = await requireAdminPassword(actor, password);
  if (gate.kind !== "ok") return gate;
  return db.transaction(async (tx) => {
    const admins = await lockActiveAdminIds(tx);
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status === "deactivated") return { kind: "ok" as const };
    if (found.status === "archived") return { kind: "conflict" as const };
    if (found.role === "admin" && found.status === "active" && lastAdminBlocked(admins, found.id)) return { kind: "last_admin" as const };
    const assigned = await tx.select({ id: submission.id }).from(submission).where(eq(submission.ownerId, found.id));
    if (assigned.length > 0) {
      const moved = await applyAssignmentAction(tx, found.id, assignmentAction, reassignTo);
      if (moved !== "ok") return moved;
    }
    return commitDeactivation(tx, found.id, {
      actorId: actor.id,
      actorLabel: "user",
      detail: { assignments: assignmentAction },
    });
  });
}

export async function commitDeactivation(
  tx: Pick<typeof db, "select" | "update" | "delete" | "insert">,
  targetId: string,
  source: { actorId: string | null; actorLabel: "user" | "cli" | "system"; detail: Record<string, unknown> },
) {
  const admins = await lockActiveAdminIds(tx);
  const [found] = await tx.select().from(user).where(eq(user.id, targetId)).for("update").limit(1);
  if (!found) return { kind: "not_found" as const };
  if (found.status === "deactivated") return { kind: "ok" as const };
  if (found.status === "archived") return { kind: "conflict" as const };
  if (found.role === "admin" && found.status === "active" && lastAdminBlocked(admins, found.id)) {
    return { kind: "last_admin" as const };
  }
  const now = new Date();
  await tx.update(user).set({ status: "deactivated", deactivatedAt: now, pendingEmail: null, updatedAt: now }).where(eq(user.id, found.id));
  await revokeAccountTokens(tx, found.id, ["invitation", "password_reset", "email_change"]);
  await tx.delete(session).where(eq(session.userId, found.id));
  await audit(tx, {
    actorId: source.actorId,
    actorLabel: source.actorLabel,
    targetUserId: found.id,
    event: "deactivated",
    detail: source.detail,
  });
  return { kind: "ok" as const };
}

export async function reactivateUser(actor: AccountActor, userId: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status !== "deactivated") return { kind: "conflict" as const };
    const nextStatus: AccountStatus = found.activatedAt ? "active" : "invited";
    await tx
      .update(user)
      .set({ status: nextStatus, deactivatedAt: null, updatedAt: new Date() })
      .where(eq(user.id, found.id));
    await audit(tx, { actorId: actor.id, targetUserId: found.id, event: "reactivated", detail: { status: nextStatus } });
    return { kind: "ok" as const, status: nextStatus };
  });
}

export async function archiveUser(
  actor: AccountActor,
  userId: string,
  password: string,
  assignmentAction: "reassign" | "unassign",
  reassignTo: string | null | undefined,
  expectedFingerprint: string,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  if (actor.id === userId) return { kind: "conflict" as const };
  if (!expectedFingerprint || typeof expectedFingerprint !== "string" || !FINGERPRINT_FORMAT.test(expectedFingerprint)) {
    return { kind: "invalid" as const };
  }
  const gate = await requireAdminPassword(actor, password);
  if (gate.kind !== "ok") return gate;
  return db.transaction(async (tx) => {
    const admins = await lockActiveAdminIds(tx);
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.id === actor.id) return { kind: "conflict" as const };
    if (found.role === "admin" && found.status === "active" && lastAdminBlocked(admins, found.id)) {
      return { kind: "last_admin" as const };
    }
    if (found.status !== "deactivated") return { kind: "conflict" as const };
    const assigned = await tx.select({ id: submission.id }).from(submission).where(eq(submission.ownerId, found.id));

    // Validate fingerprint under coordinated lock
    const currentFingerprint = computeAccountFingerprint({
      userId: found.id,
      status: found.status,
      updatedAt: found.updatedAt,
      assignedProjectIds: assigned.map((r) => r.id),
    });
    if (currentFingerprint !== expectedFingerprint) {
      return { kind: "conflict" as const };
    }

    if (assignmentAction === "reassign") {
      if (!reassignTo || reassignTo === found.id) return { kind: "invalid" as const };
      const [next] = await tx
        .select({ id: user.id, status: user.status })
        .from(user)
        .where(eq(user.id, reassignTo))
        .for("update")
        .limit(1);
      if (!next || next.status !== "active") return { kind: "invalid" as const };
      if (assigned.length > 0) {
        await tx.update(submission).set({ ownerId: reassignTo }).where(eq(submission.ownerId, found.id));
      }
    } else if (assignmentAction === "unassign") {
      if (assigned.length > 0) {
        await tx.update(submission).set({ ownerId: null }).where(eq(submission.ownerId, found.id));
      }
    } else if (assigned.length > 0) {
      return { kind: "invalid" as const };
    }
    const now = new Date();
    await tx
      .update(user)
      .set({ status: "archived", pendingEmail: null, updatedAt: now })
      .where(eq(user.id, found.id));
    await revokeAccountTokens(tx, found.id, ["invitation", "password_reset", "email_change"]);
    await tx.delete(session).where(eq(session.userId, found.id));
    const recipientsToCancel = [found.email, ...(found.pendingEmail ? [found.pendingEmail] : [])];
    await tx
      .update(emailJob)
      .set({ status: "failed", error: "Account archived.", updatedAt: now })
      .where(
        and(
          inArray(emailJob.jobType, ["invitation", "password_recovery", "email_change"]),
          inArray(emailJob.recipient, recipientsToCancel),
          eq(emailJob.status, "queued"),
        ),
      );
    await audit(tx, {
      actorId: actor.id,
      actorLabel: "user",
      targetUserId: found.id,
      event: "archived",
      detail: {
        assignments: assigned.length > 0 ? assignmentAction : "none",
        reassignedTo: assigned.length > 0 && assignmentAction === "reassign" ? reassignTo : null,
        count: assigned.length,
      },
    });
    return { kind: "ok" as const };
  });
}

export async function restoreUser(actor: AccountActor, userId: string, expectedFingerprint: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  if (!expectedFingerprint || typeof expectedFingerprint !== "string" || !FINGERPRINT_FORMAT.test(expectedFingerprint)) {
    return { kind: "invalid" as const };
  }
  return db.transaction(async (tx) => {
    const [found] = await tx.select().from(user).where(eq(user.id, userId)).for("update").limit(1);
    if (!found) return { kind: "not_found" as const };
    if (found.status !== "archived") return { kind: "conflict" as const };

    const assigned = await tx.select({ id: submission.id }).from(submission).where(eq(submission.ownerId, found.id));
    const currentFingerprint = computeAccountFingerprint({
      userId: found.id,
      status: found.status,
      updatedAt: found.updatedAt,
      assignedProjectIds: assigned.map((r) => r.id),
    });
    if (currentFingerprint !== expectedFingerprint) {
      return { kind: "conflict" as const };
    }

    const now = new Date();
    await tx
      .update(user)
      .set({ status: "deactivated", updatedAt: now })
      .where(eq(user.id, found.id));
    await audit(tx, {
      actorId: actor.id,
      actorLabel: "user",
      targetUserId: found.id,
      event: "restored",
      detail: { status: "deactivated" },
    });
    return { kind: "ok" as const, status: "deactivated" as const };
  });
}

export async function revokeOwnSessions(actor: AccountActor) {
  await db.delete(session).where(eq(session.userId, actor.id));
  await audit(db, { actorId: actor.id, targetUserId: actor.id, event: "sessions_revoked", detail: {} });
  return { kind: "ok" as const };
}

export async function revokeUserSessions(actor: AccountActor, userId: string, password: string) {
  const gate = await requireAdminPassword(actor, password);
  if (gate.kind !== "ok") return gate;
  const [found] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
  if (!found) return { kind: "not_found" as const };
  await db.delete(session).where(eq(session.userId, found.id));
  await audit(db, { actorId: actor.id, targetUserId: found.id, event: "sessions_revoked", detail: {} });
  return { kind: "ok" as const };
}

export async function changeOwnPassword(actor: AccountActor, currentPassword: string, password: string, confirmation: string) {
  if (!validPassword(password) || password !== confirmation) return { kind: "invalid" as const };
  if (!(await passwordMatches(actor.id, currentPassword))) return { kind: "reauth" as const };
  const now = new Date();
  const updated = await db
    .update(account)
    .set({ password: await hashPassword(password), updatedAt: now })
    .where(and(eq(account.userId, actor.id), eq(account.providerId, "credential")));
  if ((updated[0] as ResultSetHeader).affectedRows !== 1) return { kind: "invalid" as const };
  await revokeAccountTokens(db, actor.id, ["password_reset"]);
  await db.delete(session).where(eq(session.userId, actor.id));
  await audit(db, { actorId: actor.id, targetUserId: actor.id, event: "password_changed", detail: {} });
  return { kind: "ok" as const };
}

export async function prepareAccountEmail(jobType: string, recipient: string) {
  if (jobType === "email_notice") return { kind: "notice" as const };
  const purpose: TokenPurpose | null = jobType === "invitation" ? "invitation" : jobType === "email_change" ? "email_change" : null;
  if (!purpose) return { kind: "failed" as const, error: "Unknown account message." };
  const [owner] = await db
    .select({ id: user.id, status: user.status, pendingEmail: user.pendingEmail })
    .from(user)
    .where(purpose === "email_change" ? eq(user.pendingEmail, recipient) : eq(user.email, recipient))
    .limit(1);
  if (!owner) return { kind: "failed" as const, error: "No account is waiting for this message." };
  if (purpose === "invitation" && owner.status !== "invited") return { kind: "failed" as const, error: "This invitation is no longer open." };
  if (purpose === "email_change" && (owner.status === "deactivated" || owner.pendingEmail !== recipient)) {
    return { kind: "failed" as const, error: "This email change is no longer open." };
  }
  const token = await db.transaction(async (tx) =>
    issueAccountToken(tx, { userId: owner.id, purpose, pendingEmail: purpose === "email_change" ? recipient : null }),
  );
  return { kind: "token" as const, userId: owner.id, token, purpose };
}

export async function discardAccountToken(userId: string, purpose: TokenPurpose) {
  await revokeAccountTokens(db, userId, [purpose]);
}
