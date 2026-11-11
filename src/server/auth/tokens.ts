import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { ResultSetHeader } from "mysql2";
import { db } from "../db/index.ts";
import { accountToken } from "../db/schema.ts";

export const TOKEN_TTL_MS = {
  invitation: 48 * 60 * 60 * 1000,
  password_reset: 30 * 60 * 1000,
  email_change: 48 * 60 * 60 * 1000,
} as const;

export type TokenPurpose = keyof typeof TOKEN_TTL_MS;

type TokenWriter = Pick<typeof db, "update" | "insert" | "select">;

export function secretHash(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

export function appUrl(path: string, token: string, locale: "en" | "ar") {
  const base = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const url = new URL(path, base);
  url.searchParams.set("token", token);
  url.searchParams.set("locale", locale);
  return url.toString();
}

export async function issueAccountToken(
  tx: TokenWriter,
  input: { userId: string; purpose: TokenPurpose; pendingEmail?: string | null },
) {
  const now = new Date();
  await tx
    .update(accountToken)
    .set({ revokedAt: now })
    .where(
      and(
        eq(accountToken.userId, input.userId),
        eq(accountToken.purpose, input.purpose),
        isNull(accountToken.consumedAt),
        isNull(accountToken.revokedAt),
      ),
    );
  const token = randomBytes(32).toString("base64url");
  await tx.insert(accountToken).values({
    id: randomUUID(),
    userId: input.userId,
    purpose: input.purpose,
    secretHash: secretHash(token),
    expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[input.purpose]),
    consumedAt: null,
    revokedAt: null,
    pendingEmail: input.pendingEmail ?? null,
    createdAt: now,
  });
  return token;
}

export async function revokeAccountTokens(tx: TokenWriter, userId: string, purposes: TokenPurpose[]) {
  await tx
    .update(accountToken)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(accountToken.userId, userId),
        inArray(accountToken.purpose, purposes),
        isNull(accountToken.consumedAt),
        isNull(accountToken.revokedAt),
      ),
    );
}

export async function takeAccountToken(tx: TokenWriter, token: string, purpose: TokenPurpose) {
  const [row] = await tx.select().from(accountToken).where(eq(accountToken.secretHash, secretHash(token))).for("update").limit(1);
  if (!row || row.purpose !== purpose || row.consumedAt || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return null;
  const updated = await tx
    .update(accountToken)
    .set({ consumedAt: new Date() })
    .where(and(eq(accountToken.id, row.id), isNull(accountToken.consumedAt), isNull(accountToken.revokedAt)));
  const header = updated[0] as ResultSetHeader;
  if (header.affectedRows !== 1) return null;
  return row;
}
