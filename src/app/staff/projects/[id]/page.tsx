import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { eq } from "drizzle-orm";
import { Loader } from "@/components/ui/loader";
import { emptyPartyTotals } from "@/features/estimates/money";
import { ProjectDenied, ProjectScreen } from "@/features/staff/project-screen";
import { requireActiveSession } from "@/server/auth/access";
import { db } from "@/server/db";
import { user } from "@/server/db/schema";
import { loadBriefEmailJobs, loadEmailJobs } from "@/server/email/outbox";
import { loadProposalRevisions } from "@/server/proposals/revisions";
import { loadEstimate } from "@/server/staff/estimate";
import { loadEstimateAssessment } from "@/server/estimates/generate";
import { loadProjectActivity } from "@/server/staff/activity";
import { listCatalog } from "@/server/staff/catalog";
import { loadAccessibleProject, type ProjectActor } from "@/server/staff/project";

export default function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading the project" />}>
      <ProjectLoader params={params} />
    </Suspense>
  );
}

async function ProjectLoader({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");

  const { id } = await params;
  const actor: ProjectActor = {
    id: session.user.id,
    role: session.user.role === "admin" ? "admin" : "staff",
  };
  const access = await loadAccessibleProject(actor, id);
  if (access.kind === "not_found") notFound();
  if (access.kind === "forbidden") return <ProjectDenied />;

  const estimate = await loadEstimate(actor, id);
  const revisions = await loadProposalRevisions(actor, id);
  const jobs = await loadEmailJobs(actor, id);
  const briefJobs = await loadBriefEmailJobs(actor, id);
  const activity = await loadProjectActivity(id);
  const catalog = await listCatalog();
  const assessment = await loadEstimateAssessment(actor, id);
  const owners =
    actor.role === "admin"
      ? await db
          .select({ id: user.id, name: user.name })
          .from(user)
          .where(eq(user.status, "active"))
          .orderBy(user.name)
      : [];

  return (
    <ProjectScreen
      project={access.project}
      versionNumber={access.versionNumber}
      serviceName={access.serviceName}
      brief={access.brief}
      owners={owners}
      viewerIsAdmin={actor.role === "admin"}
      lines={estimate.kind === "ok" ? estimate.lines : []}
      totals={estimate.kind === "ok" ? estimate.totals : emptyPartyTotals()}
      differsFromApproved={estimate.kind === "ok" ? estimate.differsFromApproved : false}
      revisions={revisions.kind === "ok" ? revisions.revisions : []}
      jobs={jobs.kind === "ok" ? jobs.jobs : []}
      briefJobs={briefJobs.kind === "ok" ? briefJobs.jobs : []}
      activity={activity}
      catalog={catalog.items}
      assessment={
        assessment.kind === "ok"
          ? { generation: assessment.generation, findings: assessment.findings, diff: assessment.diff, stamp: assessment.stamp }
          : { generation: null, findings: [], diff: [], stamp: null }
      }
    />
  );
}
