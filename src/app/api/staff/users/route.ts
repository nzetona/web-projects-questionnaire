import { listAccountAudit, inviteUser, listUsers } from "@/server/auth/accounts";
import { requireActiveSession } from "@/server/auth/access";
import { scheduleLiveEmailDrain } from "@/server/email/drain";

function actor(session: { user: { id: string; role: "admin" | "staff" } }) {
  return { id: session.user.id, role: session.user.role };
}

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const [users, audit] = await Promise.all([listUsers(actor(session)), listAccountAudit(actor(session))]);
  if (users.kind !== "ok" || audit.kind !== "ok") return Response.json({ error: "forbidden" }, { status: 403 });
  return Response.json({ users: users.users, events: audit.events }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const row = body as Record<string, unknown>;
  if (typeof row.name !== "string" || typeof row.email !== "string" || (row.role !== "admin" && row.role !== "staff")) {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  const locale = row.locale === "ar" ? "ar" : "en";
  let result;
  try {
    result = await inviteUser(actor(session), { name: row.name, email: row.email, role: row.role }, undefined, locale);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "invite failed");
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  if (result.kind === "limited") return Response.json({ error: "limited" }, { status: 429 });
  if (result.kind !== "ok") return Response.json({ error: "invalid" }, { status: 422 });
  if (result.delivery === "queued") scheduleLiveEmailDrain();
  return Response.json({ id: result.id, delivery: result.delivery }, { headers: { "Cache-Control": "private, no-store" } });
}
