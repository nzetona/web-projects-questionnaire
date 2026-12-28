import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import type { ResultSetHeader } from "mysql2";
import { db } from "../db/index.ts";
import { account, accountAudit, emailJob, session, user } from "../db/schema.ts";
import { canQueueEmail, currentEmailMode, type EmailMode } from "../email/mode.ts";
import { deliveryIsUncertain } from "../email/uncertain.ts";
import { renderRecoveryEmail } from "../email/recovery-message.ts";
import { validPassword } from "./password-policy.ts";
import { allowAttempt } from "./rate-limit.ts";
import { appUrl, issueAccountToken, revokeAccountTokens, takeAccountToken } from "./tokens.ts";

const JOB_TYPE = "password_recovery";
const RESET_WINDOW_MS = 15 * 60 * 1000;
const RESET_RECIPIENT_LIMIT = 3;
const RESET_COOLDOWN_MS = 60 * 1000;

function recipientAddress(value: string): string | null {
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  return email;
}

export async function adminSendPasswordReset(
  actor: { id: string; role: string },
  userId: string,
  locale: "en" | "ar",
  mode: EmailMode = currentEmailMode(),
  providerNotAccepted = false,
  dispatchAbandoned = false,
) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const [found] = await db.select({ email: user.email, status: user.status }).from(user).where(eq(user.id, userId)).limit(1);
  if (!found) return { kind: "not_found" as const };
  if (found.status !== "active") return { kind: "conflict" as const };
  const [job] = await db
    .select({
      status: emailJob.status,
      deliveryUncertain: emailJob.deliveryUncertain,
      error: emailJob.error,
      dispatchToken: emailJob.dispatchToken,
    })
    .from(emailJob)
    .where(and(eq(emailJob.recipient, found.email), eq(emailJob.jobType, JOB_TYPE)))
    .limit(1);
  if (job?.dispatchToken && !dispatchAbandoned) return { kind: "dispatch_active" as const };
  if (job && deliveryIsUncertain(job) && !providerNotAccepted) return { kind: "confirmation_required" as const };
  const queued = await queuePasswordReset(found.email, locale, mode, {
    providerNotAccepted,
    dispatchAbandoned,
    actorId: actor.id,
  });
  if (queued.kind === "invalid") return { kind: "invalid" as const };
  return { kind: "ok" as const, delivery: queued.kind === "ok" ? ("queued" as const) : queued.kind };
}

