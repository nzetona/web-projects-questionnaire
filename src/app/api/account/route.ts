import { changeOwnPassword, revokeOwnSessions, updateOwnName } from "@/server/auth/accounts";
import { requireActiveSession } from "@/server/auth/access";

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(
    { id: session.user.id, name: session.user.name, email: session.user.email, role: session.user.role },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(request: Request) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const row = body as Record<string, unknown>;
  const actor = { id: session.user.id, role: session.user.role };
  if (row.action === "name" && typeof row.name === "string") {
    const result = await updateOwnName(actor, row.name);
    if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
    return Response.json({ ok: true });
  }
  if (row.action === "password" && typeof row.currentPassword === "string" && typeof row.password === "string" && typeof row.confirmation === "string") {
    const result = await changeOwnPassword(actor, row.currentPassword, row.password, row.confirmation);
    if (result.kind === "reauth") return Response.json({ error: "reauth" }, { status: 401 });
    if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
    return Response.json({ ok: true });
  }
  if (row.action === "sessions") {
    await revokeOwnSessions(actor);
    return Response.json({ ok: true });
  }
  return Response.json({ error: "invalid" }, { status: 422 });
}
