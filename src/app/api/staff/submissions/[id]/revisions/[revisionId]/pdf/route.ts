import { requireActiveSession } from "@/server/auth/access";
import { PuppeteerPdfRenderer } from "@/server/pdf/puppeteer-renderer";
import { readRevisionPdf } from "@/server/proposals/revisions";
import { proposalStorage } from "@/server/proposals/storage";

export const maxDuration = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; revisionId: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { id, revisionId } = await params;
  const result = await readRevisionPdf(
    { id: session.user.id, role: session.user.role === "admin" ? "admin" : "staff" },
    id,
    revisionId,
    new PuppeteerPdfRenderer(),
    proposalStorage(),
  );
  if (result.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (result.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });
  if (result.kind === "failed") return Response.json({ error: "pdf_failed" }, { status: 500 });

  return new Response(Buffer.from(result.bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${result.filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