export async function queuePasswordReset(
  email: string,
  locale: string,
  mode: EmailMode = currentEmailMode(),
  options?: { providerNotAccepted?: boolean; dispatchAbandoned?: boolean; actorId?: string },
) {
  const recipient = recipientAddress(email);
  const language = locale === "ar" ? "ar" : locale === "en" ? "en" : null;
  if (!recipient || !language) return { kind: "invalid" as const };
  if (mode === "disabled") return { kind: "disabled" as const };
  if (!canQueueEmail(mode)) return { kind: "unavailable" as const };
  if (!options?.actorId && !(await allowAttempt(`reset:${recipient}`, RESET_RECIPIENT_LIMIT, RESET_WINDOW_MS))) {
    return { kind: "ok" as const };
  }

  const [found] = await db
    .select({ id: user.id, status: user.status })
    .from(user)
    .where(eq(user.email, recipient))
    .limit(1);
  if (!found || found.status !== "active") return { kind: "ok" as const };

  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, found.id)).for("update").limit(1);
    const [existing] = await tx
      .select({
        id: emailJob.id,
        status: emailJob.status,
        deliveryUncertain: emailJob.deliveryUncertain,
        error: emailJob.error,
        dispatchToken: emailJob.dispatchToken,
        updatedAt: emailJob.updatedAt,
      })
      .from(emailJob)
      .where(and(eq(emailJob.recipient, recipient), eq(emailJob.jobType, JOB_TYPE)))
      .for("update")
      .limit(1);
    const now = new Date();
    if (existing?.dispatchToken && !options?.dispatchAbandoned) return { kind: "ok" as const };
    if (existing && deliveryIsUncertain(existing) && !options?.providerNotAccepted) return { kind: "ok" as const };
    const confirmed = Boolean(
      existing && ((deliveryIsUncertain(existing) && options?.providerNotAccepted) || options?.dispatchAbandoned),
    );
    if (
      existing &&
      !confirmed &&
      !options?.actorId &&
      existing.status !== "queued" &&
      now.getTime() - existing.updatedAt.getTime() < RESET_COOLDOWN_MS
    ) {
      return { kind: "ok" as const };
    }
    if (existing) {
      if (existing.status !== "sending") {
        await tx
          .update(emailJob)
          .set({
            status: "queued",
            locale: language,
            error: null,
            updatedAt: now,
            attempts: 0,
            deliveryUncertain: false,
            claimExpiresAt: null,
            claimToken: null,
            dispatchToken: null,
            nextAttemptAt: null,
          })
          .where(eq(emailJob.id, existing.id));
      }
    } else {
      await tx.insert(emailJob).values({
        id: randomUUID(),
        submissionId: null,
        revisionId: null,
        recipient,
        jobType: JOB_TYPE,
        locale: language,
        status: "queued",
        error: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.insert(accountAudit).values({
      id: randomUUID(),
      actorId: confirmed ? options?.actorId ?? null : null,
      actorLabel: confirmed && options?.actorId ? "user" : "unauthenticated",
      targetUserId: found.id,
      event: confirmed ? "password_reset_resend_confirmed" : "password_reset_requested",
      detail: confirmed ? { delivery: "queued", providerNotAccepted: true } : { delivery: "queued" },
      createdAt: now,
    });
    return { kind: "ok" as const };
  });
}

export async function preparePasswordResetEmail(recipient: string, locale: "en" | "ar") {
  const [found] = await db
    .select({ id: user.id, status: user.status })
    .from(user)
    .where(eq(user.email, recipient))
    .limit(1);
  if (!found || found.status !== "active") return { kind: "failed" as const, error: "No active account." };

  const token = await db.transaction(async (tx) => issueAccountToken(tx, { userId: found.id, purpose: "password_reset" }));
  const message = renderRecoveryEmail({ locale, url: appUrl("/reset-password", token, locale) });
  return { kind: "message" as const, userId: found.id, subject: message.subject, html: message.html };
}

export async function discardPasswordReset(userId: string) {
  await revokeAccountTokens(db, userId, ["password_reset"]);
}

export async function completePasswordReset(token: string, password: string) {
  if (!validPassword(password)) return { kind: "invalid" as const };
  if (!(await allowAttempt(`reset-complete:${token.slice(0, 12)}`, 10, 15 * 60 * 1000))) return { kind: "invalid" as const };

  return db.transaction(async (tx) => {
    const row = await takeAccountToken(tx, token, "password_reset");
    if (!row) return { kind: "invalid" as const };
    const [found] = await tx.select({ status: user.status }).from(user).where(eq(user.id, row.userId)).for("update").limit(1);
    if (!found || found.status !== "active") return { kind: "invalid" as const };
    const now = new Date();
    const updated = await tx
      .update(account)
      .set({ password: await hashPassword(password), updatedAt: now })
      .where(and(eq(account.userId, row.userId), eq(account.providerId, "credential")));
    if ((updated[0] as ResultSetHeader).affectedRows !== 1) return { kind: "invalid" as const };
    await revokeAccountTokens(tx, row.userId, ["password_reset"]);
    await tx.delete(session).where(eq(session.userId, row.userId));
    await tx.insert(accountAudit).values({
      id: randomUUID(),
      actorId: null,
      actorLabel: "unauthenticated",
      targetUserId: row.userId,
      event: "password_reset_completed",
      detail: {},
      createdAt: now,
    });
    return { kind: "ok" as const };
  });
}
