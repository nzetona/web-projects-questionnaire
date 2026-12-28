import { completePasswordReset } from "@/server/auth/password-reset";
import { readBoundedBody } from "@/server/http/bounded-body";
import { allowIpRequest } from "@/server/questionnaire/public-limit";

const MAX_RESET_CONFIRM_BYTES = 4_096;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!(await allowIpRequest(request, "reset-confirm", 10, RATE_LIMIT_WINDOW_MS))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }
  const bounded = await readBoundedBody(request, MAX_RESET_CONFIRM_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });

  let body: { token?: unknown; password?: unknown } | null;
  try {
    body = JSON.parse(bounded.text || "null") as { token?: unknown; password?: unknown } | null;
  } catch {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  const result = await completePasswordReset(String(body?.token ?? ""), String(body?.password ?? ""));
  if (result.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
