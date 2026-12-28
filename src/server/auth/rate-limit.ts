import { eq, lt } from "drizzle-orm";
import { db } from "../db/index.ts";
import { authRateLimit } from "../db/schema.ts";

const PRUNE_INTERVAL_MS = 5 * 60 * 1000;
const DEFAULT_PRUNE_MAX_AGE_MS = 60 * 60 * 1000;
let lastPrunedAt = 0;

export async function pruneExpiredRateLimits(maxAgeMs = DEFAULT_PRUNE_MAX_AGE_MS) {
  const cutoff = new Date(Date.now() - Math.max(maxAgeMs, 0));
  await db.delete(authRateLimit).where(lt(authRateLimit.windowStart, cutoff));
}

export async function allowAttempt(key: string, limit: number, windowMs: number) {
  const now = new Date();
  const allowed = await db.transaction(async (tx) => {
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

  if (now.getTime() - lastPrunedAt >= PRUNE_INTERVAL_MS) {
    lastPrunedAt = now.getTime();
    try {
      await pruneExpiredRateLimits(Math.max(DEFAULT_PRUNE_MAX_AGE_MS, windowMs));
    } catch {
      // Opportunistic cleanup must not block request handling.
    }
  }

  return allowed;
}
