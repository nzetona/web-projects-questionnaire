import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { QuestionnaireVisit } from "@/features/questionnaire/visit";
import { QuestionnaireSkeleton, PublicStatusFrame } from "@/features/questionnaire/shell";
import { loadPublishedQuestionnaire } from "@/server/questionnaire/publish";
import "@/features/questionnaire/public-fonts";
import "@/features/questionnaire/public-styles.css";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
};

export default function Home() {
  return (
    <Suspense fallback={<QuestionnaireSkeleton />}>
      <PublishedQuestionnaire />
    </Suspense>
  );
}

async function PublishedQuestionnaire() {
  await connection();
  const published = await loadPublishedQuestionnaire();
  if (!published) {
    return (
      <PublicStatusFrame>
        <div className="grid max-w-xl gap-3">
          <h1 className="text-2xl font-semibold text-[var(--pq-text)]">Questionnaire</h1>
          <p className="text-[var(--pq-secondary)]">This questionnaire is not published yet.</p>
        </div>
      </PublicStatusFrame>
    );
  }

  return <QuestionnaireVisit />;
}
