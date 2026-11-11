import { completeInvitation } from "@/server/auth/accounts";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const row = body as Record<string, unknown>;
  if (typeof row.token !== "string" || typeof row.password !== "string" || typeof row.confirmation !== "string") {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  const result = await completeInvitation(row.token, row.password, row.confirmation);
  if (result.kind === "limited") return Response.json({ error: "limited" }, { status: 429 });
  if (result.kind !== "ok") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
