import { requireActiveSession } from "@/server/auth/access";
import { archiveCatalogItem } from "@/server/staff/catalog";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (session.user.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });

  const rawBody = await request.json().catch(() => null);
  const expectedRevision =
    rawBody && typeof rawBody === "object" && typeof (rawBody as Record<string, unknown>).expectedRevision === "number"
      ? ((rawBody as Record<string, unknown>).expectedRevision as number)
      : undefined;

  const { id } = await params;
  const result = await archiveCatalogItem(
    { id: session.user.id, role: "admin" },
    id,
    expectedRevision,
  );

  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "conflict") {
    return Response.json(
      {
        error: "conflict",
        reason: result.reason,
        liveRules: "liveRules" in result ? result.liveRules : undefined,
        draftRules: "draftRules" in result ? result.draftRules : undefined,
      },
      { status: 409 },
    );
  }

  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
