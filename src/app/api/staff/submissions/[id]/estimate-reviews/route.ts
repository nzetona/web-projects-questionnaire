import { requireActiveSession } from "@/server/auth/access";
import { completeEstimateReview } from "@/server/estimates/generate";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const questionId = body && typeof body === "object" && typeof (body as { questionId?: unknown }).questionId === "string"
    ? (body as { questionId: string }).questionId
    : "";
  const { id } = await params;
  const result = await completeEstimateReview(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    questionId,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: 422 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}
