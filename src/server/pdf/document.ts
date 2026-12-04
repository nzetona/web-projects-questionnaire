import { applicableQuestions, noticeVisible } from "../../features/questionnaire/evaluate.ts";
import { formatAnswer } from "../../features/questionnaire/format.ts";
import type { Answers, Definition, Locale } from "../../features/questionnaire/types.ts";

export type QuestionnairePdfRow = {
  label: string;
  value: string;
  notice: string | null;
};

export type QuestionnairePdfDocument = {
  locale: Locale;
  direction: "ltr" | "rtl";
  title: string;
  header: string;
  footer: string;
  rows: QuestionnairePdfRow[];
};

const chrome = {
  en: {
    title: "Project questionnaire",
    header: "Effective — project brief",
    footer: "Placeholder footer. The final design will replace this template.",
    unanswered: "Not answered",
  },
  ar: {
    title: "استبيان المشروع",
    header: "إفكتف — ملخص المشروع",
    footer: "تذييل مؤقت. التصميم النهائي سيستبدل هذا القالب.",
    unanswered: "لم تتم الإجابة",
  },
} as const;

export function buildQuestionnaireDocument(
  definition: Definition,
  answers: Answers,
  locale: Locale,
): QuestionnairePdfDocument {
  const labels = chrome[locale];
  const rows = applicableQuestions(definition, answers).map((question) => {
    const formatted = formatAnswer(question, answers[question.id], locale, labels.unanswered);
    return {
      label: question.label[locale],
      value: formatted || labels.unanswered,
      notice: noticeVisible(question, answers) ? (question.notice?.text[locale] ?? null) : null,
    };
  });

  return {
    locale,
    direction: locale === "ar" ? "rtl" : "ltr",
    title: labels.title,
    header: labels.header,
    footer: labels.footer,
    rows,
  };
}
