import { readBoundedBody } from "@/server/http/bounded-body";
import { issueCurrentAttempt } from "@/server/questionnaire/attempt";
import { allowPublicRequest } from "@/server/questionnaire/public-limit";

const MAX_ATTEMPT_BODY_BYTES = 4096;

export async function POST(request: Request) {
  if (!(await allowPublicRequest(request, "attempt"))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }

  const bounded = await readBoundedBody(request, MAX_ATTEMPT_BODY_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid_request" }, { status: 400 });

  let serviceSlug: string | undefined;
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
    if ("lockedServiceId" in record && record.lockedServiceId !== undefined) {
      return Response.json({ error: "locked_service_not_allowed" }, { status: 400 });
    }
    if ("serviceSlug" in record && record.serviceSlug !== undefined) {
      if (typeof record.serviceSlug !== "string" || record.serviceSlug.trim().length === 0) {
        return Response.json({ error: "invalid_request" }, { status: 400 });
      }
      serviceSlug = record.serviceSlug.trim();
    }
  }

  const issued = await issueCurrentAttempt(serviceSlug !== undefined ? { serviceSlug } : undefined);
  if (!issued) {
    return Response.json(
      { error: serviceSlug !== undefined ? "service_unavailable" : "not_published" },
      { status: 404 },
    );
  }

  return Response.json(issued, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
