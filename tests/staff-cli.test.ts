import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

describe("CLI account deactivation", () => {
  const userIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { account, accountAudit, accountToken, session, user } = await import("../src/server/db/schema");
    if (userIds.length === 0) return;
    await db.delete(accountToken).where(inArray(accountToken.userId, userIds));
    await db.delete(session).where(inArray(session.userId, userIds));
    await db.delete(accountAudit).where(inArray(accountAudit.targetUserId, userIds));
    await db.delete(account).where(inArray(account.userId, userIds));
    await db.delete(user).where(inArray(user.id, userIds));
  });

  it("deactivates another account and refuses the last active administrator", async () => {
    const { createStaffAccount, deactivateStaff } = await import("../src/server/auth/staff");
    const { db } = await import("../src/server/db");
    const { accountAudit, accountToken, session, user } = await import("../src/server/db/schema");
    const password = "cli-password-123";
    const first = await createStaffAccount({ email: `cli-admin-${randomUUID()}@example.com`, name: "CLI Admin", password, role: "admin" });
    const second = await createStaffAccount({ email: `cli-other-${randomUUID()}@example.com`, name: "CLI Other", password, role: "admin" });
    userIds.push(first.id, second.id);
    const now = new Date();
    await db.insert(session).values({
      id: randomUUID(),
      expiresAt: new Date(Date.now() + 60_000),
      token: randomUUID(),
      createdAt: now,
      updatedAt: now,
      userId: second.id,
    });
    await db.insert(accountToken).values({
      id: randomUUID(),
      userId: second.id,
      purpose: "password_reset",
      secretHash: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: now,
    });

    await deactivateStaff(second.email);
    const [deactivated] = await db.select().from(user).where(eq(user.id, second.id));
    expect(deactivated?.status).toBe("deactivated");
    expect(await db.select().from(session).where(eq(session.userId, second.id))).toHaveLength(0);
    const [token] = await db.select().from(accountToken).where(eq(accountToken.userId, second.id));
    expect(token?.revokedAt).toBeInstanceOf(Date);
    const [audit] = await db.select().from(accountAudit).where(eq(accountAudit.targetUserId, second.id));
    expect(audit).toMatchObject({ event: "deactivated", actorLabel: "cli", actorId: null });

    await expect(deactivateStaff(first.email)).rejects.toThrow(/last active administrator/);
    const [remaining] = await db.select({ status: user.status }).from(user).where(eq(user.id, first.id));
    expect(remaining?.status).toBe("active");
  });
});
