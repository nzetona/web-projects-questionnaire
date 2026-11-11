import { requireActiveSession } from "@/server/auth/access";
import { addProjectNote } from "@/server/staff/project";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  const text = body && typeof body === "object" && "body" in body ? body.body : "";
  if (typeof text !== "string") return Response.json({ error: "invalid" }, { status: 422 });

  const { id } = await params;
  const result = await addProjectNote(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    text,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ note: result.note }, { headers: { "Cache-Control": "private, no-store" } });
}
