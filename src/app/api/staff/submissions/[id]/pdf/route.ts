import { buildQuestionnaireDocument } from "@/server/pdf/document";
import { renderQuestionnairePdf } from "@/server/pdf/puppeteer-renderer";
import { loadQuestionnaireVersion } from "@/server/questionnaire/publish";
import { requireActiveSession } from "@/server/auth/access";
import { loadAccessibleProject } from "@/server/staff/project";

export const maxDuration = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const access = await loadAccessibleProject(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
  );
  if (access.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (access.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });

  const definition = await loadQuestionnaireVersion(access.versionId);
  if (!definition) return Response.json({ error: "not_found" }, { status: 404 });

  try {
    const document = buildQuestionnaireDocument(definition, access.answers, access.locale);
    const pdf = await renderQuestionnairePdf(document);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="questionnaire-${access.project.publicReference}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return Response.json({ error: "pdf_failed" }, { status: 500 });
  }
}
