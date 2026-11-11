import { requireActiveSession } from "@/server/auth/access";
import type { EstimateReviewStamp } from "@/features/estimates/review-stamp";
import { applyEstimateDiff, generateProjectEstimate, loadEstimateAssessment } from "@/server/estimates/generate";
import { loadAccessibleProject } from "@/server/staff/project";

function isStamp(value: unknown): value is EstimateReviewStamp {
  if (!value || typeof value !== "object") return false;
  const stamp = value as { estimateRevision?: unknown; hourlyRate?: unknown; catalogRevisions?: unknown };
  if (typeof stamp.estimateRevision !== "number" || !Number.isInteger(stamp.estimateRevision)) return false;
  if (stamp.hourlyRate !== null && typeof stamp.hourlyRate !== "string") return false;
  if (!Array.isArray(stamp.catalogRevisions)) return false;
  return stamp.catalogRevisions.every(
    (item) =>
      item &&
      typeof item === "object" &&
      typeof (item as { itemId?: unknown }).itemId === "string" &&
      typeof (item as { revision?: unknown }).revision === "number",
  );
}

function actor(session: { user: { id: string; role?: string | null } }) {
  return { id: session.user.id, role: session.user.role === "admin" ? ("admin" as const) : ("staff" as const) };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await params;
  const result = await loadEstimateAssessment(actor(session), id);
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body: unknown = await request.json().catch(() => null);
  const action = body && typeof body === "object" && "action" in body ? (body as { action?: unknown }).action : null;
  const { id } = await params;
  const current = actor(session);
  if (action === "retry") {
    const access = await loadAccessibleProject(current, id);
    if (access.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
    if (access.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
    const result = await generateProjectEstimate(id, current.id);
    if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
    if (result.kind === "failed") return Response.json({ error: "failed" }, { status: 422 });
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (action === "apply") {
    const keys = body && typeof body === "object" && Array.isArray((body as { keys?: unknown }).keys)
      ? (body as { keys: unknown[] }).keys.filter((item) => typeof item === "string")
      : null;
    const stamp = body && typeof body === "object" ? (body as { stamp?: unknown }).stamp : null;
    if (!keys || !isStamp(stamp)) return Response.json({ error: "invalid" }, { status: 422 });
    const result = await applyEstimateDiff(current, id, keys, stamp);
    if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
    if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
    if (result.kind === "stale") return Response.json({ error: "stale", message: result.message }, { status: 409 });
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  }
  return Response.json({ error: "invalid" }, { status: 422 });
}
