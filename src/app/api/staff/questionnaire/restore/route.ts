import { requireActiveSession } from "@/server/auth/access";
import { restoreQuestionnaireDraft } from "@/server/questionnaire/draft";

function parseSlugOverrides(value: unknown): Record<string, string> | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof key !== "string" || typeof item !== "string" || key.length > 64 || item.length > 150) {
      return null;
    }
    out[key] = item;
  }
  return out;
}

export async function POST(request: Request) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as {
    versionId?: unknown;
    revision?: unknown;
    confirm?: unknown;
    slugOverrides?: unknown;
  } | null;
  if (typeof body?.versionId !== "string") return Response.json({ error: "not_found" }, { status: 404 });
  const slugOverrides = parseSlugOverrides(body.slugOverrides);
  if (slugOverrides === null) {
    return Response.json({ error: "invalid", issues: ["Invalid slug override mapping."] }, { status: 422 });
  }
  const revision = typeof body.revision === "number" ? body.revision : null;
  const result = await restoreQuestionnaireDraft(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    body.versionId,
    revision,
    body.confirm === true,
    slugOverrides ? { slugOverrides } : undefined,
  );
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "confirm") return Response.json({ error: "confirm" }, { status: 409 });
  if (result.kind === "slug_conflict") {
    return Response.json({ error: "slug_conflict", conflicts: result.conflicts }, { status: 409 });
  }
  if (result.kind === "conflict") return Response.json({ error: "conflict" }, { status: 409 });
  return Response.json({
    draft: result.draft,
    slugRecords: result.slugRecords,
    publishedLinks: result.publishedLinks,
  });
}
