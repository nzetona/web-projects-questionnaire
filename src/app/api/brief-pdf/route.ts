import { renderGrantedQuestionnaire } from "@/server/pdf/granted-brief";
import { allowPublicRequest } from "@/server/questionnaire/public-limit";

export const maxDuration = 60;

export async function POST(request: Request) {
  const grant = request.headers.get("Questionnaire-Grant");
  if (!grant) return Response.json({ error: "missing_grant" }, { status: 400 });
  if (!(await allowPublicRequest(request, "pdf"))) {
    return Response.json({ error: "limited" }, { status: 429 });
  }

  const result = await renderGrantedQuestionnaire(grant);
  if (result.kind === "unknown") return Response.json({ error: "unknown_grant" }, { status: 404 });
  if (result.kind === "failed") return Response.json({ error: "pdf_failed" }, { status: 503 });
  return new Response(Buffer.from(result.pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="questionnaire-${result.reference}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
