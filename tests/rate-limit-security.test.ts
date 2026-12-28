import { randomUUID } from "node:crypto";
import { eq, inArray, like } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";
import { POST as resumeAttemptRoute } from "../src/app/api/attempts/resume/route";
import { POST as emailChangeConfirmRoute } from "../src/app/api/email-change/confirm/route";
import { POST as passwordResetConfirmRoute } from "../src/app/api/password-reset/confirm/route";
import { POST as passwordResetRoute } from "../src/app/api/password-reset/route";
import { POST as setupRoute } from "../src/app/api/setup/route";
import { appUrl } from "../src/server/auth/tokens";
import { clientKey, PUBLIC_LIMITS } from "../src/server/questionnaire/public-limit";

function jsonRequest(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("trusted client IP resolution", () => {
  it("ignores spoofed leftmost x-forwarded-for entries and uses rightmost IP", () => {
    const a = new Request("http://localhost/api/attempts", {
      headers: { "x-forwarded-for": "1.2.3.4, 203.0.113.10" },
    });
    const b = new Request("http://localhost/api/attempts", {
      headers: { "x-forwarded-for": "9.8.7.6, 203.0.113.10" },
    });
    const c = new Request("http://localhost/api/attempts", {
      headers: { "x-forwarded-for": "203.0.113.10, 198.51.100.20" },
    });
    expect(clientKey(a)).toBe(clientKey(b));
    expect(clientKey(a)).not.toBe(clientKey(c));
  });

  it("prefers x-vercel-forwarded-for over spoofable headers", () => {
    const a = new Request("http://localhost/api/attempts", {
      headers: {
        "x-vercel-forwarded-for": "198.51.100.77",
        "cf-connecting-ip": "198.51.100.1",
        "x-real-ip": "198.51.100.2",
        "x-forwarded-for": "198.51.100.3",
      },
    });
    const b = new Request("http://localhost/api/attempts", {
      headers: { "x-vercel-forwarded-for": "198.51.100.77" },
    });
    expect(clientKey(a)).toBe(clientKey(b));
  });
});

describe("appUrl production safety", () => {
  it("throws in production when PUBLIC_APP_URL is missing or local", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIC_APP_URL", "");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    try {
      expect(() => appUrl("/reset-password", "tok", "en")).toThrow(/PUBLIC_APP_URL/);
      vi.stubEnv("PUBLIC_APP_URL", "http://localhost:3000");
      expect(() => appUrl("/reset-password", "tok", "en")).toThrow(/PUBLIC_APP_URL/);
      vi.stubEnv("PUBLIC_APP_URL", "https://portal.effective.ae/");
      expect(appUrl("/reset-password", "tok", "ar")).toBe(
        "https://portal.effective.ae/reset-password?token=tok&locale=ar",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("rate limit coverage, pruning, and bounded bodies", () => {
  const userIds: string[] = [];
  const recipients: string[] = [];
  const rateKeys: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { account, accountAudit, authRateLimit, emailJob, user } = await import("../src/server/db/schema");
    if (userIds.length > 0) {
      await db.delete(accountAudit).where(inArray(accountAudit.targetUserId, userIds));
      await db.delete(account).where(inArray(account.userId, userIds));
    }
    if (recipients.length > 0) await db.delete(emailJob).where(inArray(emailJob.recipient, recipients));
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
    if (rateKeys.length > 0) await db.delete(authRateLimit).where(inArray(authRateLimit.id, rateKeys));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "public:resume:%"));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "ip:setup:%"));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "ip:reset-confirm:%"));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "ip:email-confirm:%"));
    await db.delete(authRateLimit).where(like(authRateLimit.id, "ip:password-reset:%"));
  });

  it("prunes expired auth_rate_limit rows and keeps active ones", async () => {
    const { db } = await import("../src/server/db");
    const { authRateLimit } = await import("../src/server/db/schema");
    const { pruneExpiredRateLimits } = await import("../src/server/auth/rate-limit");

    const oldKey = `test-expired-${randomUUID()}`;
    const freshKey = `test-fresh-${randomUUID()}`;
    rateKeys.push(oldKey, freshKey);

    await db.insert(authRateLimit).values([
      { id: oldKey, windowStart: new Date(Date.now() - 2 * 60 * 60 * 1000), attempts: 5 },
      { id: freshKey, windowStart: new Date(), attempts: 2 },
    ]);

    await pruneExpiredRateLimits(60 * 60 * 1000);

    expect(await db.select().from(authRateLimit).where(eq(authRateLimit.id, oldKey))).toHaveLength(0);
    expect(await db.select().from(authRateLimit).where(eq(authRateLimit.id, freshKey))).toHaveLength(1);
  });

  it("enforces bounded bodies on setup, password-reset confirm, and email-change confirm", async () => {
    const oversized = { token: "t".repeat(5_000), password: "password123", confirmation: "password123" };
    const ip = { "x-vercel-forwarded-for": `198.51.100.${Math.floor(Math.random() * 100) + 1}` };

    expect((await setupRoute(jsonRequest("http://localhost/api/setup", oversized, ip))).status).toBe(413);
    expect(
      (await passwordResetConfirmRoute(jsonRequest("http://localhost/api/password-reset/confirm", oversized, ip)))
        .status,
    ).toBe(413);
    expect(
      (await emailChangeConfirmRoute(jsonRequest("http://localhost/api/email-change/confirm", oversized, ip))).status,
    ).toBe(413);
  });

  it("rate-limits /api/attempts/resume, /api/setup, /api/password-reset/confirm, and /api/email-change/confirm by IP", async () => {
    const resumeIp = { "x-vercel-forwarded-for": "203.0.113.101" };
    for (let i = 0; i < PUBLIC_LIMITS.resume; i += 1) {
      const res = await resumeAttemptRoute(
        jsonRequest("http://localhost/api/attempts/resume", {}, { ...resumeIp, "Questionnaire-Attempt": "missing" }),
      );
      expect(res.status).toBe(404);
    }
    expect(
      (
        await resumeAttemptRoute(
          jsonRequest("http://localhost/api/attempts/resume", {}, { ...resumeIp, "Questionnaire-Attempt": "missing" }),
        )
      ).status,
    ).toBe(429);

    const setupIp = { "x-vercel-forwarded-for": "203.0.113.102" };
    for (let i = 0; i < 10; i += 1) {
      expect((await setupRoute(jsonRequest("http://localhost/api/setup", {}, setupIp))).status).toBe(422);
    }
    expect((await setupRoute(jsonRequest("http://localhost/api/setup", {}, setupIp))).status).toBe(429);

    const resetConfirmIp = { "x-vercel-forwarded-for": "203.0.113.103" };
    for (let i = 0; i < 10; i += 1) {
      expect(
        (await passwordResetConfirmRoute(jsonRequest("http://localhost/api/password-reset/confirm", {}, resetConfirmIp)))
          .status,
      ).toBe(422);
    }
    expect(
      (await passwordResetConfirmRoute(jsonRequest("http://localhost/api/password-reset/confirm", {}, resetConfirmIp)))
        .status,
    ).toBe(429);

    const emailConfirmIp = { "x-vercel-forwarded-for": "203.0.113.104" };
    for (let i = 0; i < 10; i += 1) {
      expect(
        (await emailChangeConfirmRoute(jsonRequest("http://localhost/api/email-change/confirm", {}, emailConfirmIp)))
          .status,
      ).toBe(422);
    }
    expect(
      (await emailChangeConfirmRoute(jsonRequest("http://localhost/api/email-change/confirm", {}, emailConfirmIp)))
        .status,
    ).toBe(429);
  });

  it("enforces strict IP limit on POST /api/password-reset and per-recipient limit + cooldown", async () => {
    const { db } = await import("../src/server/db");
    const { authRateLimit, emailJob } = await import("../src/server/db/schema");
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const { queuePasswordReset } = await import("../src/server/auth/password-reset");

    const resetIp = { "x-vercel-forwarded-for": "203.0.113.105" };
    for (let i = 0; i < 5; i += 1) {
      const res = await passwordResetRoute(
        jsonRequest("http://localhost/api/password-reset", { email: "nobody@example.com", locale: "en" }, resetIp),
      );
      expect(res.status).not.toBe(429);
    }
    const blocked = await passwordResetRoute(
      jsonRequest("http://localhost/api/password-reset", { email: "nobody@example.com", locale: "en" }, resetIp),
    );
    expect(blocked.status).toBe(429);

    const email = `cooldown-${randomUUID()}@example.com`;
    recipients.push(email);
    rateKeys.push(`reset:${email}`);
    const account = await createStaffAccount({
      email,
      name: "Cooldown User",
      password: "old-password",
      role: "staff",
    });
    userIds.push(account.id);

    // Initial attempt (attempts=1), then mark accepted.
    expect(await queuePasswordReset(email, "en", "mailpit")).toMatchObject({ kind: "ok" });
    await db
      .update(emailJob)
      .set({ status: "accepted", updatedAt: new Date() })
      .where(eq(emailJob.recipient, email));

    // Cooldown prevents immediate re-queueing of a recently accepted job (attempts=2).
    expect(await queuePasswordReset(email, "en", "mailpit")).toMatchObject({ kind: "ok" });
    const [duringCooldown] = await db.select().from(emailJob).where(eq(emailJob.recipient, email));
    expect(duringCooldown?.status).toBe("accepted");

    // Once cooldown passes, the 3rd attempt (attempts=3) is allowed and updates the job.
    await db
      .update(emailJob)
      .set({ updatedAt: new Date(Date.now() - 2 * 60 * 1000) })
      .where(eq(emailJob.recipient, email));
    expect(await queuePasswordReset(email, "ar", "mailpit")).toMatchObject({ kind: "ok" });
    const [afterCooldown] = await db.select().from(emailJob).where(eq(emailJob.recipient, email));
    expect(afterCooldown?.status).toBe("queued");
    expect(afterCooldown?.locale).toBe("ar");

    // Fourth attempt is silently suppressed by the 3/15min per-recipient cap.
    expect(await queuePasswordReset(email, "en", "mailpit")).toMatchObject({ kind: "ok" });
    const [rateRow] = await db.select().from(authRateLimit).where(eq(authRateLimit.id, `reset:${email}`));
    expect(rateRow?.attempts).toBe(3);
    const [cappedJob] = await db.select().from(emailJob).where(eq(emailJob.recipient, email));
    expect(cappedJob?.locale).toBe("ar");
  });
});
