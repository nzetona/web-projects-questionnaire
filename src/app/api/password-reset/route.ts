import { queuePasswordReset } from "@/server/auth/password-reset";
import { scheduleLiveEmailDrain } from "@/server/email/drain";
import { readBoundedBody } from "@/server/http/bounded-body";
import { allowIpRequest } from "@/server/questionnaire/public-limit";

const MAX_RESET_BYTES = 4_096;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!(await allowIpRequest(request, "password-reset", 5, RATE_LIMIT_WINDOW_MS))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }
  const bounded = await readBoundedBody(request, MAX_RESET_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });

  let body: { email?: unknown; locale?: unknown } | null;
  try {
    body = JSON.parse(bounded.text || "null") as { email?: unknown; locale?: unknown } | null;
  } catch {
    return Response.json({ error: "invalid" }, { status: 422 });
  }

  const result = await queuePasswordReset(String(body?.email ?? ""), String(body?.locale ?? ""));
  if (result.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });
  if (result.kind === "disabled") return Response.json({ error: "disabled" }, { status: 409 });
  if (result.kind === "unavailable") return Response.json({ error: "unavailable" }, { status: 409 });
  scheduleLiveEmailDrain();
  return Response.json({ ok: true });
}
