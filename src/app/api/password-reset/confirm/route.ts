import { completePasswordReset } from "@/server/auth/password-reset";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
  const result = await completePasswordReset(String(body?.token ?? ""), String(body?.password ?? ""));
  if (result.kind === "invalid") return Response.json({ error: "invalid" }, { status: 422 });
  return Response.json({ ok: true });
}
