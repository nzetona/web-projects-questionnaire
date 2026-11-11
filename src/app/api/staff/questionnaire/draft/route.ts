import { requireActiveSession } from "@/server/auth/access";
import {
  cloneQuestionnaireDraft,
  discardQuestionnaireDraft,
  loadQuestionnaireDraft,
  saveQuestionnaireDraft,
} from "@/server/questionnaire/draft";

async function actor() {
  const session = await requireActiveSession();
  if (!session) return null;
  return { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" };
}

function failure(kind: string, issues?: string[]) {
  if (kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  if (kind === "invalid") return Response.json({ error: "invalid", issues: issues ?? [] }, { status: 422 });
  return Response.json({ error: "invalid" }, { status: 422 });
}

export async function GET() {
  const current = await actor();
  if (!current) return Response.json({ error: "unauthorized" }, { status: 401 });
  const result = await loadQuestionnaireDraft(current);
  if (result.kind !== "ok") return failure(result.kind);
  return Response.json({
    draft: result.draft,
    slugRecords: result.slugRecords,
    publishedLinks: result.publishedLinks,
  });
}

export async function POST() {
  const current = await actor();
  if (!current) return Response.json({ error: "unauthorized" }, { status: 401 });
  const result = await cloneQuestionnaireDraft(current);
  if (result.kind !== "ok") return failure(result.kind);
  return Response.json({
    draft: result.draft,
    created: result.created,
    slugRecords: result.slugRecords,
    publishedLinks: result.publishedLinks,
  });
}

export async function PUT(request: Request) {
  const current = await actor();
  if (!current) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { definition?: unknown; revision?: unknown } | null;
  const revision = body?.revision;
  if (typeof revision !== "number") return Response.json({ error: "conflict" }, { status: 409 });
  const result = await saveQuestionnaireDraft(current, body?.definition, revision);
  if (result.kind !== "ok") return failure(result.kind, result.kind === "invalid" ? result.issues : undefined);
  return Response.json({
    revision: result.revision,
    definition: result.definition,
    slugRecords: result.slugRecords,
    publishedLinks: result.publishedLinks,
  });
}

export async function DELETE(request: Request) {
  const current = await actor();
  if (!current) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (current.role !== "admin") return failure("forbidden");
  const body = (await request.json().catch(() => null)) as { revision?: unknown } | null;
  const revision = typeof body?.revision === "number" ? body.revision : undefined;
  const result = await discardQuestionnaireDraft(current, revision);
  if (result.kind !== "ok") return failure(result.kind);
  return Response.json({ ok: true });
}
