import { requireActiveSession } from "@/server/auth/access";
import { listQuestionnaireVersions } from "@/server/questionnaire/publish";

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json({ versions: await listQuestionnaireVersions() });
}
