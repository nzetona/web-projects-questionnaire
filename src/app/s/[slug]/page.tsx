import type { Metadata } from "next";
import { Suspense } from "react";
import { permanentRedirect } from "next/navigation";
import { connection } from "next/server";
import { QuestionnaireSkeleton } from "@/features/questionnaire/shell";
import {
  InactiveServiceVisit,
  QuestionnaireVisit,
  UnavailableServiceView,
} from "@/features/questionnaire/visit";
import { resolvePublicServiceSlug } from "@/server/questionnaire/service-slugs";
import "@/features/questionnaire/public-fonts";
import "@/features/questionnaire/public-styles.css";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function DirectServicePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  return (
    <Suspense fallback={<QuestionnaireSkeleton />}>
      <DirectServiceLoader params={params} />
    </Suspense>
  );
}

async function DirectServiceLoader({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await connection();
  const { slug } = await params;
  const resolved = await resolvePublicServiceSlug(slug.trim());

  if (resolved.kind === "redirect") {
    permanentRedirect(`/s/${encodeURIComponent(resolved.targetSlug)}`);
  }

  if (resolved.kind === "active") {
    return (
      <QuestionnaireVisit
        lockedServiceId={resolved.service.id}
        serviceSlug={resolved.canonicalSlug}
      />
    );
  }

  if (resolved.kind === "inactive") {
    return <InactiveServiceVisit serviceId={resolved.serviceId} />;
  }

  return <UnavailableServiceView />;
}

