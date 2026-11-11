import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loader } from "@/components/ui/loader";
import { QuestionnaireEditor } from "@/features/staff/questionnaire-editor";
import { requireActiveSession } from "@/server/auth/access";
import { loadQuestionnaireDraft } from "@/server/questionnaire/draft";
import {
  listServiceSlugRecords,
  loadPublishedServiceLinks,
} from "@/server/questionnaire/service-slugs";

export default function QuestionnairePage() {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading the questionnaire editor" />}>
      <QuestionnaireLoader />
    </Suspense>
  );
}

async function QuestionnaireLoader() {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");
  const viewerIsAdmin = session.user.role === "admin";
  if (!viewerIsAdmin) {
    return (
      <QuestionnaireEditor
        viewerIsAdmin={false}
        initialDraft={null}
        initialSlugRecords={[]}
        initialPublishedLinks={null}
      />
    );
  }

  const loaded = await loadQuestionnaireDraft({ id: session.user.id, role: "admin" });
  const [slugRecords, publishedLinks] =
    loaded.kind === "ok"
      ? [loaded.slugRecords, loaded.publishedLinks]
      : await Promise.all([listServiceSlugRecords(), loadPublishedServiceLinks()]);

  return (
    <QuestionnaireEditor
      viewerIsAdmin
      initialDraft={loaded.kind === "ok" ? loaded.draft : null}
      initialSlugRecords={slugRecords}
      initialPublishedLinks={publishedLinks}
    />
  );
}
