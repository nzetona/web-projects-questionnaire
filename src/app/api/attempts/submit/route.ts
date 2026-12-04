import type { Answers } from "@/features/questionnaire/types";
import { scheduleLiveEmailDrain } from "@/server/email/drain";
import { readBoundedBody } from "@/server/http/bounded-body";
import { allowPublicRequest } from "@/server/questionnaire/public-limit";
import { saveAttempt } from "@/server/questionnaire/save";

export const maxDuration = 60;

const MAX_SUBMIT_BYTES = 100_000;

function isAnswers(value: unknown): value is Answers {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  const secret = request.headers.get("Questionnaire-Attempt");
  if (!secret) return Response.json({ error: "invalid_submission" }, { status: 400 });
  if (!(await allowPublicRequest(request, "submit"))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }

  const bounded = await readBoundedBody(request, MAX_SUBMIT_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid_submission" }, { status: 400 });

  let body: unknown;
  try {
    body = JSON.parse(bounded.text || "null");
  } catch {
    return Response.json({ error: "invalid_submission" }, { status: 400 });
  }
  if (!isAnswers(body)) return Response.json({ error: "invalid_submission" }, { status: 400 });

  const result = await saveAttempt(secret, body.locale, body.answers);
  if (result.kind === "unknown") return Response.json({ error: "unknown_attempt" }, { status: 404 });
  if (result.kind === "locked_mismatch") return Response.json({ error: "service_mismatch" }, { status: 403 });
  if (result.kind === "invalid") {
    return Response.json({ errors: result.errors }, { status: 422 });
  }
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });

  if (result.emailQueued) scheduleLiveEmailDrain({ includeBriefPdf: true });

  return Response.json(
    { publicReference: result.publicReference, grant: result.grant },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
