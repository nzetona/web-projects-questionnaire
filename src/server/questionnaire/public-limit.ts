import { createHash } from "node:crypto";
import { allowAttempt } from "../auth/rate-limit.ts";

const WINDOW_MS = 10 * 60 * 1000;

export const PUBLIC_LIMITS = {
  attempt: 30,
  resume: 30,
  submit: 10,
  pdf: 8,
} as const;

export type PublicAction = keyof typeof PUBLIC_LIMITS;

function rightmostHeaderIp(value: string | null): string {
  if (!value) return "";
  const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
  return parts.at(-1) ?? "";
}

function resolveClientIp(request: Request): string {
  const vercelIp = rightmostHeaderIp(request.headers.get("x-vercel-forwarded-for"));
  if (vercelIp) return vercelIp;
  const cfIp = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  if (cfIp) return cfIp;
  const realIp = request.headers.get("x-real-ip")?.trim() ?? "";
  if (realIp) return realIp;
  const forwardedIp = rightmostHeaderIp(request.headers.get("x-forwarded-for"));
  if (forwardedIp) return forwardedIp;
  return "local";
}

export function clientKey(request: Request) {
  const raw = resolveClientIp(request).slice(0, 128);
  return createHash("sha256").update(raw).digest("hex").slice(0, 32);
}

export async function allowIpRequest(request: Request, action: string, limit: number, windowMs: number) {
  const client = clientKey(request);
  return allowAttempt(`ip:${action}:${client}`, limit, windowMs);
}

export async function allowPublicRequest(request: Request, action: PublicAction) {
  const client = clientKey(request);
  const allowed = await allowAttempt(`public:${action}:${client}`, PUBLIC_LIMITS[action], WINDOW_MS);
  if (!allowed) return false;
  if (action !== "pdf") return true;
  return allowAttempt("public:pdf:global", 40, 60 * 1000);
}
