import { confirmEmailChange } from "@/server/auth/accounts";
import { readBoundedBody } from "@/server/http/bounded-body";
import { allowIpRequest } from "@/server/questionnaire/public-limit";

const MAX_EMAIL_CONFIRM_BYTES = 4_096;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!(await allowIpRequest(request, "email-confirm", 10, RATE_LIMIT_WINDOW_MS))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }
  const bounded = await readBoundedBody(request, MAX_EMAIL_CONFIRM_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });

  let body: unknown;
  try {
    body = JSON.parse(bounded.text || "null");
  } catch {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const token = (body as { token?: unknown }).token;
  if (typeof token !== "string") return Response.json({ error: "invalid" }, { status: 422 });
  const result = await confirmEmailChange(token);
  if (result.kind === "limited") return Response.json({ error: "limited" }, { status: 429 });
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  if (result.kind !== "ok") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
