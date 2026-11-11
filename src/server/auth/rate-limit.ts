import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { authRateLimit } from "../db/schema.ts";

export async function allowAttempt(key: string, limit: number, windowMs: number) {
  const now = new Date();
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(authRateLimit).where(eq(authRateLimit.id, key)).for("update").limit(1);
    if (!row || now.getTime() - row.windowStart.getTime() >= windowMs) {
      await tx
        .insert(authRateLimit)
        .values({ id: key, windowStart: now, attempts: 1 })
        .onDuplicateKeyUpdate({ set: { windowStart: now, attempts: 1 } });
      return true;
    }
    if (row.attempts >= limit) return false;
    await tx.update(authRateLimit).set({ attempts: row.attempts + 1 }).where(eq(authRateLimit.id, key));
    return true;
  });
}
