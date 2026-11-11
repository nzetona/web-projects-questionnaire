import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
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

loadLocalEnv();

const email = `staff-test-${Date.now()}@example.com`;
const password = "test-password-123";

describe("staff auth", () => {
  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { user } = await import("../src/server/db/schema");
    await db.delete(user).where(eq(user.email, email));
  });

  it("rejects public sign-up, blocks a deactivated account, and revokes its session", async () => {
    const { auth } = await import("../src/server/auth/auth");
    const { createStaffAccount, deactivateStaff, revokeStaffSessions } = await import(
      "../src/server/auth/staff"
    );
    const { db } = await import("../src/server/db");
    const { session, user } = await import("../src/server/db/schema");

    await expect(
      auth.api.signUpEmail({
        body: { email: "public@example.com", password, name: "Public" },
      }),
    ).rejects.toThrow();

    const created = await createStaffAccount({
      email,
      name: "Test Staff",
      password,
      role: "staff",
    });
    const signedIn = await auth.api.signInEmail({
      body: { email, password },
    });
    expect(signedIn.user.email).toBe(email);

    const sessions = await db.select().from(session).where(eq(session.userId, created.id));
    expect(sessions.length).toBe(1);

    await revokeStaffSessions(email);
    const afterRevoke = await db.select().from(session).where(eq(session.userId, created.id));
    expect(afterRevoke).toHaveLength(0);

    await auth.api.signInEmail({ body: { email, password } });
    await deactivateStaff(email);
    const deactivated = await db.select().from(user).where(eq(user.id, created.id));
    expect(deactivated[0]?.deactivatedAt).toBeInstanceOf(Date);
    await expect(auth.api.signInEmail({ body: { email, password } })).rejects.toThrow();
    const afterDeactivate = await db.select().from(session).where(eq(session.userId, created.id));
    expect(afterDeactivate).toHaveLength(0);
  });
});
