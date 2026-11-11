import { createHash } from "node:crypto";
import { allowAttempt } from "../auth/rate-limit.ts";

const WINDOW_MS = 10 * 60 * 1000;

export const PUBLIC_LIMITS = {
  attempt: 30,
  submit: 10,
  pdf: 8,
} as const;

export type PublicAction = keyof typeof PUBLIC_LIMITS;

function clientKey(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const raw = (forwarded || request.headers.get("x-real-ip") || "local").slice(0, 128);
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export async function allowPublicRequest(request: Request, action: PublicAction) {
  const client = clientKey(request);
  const allowed = await allowAttempt(`public:${action}:${client}`, PUBLIC_LIMITS[action], WINDOW_MS);
  if (!allowed) return false;
  if (action !== "pdf") return true;
  return allowAttempt("public:pdf:global", 40, 60 * 1000);
}
