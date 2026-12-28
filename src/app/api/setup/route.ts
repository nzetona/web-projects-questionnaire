import { completeInvitation } from "@/server/auth/accounts";
import { readBoundedBody } from "@/server/http/bounded-body";
import { allowIpRequest } from "@/server/questionnaire/public-limit";

const MAX_SETUP_BYTES = 4_096;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  if (!(await allowIpRequest(request, "setup", 10, RATE_LIMIT_WINDOW_MS))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }
  const bounded = await readBoundedBody(request, MAX_SETUP_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });

  let body: unknown;
  try {
    body = JSON.parse(bounded.text || "null");
  } catch {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const row = body as Record<string, unknown>;
  if (typeof row.token !== "string" || typeof row.password !== "string" || typeof row.confirmation !== "string") {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  const result = await completeInvitation(row.token, row.password, row.confirmation);
  if (result.kind === "limited") return Response.json({ error: "limited" }, { status: 429 });
  if (result.kind !== "ok") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
