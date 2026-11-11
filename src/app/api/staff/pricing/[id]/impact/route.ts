import { requireActiveSession } from "@/server/auth/access";
import { getCatalogArchiveImpact } from "@/server/staff/catalog";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });

  const { id } = await params;
  const result = await getCatalogArchiveImpact(
    { id: session.user.id, role: "admin" },
    id,
  );

  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });

  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
