import { confirmEmailChange } from "@/server/auth/accounts";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const token = (body as { token?: unknown }).token;
  if (typeof token !== "string") return Response.json({ error: "invalid" }, { status: 422 });
  const result = await confirmEmailChange(token);
  if (result.kind === "limited") return Response.json({ error: "limited" }, { status: 429 });
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  if (result.kind !== "ok") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
