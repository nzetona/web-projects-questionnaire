import { requireActiveSession } from "@/server/auth/access";
import { duplicateCatalogItem } from "@/server/staff/catalog";

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const result = await duplicateCatalogItem(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "conflict") return Response.json({ error: "conflict", reason: result.reason }, { status: 409 });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
