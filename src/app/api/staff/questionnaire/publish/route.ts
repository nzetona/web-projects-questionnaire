import { requireActiveSession } from "@/server/auth/access";
import { publishQuestionnaireDraft } from "@/server/questionnaire/draft";

export async function POST(request: Request) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { changeSummary?: unknown; revision?: unknown } | null;
  const changeSummary = typeof body?.changeSummary === "string" ? body.changeSummary.slice(0, 500) : undefined;
  const revision = typeof body?.revision === "number" ? body.revision : undefined;
  const result = await publishQuestionnaireDraft(
    {
      id: session.user.id,
      role: session.user.role === "admin" ? "admin" : "staff",
    },
    changeSummary,
    revision,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  if (result.kind === "invalid") return Response.json({ error: "invalid", issues: result.issues }, { status: 422 });
  return Response.json({
    versionId: result.versionId,
    slugRecords: result.slugRecords,
    publishedLinks: result.publishedLinks,
  });
}
