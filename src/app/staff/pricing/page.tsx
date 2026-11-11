import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loader } from "@/components/ui/loader";
import { catalogRuleUsage } from "@/features/estimates/catalog-display";
import { PricingCatalog } from "@/features/staff/pricing-catalog";
import { requireActiveSession } from "@/server/auth/access";
import { loadQuestionnaireDraft } from "@/server/questionnaire/draft";
import { listStoredQuestionnaireSources, loadPublishedSource } from "@/server/questionnaire/publish";
import { listCatalog } from "@/server/staff/catalog";

export default function PricingPage() {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading the pricing catalog" />}>
      <PricingLoader />
    </Suspense>
  );
}

async function PricingLoader() {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");
  if (session.user.role !== "admin") return <p className="text-sm text-muted-foreground">Only an admin can manage the pricing catalog.</p>;
  const actor = { id: session.user.id, role: session.user.role ?? "" };
  const [catalog, source, draft, versions] = await Promise.all([
    listCatalog(),
    loadPublishedSource(),
    loadQuestionnaireDraft(actor),
    listStoredQuestionnaireSources(),
  ]);
  const services = source?.definition.services.map((service) => ({ id: service.id, label: service.label })) ?? [];
  const rules = catalogRuleUsage({
    live: source?.definition ?? null,
    draft: draft.kind === "ok" ? draft.draft.definition : null,
    history: versions
      .filter((version) => version.id !== source?.versionId)
      .map((version) => ({ versionNumber: version.versionNumber, definition: version.definition })),
  });
  return <PricingCatalog hourlyRate={catalog.hourlyRate} items={catalog.items} services={services} rules={rules} />;
}
