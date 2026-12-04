import {
  archiveUser,
  changeRole,
  deactivateUser,
  reactivateUser,
  requestEmailChange,
  resendInvitation,
  restoreUser,
  revokeInvitation,
  revokeUserSessions,
  updateUserName,
} from "@/server/auth/accounts";
import { requireActiveSession } from "@/server/auth/access";
import { adminSendPasswordReset } from "@/server/auth/password-reset";
import { scheduleLiveEmailDrain } from "@/server/email/drain";

function actor(session: { user: { id: string; role: "admin" | "staff" } }) {
  return { id: session.user.id, role: session.user.role };
}

function statusFor(kind: string) {
  if (kind === "forbidden") return 403;
  if (kind === "not_found") return 404;
  if (kind === "conflict" || kind === "last_admin" || kind === "confirmation_required" || kind === "dispatch_active") return 409;
  if (kind === "reauth") return 401;
  if (kind === "limited") return 429;
  return 422;
}

function assignment(value: unknown) {
  return value === "keep" || value === "reassign" || value === "unassign" ? value : "keep";
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "invalid" }, { status: 422 });
  const row = body as Record<string, unknown>;
  const locale = row.locale === "ar" ? "ar" : "en";
  const current = actor(session);
  const password = typeof row.password === "string" ? row.password : "";
  let result: { kind: string; delivery?: string; ended?: boolean; status?: string };
  if (row.action === "name" && typeof row.name === "string") result = await updateUserName(current, id, row.name);
  else if (row.action === "email" && typeof row.email === "string") result = await requestEmailChange(current, id, row.email, password, undefined, locale);
  else if (row.action === "role" && (row.role === "admin" || row.role === "staff")) {
    result = await changeRole(current, id, row.role, password, assignment(row.assignmentAction), typeof row.reassignTo === "string" ? row.reassignTo : null);
  } else if (row.action === "deactivate") {
    result = await deactivateUser(current, id, password, assignment(row.assignmentAction), typeof row.reassignTo === "string" ? row.reassignTo : null);
  } else if (row.action === "archive") {
    const action = row.assignmentAction === "reassign" ? "reassign" : "unassign";
    const fingerprint = typeof row.expectedFingerprint === "string" ? row.expectedFingerprint : "";
    result = await archiveUser(current, id, password, action, typeof row.reassignTo === "string" ? row.reassignTo : null, fingerprint);
  } else if (row.action === "restore") {
    const fingerprint = typeof row.expectedFingerprint === "string" ? row.expectedFingerprint : "";
    result = await restoreUser(current, id, fingerprint);
  } else if (row.action === "reactivate") result = await reactivateUser(current, id);
  else if (row.action === "resend") {
    result = await resendInvitation(current, id, undefined, locale, row.providerNotAccepted === true, row.dispatchAbandoned === true);
  } else if (row.action === "revoke-invite") result = await revokeInvitation(current, id);
  else if (row.action === "reset") {
    result = await adminSendPasswordReset(current, id, locale, undefined, row.providerNotAccepted === true, row.dispatchAbandoned === true);
  }
  else if (row.action === "sessions") result = await revokeUserSessions(current, id, password);
  else return Response.json({ error: "invalid" }, { status: 422 });
  if (result.kind !== "ok") return Response.json({ error: result.kind }, { status: statusFor(result.kind) });
  if (result.delivery === "queued") scheduleLiveEmailDrain();
  return Response.json(
    { ok: true, delivery: result.delivery ?? null, ended: result.ended ?? false, status: result.status ?? null },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
