import { requireActiveSession } from "@/server/auth/access";
import { submitProposalRevision } from "@/server/proposals/revisions";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const result = await submitProposalRevision(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
  );
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "pending") return Response.json({ error: "pending" }, { status: 409 });
  if (result.kind === "empty") return Response.json({ error: "empty" }, { status: 422 });
  return Response.json({ revision: result.revision });
}
