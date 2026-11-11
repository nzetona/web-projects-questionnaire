import { requireActiveSession } from "@/server/auth/access";
import { removeEstimateLine, updateEstimateLine } from "@/server/staff/estimate";
import { readEstimateInput } from "../route";

function actor(session: { user: { id: string; role?: string | null } }) {
  return {
    id: session.user.id,
    role: session.user.role === "admin" ? ("admin" as const) : ("staff" as const),
  };
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string; lineId: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const input = readEstimateInput(await request.json().catch(() => null));
  if (!input) return Response.json({ error: "invalid", reason: "pricing_invalid" }, { status: 422 });

  const { id, lineId } = await params;
  const result = await updateEstimateLine(actor(session), id, lineId, input);
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind !== "ok") {
    return Response.json({ error: result.kind, reason: result.reason }, { status: 422 });
  }
  return Response.json({ line: result.line }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; lineId: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { id, lineId } = await params;
  const result = await removeEstimateLine(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    lineId,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
}
