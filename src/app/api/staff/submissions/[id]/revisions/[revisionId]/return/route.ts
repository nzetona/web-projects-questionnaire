import { requireActiveSession } from "@/server/auth/access";
import { returnProposalRevision } from "@/server/proposals/revisions";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; revisionId: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = (await request.json().catch(() => null)) as { note?: unknown } | null;
  if (!body || (body.note !== undefined && typeof body.note !== "string")) {
    return Response.json({ error: "invalid" }, { status: 422 });
  }

  const { id, revisionId } = await params;
  const result = await returnProposalRevision(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    revisionId,
    body.note ?? "",
  );
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  return Response.json({ revision: result.revision });
}
