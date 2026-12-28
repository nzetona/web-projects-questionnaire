import { requireActiveSession } from "@/server/auth/access";
import { scheduleLiveEmailDrain } from "@/server/email/drain";
import { retryBriefEmailJob } from "@/server/email/outbox";

export async function POST(request: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const row = body && typeof body === "object" ? (body as { providerNotAccepted?: unknown; dispatchAbandoned?: unknown }) : null;
  const providerNotAccepted = row?.providerNotAccepted === true;
  const dispatchAbandoned = row?.dispatchAbandoned === true;
  const { id, jobId } = await params;
  const result = await retryBriefEmailJob(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    jobId,
    undefined,
    providerNotAccepted,
    dispatchAbandoned,
  );
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "disabled") return Response.json({ error: "disabled" }, { status: 409 });
  if (result.kind === "unavailable") return Response.json({ error: "unavailable" }, { status: 409 });
  if (result.kind === "dispatch_active") return Response.json({ error: "dispatch_active" }, { status: 409 });
  if (result.kind === "confirmation_required") return Response.json({ error: "confirmation_required" }, { status: 409 });
  if (result.job.status === "queued") scheduleLiveEmailDrain({ includeBriefPdf: true });
  return Response.json({ job: result.job });
}
