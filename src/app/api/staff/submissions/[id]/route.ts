import { requireActiveSession } from "@/server/auth/access";
import { loadBriefEmailJobs } from "@/server/email/outbox";
import { loadAccessibleProject, loadProjectNotes, updateProject, type ProjectActor } from "@/server/staff/project";

async function actor(): Promise<ProjectActor | null> {
  const session = await requireActiveSession();
  if (!session) return null;
  return {
    id: session.user.id,
    role: session.user.role === "admin" ? "admin" : "staff",
  };
}

function status(kind: "forbidden" | "not_found" | "invalid") {
  if (kind === "forbidden") return 403;
  if (kind === "not_found") return 404;
  return 422;
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await actor();
  if (!viewer) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (viewer.role !== "admin") return Response.json({ error: "forbidden" }, { status: 403 });

  const { id } = await params;
  const access = await loadAccessibleProject(viewer, id);
  if (access.kind !== "ok") return Response.json({ error: access.kind }, { status: status(access.kind) });
  const [notes, briefJobs] = await Promise.all([loadProjectNotes(id), loadBriefEmailJobs(viewer, id)]);
  return Response.json(
    { notes, briefJobs: briefJobs.kind === "ok" ? briefJobs.jobs : [] },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await actor();
  if (!viewer) return Response.json({ error: "unauthorized" }, { status: 401 });

  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return Response.json({ error: "invalid" }, { status: 422 });
  }
  const record = body as { stage?: unknown; ownerId?: unknown };
  const { id } = await params;
  const result = await updateProject(viewer, id, {
    stage: typeof record.stage === "string" ? record.stage : undefined,
    ownerId:
      record.ownerId === null || typeof record.ownerId === "string" ? record.ownerId : undefined,
  });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: status(result.kind) });
  return Response.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
}
