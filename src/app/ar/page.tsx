import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { QuestionnaireVisit } from "@/features/questionnaire/visit";
import { QuestionnaireSkeleton, PublicStatusFrame } from "@/features/questionnaire/shell";
import { loadPublishedQuestionnaire } from "@/server/questionnaire/publish";
import "@/features/questionnaire/public-fonts";
import "@/features/questionnaire/public-styles.css";

export const metadata: Metadata = {
  title: "استبيان المشروع",
  description: "استبيان مشاريع وكالة إفكتيف",
  robots: {
    index: false,
    follow: false,
  },
};

export default function ArabicHome() {
  return (
    <Suspense fallback={<QuestionnaireSkeleton locale="ar" />}>
      <PublishedArabicQuestionnaire />
    </Suspense>
  );
}

async function PublishedArabicQuestionnaire() {
  await connection();
  const published = await loadPublishedQuestionnaire();
  if (!published) {
    return (
      <PublicStatusFrame locale="ar">
        <div className="grid max-w-xl gap-3">
          <h1 className="text-2xl font-semibold text-[var(--pq-text)]">الاستبيان</h1>
          <p className="text-[var(--pq-secondary)]">لم يتم نشر هذا الاستبيان بعد.</p>
        </div>
      </PublicStatusFrame>
    );
  }

  return <QuestionnaireVisit initialLocale="ar" />;
}
