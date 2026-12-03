import { typeSelector } from "@/features/questionnaire/evaluate";
import type { Answers, Locale } from "@/features/questionnaire/types";
import { boundedPreviewAnswers, MAX_PREVIEW_BYTES } from "@/server/pdf/preview-input";
import { renderQuestionnairePdf } from "@/server/pdf/puppeteer-renderer";
import { buildQuestionnaireDocument } from "@/server/pdf/document";
import { readBoundedBody } from "@/server/http/bounded-body";
import { resumeAttempt } from "@/server/questionnaire/attempt";
import { allowPublicRequest } from "@/server/questionnaire/public-limit";

export const maxDuration = 60;

function isLocale(value: unknown): value is Locale {
  return value === "en" || value === "ar";
}

function isAnswers(value: unknown): value is Answers {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request) {
  const secret = request.headers.get("Questionnaire-Attempt");
  if (!secret) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!(await allowPublicRequest(request, "pdf"))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }

  const bounded = await readBoundedBody(request, MAX_PREVIEW_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid_preview" }, { status: 400 });

  let body: unknown;
  try {
    body = JSON.parse(bounded.text || "null");
  } catch {
    return Response.json({ error: "invalid_preview" }, { status: 400 });
  }
  if (!isAnswers(body) || !isLocale(body.locale) || !isAnswers(body.answers) || typeof body.versionId !== "string") {
    return Response.json({ error: "invalid_preview" }, { status: 400 });
  }

  const attempt = await resumeAttempt(secret);
  if (!attempt || attempt.versionId !== body.versionId) {
    return Response.json({ error: "unknown_attempt" }, { status: 404 });
  }
  if (attempt.lockedServiceId) {
    const selectorId = typeSelector(attempt.definition)?.id ?? "service";
    const supplied = Object.prototype.hasOwnProperty.call(body.answers, selectorId)
      ? body.answers[selectorId]
      : undefined;
    if (typeof supplied !== "string" || supplied !== attempt.lockedServiceId) {
      return Response.json({ error: "service_mismatch" }, { status: 403 });
    }
  }
  const answers = boundedPreviewAnswers(attempt.definition, body.answers);
  if (!answers) return Response.json({ error: "invalid_preview" }, { status: 400 });
  if (attempt.lockedServiceId) {
    const selectorId = typeSelector(attempt.definition)?.id ?? "service";
    const normalizedSupplied = Object.prototype.hasOwnProperty.call(answers, selectorId)
      ? answers[selectorId]
      : undefined;
    if (typeof normalizedSupplied !== "string" || normalizedSupplied !== attempt.lockedServiceId) {
      return Response.json({ error: "service_mismatch" }, { status: 403 });
    }
  }

  try {
    const document = buildQuestionnaireDocument(attempt.definition, answers, body.locale);
    const pdf = await renderQuestionnairePdf(document);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="questionnaire-preview.pdf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return Response.json({ error: "pdf_failed" }, { status: 503 });
  }
}
