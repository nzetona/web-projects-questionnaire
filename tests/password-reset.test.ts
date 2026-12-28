import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { verifyPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { renderRecoveryEmail } from "../src/server/email/recovery-message";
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

function sender(sent: OutboundMessage[], accept: boolean): MailSender {
  return {
    async send(message) {
      sent.push(message);
      if (!accept) throw new Error("Mailbox refused the message.");
    },
  };
}

describe("password recovery email", () => {
  it("uses the requested language and escapes the link", () => {
    const english = renderRecoveryEmail({ locale: "en", url: "https://example.com/reset?token=a<b>&locale=en" });
    const arabic = renderRecoveryEmail({ locale: "ar", url: "https://example.com/reset?token=token&locale=ar" });
    expect(english.subject).toBe("Reset your Effective password");
    expect(english.html).toContain("effective-logo-light.png");
    expect(english.html).toContain("https://effective.ae/");
    expect(english.html).toContain("Choose a new password");
    expect(english.html).toContain("a&lt;b&gt;");
    expect(english.html).toContain("&amp;");
    expect(english.html).not.toContain("a<b>");
    expect(arabic.html).toContain('dir="rtl"');
    expect(arabic.html).toContain("اختيار كلمة مرور جديدة");
    expect(arabic.subject).toBe("إعادة تعيين كلمة مرور إفكتيف");
  });
});

describe("password recovery outbox", () => {
  const userIds: string[] = [];
  const recipients: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { account, accountAudit, emailJob, passwordReset, session, user } = await import("../src/server/db/schema");
    if (userIds.length > 0) {
      await db.delete(accountAudit).where(inArray(accountAudit.targetUserId, userIds));
      await db.delete(passwordReset).where(inArray(passwordReset.userId, userIds));
      await db.delete(session).where(inArray(session.userId, userIds));
      await db.delete(account).where(inArray(account.userId, userIds));
    }
    if (recipients.length > 0) await db.delete(emailJob).where(inArray(emailJob.recipient, recipients));
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  it("keeps one recovery job and sends a single-use link", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { account, accountAudit, emailJob, passwordReset, session } = await import("../src/server/db/schema");
    const { createStaffAccount, deactivateStaff } = await import("../src/server/auth/staff");
    const { adminSendPasswordReset, completePasswordReset, queuePasswordReset } = await import("../src/server/auth/password-reset");
    const { runEmailWorker } = await import("../src/server/email/outbox");

    const activeEmail = `reset-${randomUUID()}@example.com`;
    const inactiveEmail = `inactive-${randomUUID()}@example.com`;
    recipients.push(activeEmail, inactiveEmail);
    const active = await createStaffAccount({
      email: activeEmail,
      name: "Reset Tester",
      password: "old-password",
      role: "staff",
    });
    const inactive = await createStaffAccount({
      email: inactiveEmail,
      name: "Inactive Tester",
      password: "old-password",
      role: "staff",
    });
    userIds.push(active.id, inactive.id);
    await deactivateStaff(inactiveEmail);

    expect(await queuePasswordReset("not-an-email", "en", "mailpit")).toMatchObject({ kind: "invalid" });
    expect(await queuePasswordReset(activeEmail, "en", "disabled")).toMatchObject({ kind: "disabled" });
    expect(await queuePasswordReset(activeEmail, "en", "live")).toMatchObject({ kind: "unavailable" });
    expect(await queuePasswordReset("missing@example.com", "en", "mailpit")).toMatchObject({ kind: "ok" });
    expect(await queuePasswordReset(inactiveEmail, "en", "mailpit")).toMatchObject({ kind: "ok" });
    expect(await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail))).toHaveLength(0);

    expect(await queuePasswordReset(` ${activeEmail.toUpperCase()} `, "en", "mailpit")).toMatchObject({ kind: "ok" });
    const [queued] = await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail));
    expect(queued?.status).toBe("queued");
    expect(queued?.jobType).toBe("password_recovery");
    expect(queued?.submissionId).toBeNull();
    await queuePasswordReset(activeEmail, "ar", "mailpit");
    const afterSecond = await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail));
    expect(afterSecond).toHaveLength(1);
    expect(afterSecond[0]?.id).toBe(queued?.id);
    expect(afterSecond[0]?.locale).toBe("ar");

    const refused: OutboundMessage[] = [];
    const failed = await runEmailWorker({ mode: "mailpit", transport: sender(refused, false), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    expect(failed).toMatchObject({ claimed: 1, accepted: 0, failed: 1 });
    const [failedJob] = await db.select().from(emailJob).where(eq(emailJob.id, queued?.id ?? ""));
    expect(failedJob?.status).toBe("failed");
    expect(await db.select().from(passwordReset).where(eq(passwordReset.userId, active.id))).toHaveLength(0);

    await queuePasswordReset(activeEmail, "ar", "mailpit");
    const [unchanged] = await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail));
    expect(unchanged?.status).toBe("failed");
    const admin = await createStaffAccount({
      email: `reset-admin-${randomUUID()}@example.com`,
      name: "Reset admin",
      password: "old-password",
      role: "admin",
    });
    userIds.push(admin.id);
    expect(await adminSendPasswordReset({ id: admin.id, role: "admin" }, active.id, "ar", "mailpit")).toMatchObject({ kind: "confirmation_required" });
    const [stillFailed] = await db.select().from(emailJob).where(eq(emailJob.id, queued?.id ?? ""));
    expect(stillFailed?.status).toBe("failed");
    await db.update(emailJob).set({ attempts: 5, error: "Delivery attempts are exhausted." }).where(eq(emailJob.id, queued?.id ?? ""));
    expect(await adminSendPasswordReset({ id: admin.id, role: "admin" }, active.id, "ar", "mailpit", true)).toMatchObject({ kind: "ok" });
    const [retried] = await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail));
    expect(retried?.id).toBe(queued?.id);
    expect(retried?.status).toBe("queued");
    expect(retried?.attempts).toBe(0);
    const audits = await db.select().from(accountAudit).where(eq(accountAudit.targetUserId, active.id));
    expect(audits.some((row) => row.event === "password_reset_resend_confirmed" && row.actorId === admin.id)).toBe(true);

    const sessionId = randomUUID();
    await db.insert(session).values({
      id: sessionId,
      expiresAt: new Date(Date.now() + 60_000),
      token: randomUUID(),
      createdAt: new Date(),
      updatedAt: new Date(),
      userId: active.id,
    });
    const sent: OutboundMessage[] = [];
    const accepted = await runEmailWorker({ mode: "mailpit", transport: sender(sent, true), storage: { async put() {}, async read() { return null; }, async remove() {} } });
    expect(accepted).toMatchObject({ claimed: 1, accepted: 1, failed: 0 });
    expect(sent[0]?.pdf).toBeUndefined();
    expect(sent[0]?.html).toContain('dir="rtl"');
    expect(sent[0]?.html).not.toContain("old-password");
    const token = sent[0]?.html.match(/token=([^"&]+)/)?.[1];
    expect(token).toBeTruthy();

    expect(await completePasswordReset(token ?? "", "short")).toMatchObject({ kind: "invalid" });
    expect(await completePasswordReset(token ?? "", "new-password")).toMatchObject({ kind: "ok" });
    expect(await completePasswordReset(token ?? "", "new-password")).toMatchObject({ kind: "invalid" });
    const [credential] = await db.select({ password: account.password }).from(account).where(eq(account.userId, active.id));
    expect(credential?.password).toBeTruthy();
    expect(await verifyPassword({ hash: credential?.password ?? "", password: "new-password" })).toBe(true);
    expect(await db.select().from(session).where(eq(session.id, sessionId))).toHaveLength(0);
    expect(await db.select().from(passwordReset).where(eq(passwordReset.userId, active.id))).toHaveLength(0);

    const stillOne = await db.select().from(emailJob).where(eq(emailJob.recipient, activeEmail));
    expect(stillOne).toHaveLength(1);
    expect(stillOne[0]?.status).toBe("accepted");
  });
});
