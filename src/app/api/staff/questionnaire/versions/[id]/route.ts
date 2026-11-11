import { requireActiveSession } from "@/server/auth/access";
import { loadVersionSource } from "@/server/questionnaire/publish";
import { projectToRuntime } from "@/features/questionnaire/v2";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });
  const { id } = await params;
  const source = await loadVersionSource(id);
  if (!source) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({
    versionNumber: source.versionNumber,
    definition: projectToRuntime(source.definition, { includeInactive: true }),
  });
}
