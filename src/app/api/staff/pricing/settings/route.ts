import { requireActiveSession } from "@/server/auth/access";
import { setDefaultHourlyRate } from "@/server/staff/catalog";

export async function PATCH(request: Request) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || !("hourlyRate" in body)) return Response.json({ error: "invalid" }, { status: 422 });
  const hourlyRate = (body as { hourlyRate?: unknown }).hourlyRate;
  if (hourlyRate !== null && typeof hourlyRate !== "string") return Response.json({ error: "invalid" }, { status: 422 });
  const result = await setDefaultHourlyRate(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    hourlyRate,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
