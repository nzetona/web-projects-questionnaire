import { buildProposalDocument } from "@/features/proposals/document";
import { requireActiveSession } from "@/server/auth/access";
import { renderProposalPdf } from "@/server/pdf/puppeteer-renderer";
import { loadEstimate } from "@/server/staff/estimate";
import { loadAccessibleProject } from "@/server/staff/project";

export const maxDuration = 60;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await requireActiveSession();
  if (!session) return Response.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await params;
  const actor = {
    id: session.user.id,
    role: session.user.role === "admin" ? ("admin" as const) : ("staff" as const),
  };
  const access = await loadAccessibleProject(actor, id);
  if (access.kind === "not_found") return Response.json({ error: "not_found" }, { status: 404 });
  if (access.kind === "forbidden") return Response.json({ error: "forbidden" }, { status: 403 });

  const estimate = await loadEstimate(actor, id);
  if (estimate.kind !== "ok") return Response.json({ error: "not_found" }, { status: 404 });

  const document = buildProposalDocument({
    locale: access.locale,
    clientName: access.project.projectName || access.project.contactName,
    reference: access.project.publicReference,
    lines: estimate.lines,
  });

  try {
    const pdf = await renderProposalPdf(document);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="proposal-${access.project.publicReference}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return Response.json({ error: "pdf_failed" }, { status: 500 });
  }
}
