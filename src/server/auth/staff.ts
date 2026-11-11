import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { commitDeactivation } from "./accounts.ts";
import { db } from "../db/index.ts";
import { account, session, user } from "../db/schema.ts";

export type StaffRole = "admin" | "staff";

export async function createStaffAccount(input: {
  email: string;
  name: string;
  password: string;
  role: StaffRole;
}) {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!email.includes("@")) throw new Error("Enter a valid email.");
  if (name.length === 0) throw new Error("Enter a name.");
  if (input.password.length < 8) throw new Error("Password must be at least 8 characters.");

  const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
  if (existing.length > 0) throw new Error("That email already has an account.");

  const id = randomUUID();
  const now = new Date();
  await db.insert(user).values({
    id,
    name,
    email,
    emailVerified: true,
    role: input.role,
    status: "active",
    activatedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(input.password),
    createdAt: now,
    updatedAt: now,
  });
  return { id, email };
}

export async function bootstrapFirstAdmin(input: { email: string; name: string; password: string }) {
  const existing = await db.select({ id: user.id }).from(user).limit(1);
  if (existing.length > 0) throw new Error("A staff account already exists.");
  return createStaffAccount({ ...input, role: "admin" });
}

async function findStaff(email: string) {
  const normalized = email.trim().toLowerCase();
  const rows = await db.select({ id: user.id }).from(user).where(eq(user.email, normalized)).limit(1);
  const found = rows[0];
  if (!found) throw new Error("No staff account uses that email.");
  return found;
}

export async function revokeStaffSessions(email: string) {
  const found = await findStaff(email);
  await db.delete(session).where(eq(session.userId, found.id));
  return found;
}

export async function deactivateStaff(email: string) {
  const found = await findStaff(email);
  const result = await db.transaction(async (tx) =>
    commitDeactivation(tx, found.id, { actorId: null, actorLabel: "cli", detail: { source: "cli" } }),
  );
  if (result.kind === "last_admin") throw new Error("The last active administrator cannot be deactivated.");
  if (result.kind === "not_found") throw new Error("No staff account uses that email.");
  return found;
}
