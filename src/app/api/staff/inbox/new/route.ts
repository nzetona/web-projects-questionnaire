import { requireActiveSession } from "@/server/auth/access";
import { countNewDiscoveries } from "@/server/staff/inbox";

export async function GET() {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const count = await countNewDiscoveries({
    id: session.user.id,
    role: session.user.role === "admin" ? "admin" : "staff",
  });
  return Response.json(
    { count },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
