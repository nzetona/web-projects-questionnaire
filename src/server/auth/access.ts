import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { session, user } from "../db/schema.ts";
import { auth } from "./auth.ts";

export type ActiveSession = {
  user: { id: string; role: "admin" | "staff"; name: string; email: string };
};

export async function loadAccountAccess(userId: string): Promise<ActiveSession | null> {
  const [row] = await db
    .select({ id: user.id, role: user.role, name: user.name, email: user.email, status: user.status })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  if (!row || row.status !== "active" || (row.role !== "admin" && row.role !== "staff")) {
    await db.delete(session).where(eq(session.userId, userId));
    return null;
  }
  return { user: { id: row.id, role: row.role, name: row.name, email: row.email } };
}

export async function requireActiveSession() {
  const current = await auth.api.getSession({ headers: await headers() });
  if (!current) return null;
  return loadAccountAccess(current.user.id);
}
