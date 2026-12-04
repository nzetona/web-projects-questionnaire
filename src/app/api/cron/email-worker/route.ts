import { timingSafeEqual } from "node:crypto";
import { drainLiveEmailOutbox } from "@/server/email/drain";

export const maxDuration = 60;

function authorized(header: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  const provided = Buffer.from(header ?? "", "utf8");
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return Response.json({ error: "unconfigured" }, { status: 503 });
  }
  if (!authorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await drainLiveEmailOutbox({ includeBriefPdf: true });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
