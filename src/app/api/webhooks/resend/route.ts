import { Resend } from "resend";
import { recordEmailBounce } from "@/server/email/outbox";
import { readBoundedBody } from "@/server/http/bounded-body";

const MAX_WEBHOOK_BYTES = 65_536;

function extractJobId(tags: unknown): string | null {
  if (!tags) return null;
  if (Array.isArray(tags)) {
    const match = tags.find(
      (item): item is { name?: unknown; value?: unknown } =>
        Boolean(item) && typeof item === "object" && (item as { name?: unknown }).name === "job_id",
    );
    return typeof match?.value === "string" && match.value.length > 0 && match.value.length <= 64 ? match.value : null;
  }
  if (typeof tags === "object") {
    const value = (tags as Record<string, unknown>).job_id;
    return typeof value === "string" && value.length > 0 && value.length <= 64 ? value : null;
  }
  return null;
}

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    return Response.json({ error: "unconfigured" }, { status: 503 });
  }

  const bounded = await readBoundedBody(request, MAX_WEBHOOK_BYTES);
  if (bounded.kind === "too_large") return Response.json({ error: "too_large" }, { status: 413 });
  if (bounded.kind === "invalid") return Response.json({ error: "invalid" }, { status: 400 });

  const id = request.headers.get("svix-id") ?? "";
  const timestamp = request.headers.get("svix-timestamp") ?? "";
  const signature = request.headers.get("svix-signature") ?? "";
  if (!id || !timestamp || !signature) {
    return Response.json({ error: "invalid" }, { status: 400 });
  }

  const resend = new Resend(process.env.RESEND_API_KEY?.trim() || "re_webhook_verify");
  let event: ReturnType<Resend["webhooks"]["verify"]>;
  try {
    event = resend.webhooks.verify({
      payload: bounded.text,
      headers: { id, timestamp, signature },
      webhookSecret: secret,
    });
  } catch {
    return Response.json({ error: "invalid" }, { status: 400 });
  }

  if (event.type === "email.bounced") {
    const jobId = extractJobId(event.data?.tags);
    if (jobId) {
      await recordEmailBounce(jobId);
    }
  }

  return Response.json({ ok: true });
}
