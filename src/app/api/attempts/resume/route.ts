import { readBoundedBody } from "@/server/http/bounded-body";
import { resumeAttempt } from "@/server/questionnaire/attempt";
import { allowPublicRequest } from "@/server/questionnaire/public-limit";

const MAX_RESUME_BODY_BYTES = 4096;

export async function POST(request: Request) {
  if (!(await allowPublicRequest(request, "resume"))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }
  const secret = request.headers.get("Questionnaire-Attempt");
  if (!secret) return Response.json({ error: "missing_attempt" }, { status: 400 });

  const bounded = await readBoundedBody(request, MAX_RESUME_BODY_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid_request" }, { status: 400 });

  let expectedServiceId: string | null | undefined;
  if (bounded.text.trim().length > 0) {
    let body: unknown;
    try {
      body = JSON.parse(bounded.text);
    } catch {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return Response.json({ error: "invalid_request" }, { status: 400 });
    }
    const record = body as Record<string, unknown>;
    if ("expectedServiceId" in record && record.expectedServiceId !== undefined) {
      if (record.expectedServiceId !== null && typeof record.expectedServiceId !== "string") {
        return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      expectedServiceId = record.expectedServiceId;
    }
  }

  const resumed = await resumeAttempt(secret);
  if (!resumed) return Response.json({ error: "unknown_attempt" }, { status: 404 });
  if (expectedServiceId !== undefined && resumed.lockedServiceId !== expectedServiceId) {
    return Response.json({ error: "service_scope_mismatch" }, { status: 409 });
  }

  return Response.json(resumed, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
