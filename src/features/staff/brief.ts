import { applicableQuestions, typeSelector } from "../questionnaire/evaluate.ts";
import { formatAnswer } from "../questionnaire/format.ts";
import { isQuestionEligibleForRules } from "../questionnaire/rules.ts";
import type { Answers, Definition, Locale } from "../questionnaire/types.ts";

export type BriefAnswer = {
  questionId: string;
  label: string;
  value: string;
  unanswered: boolean;
  billable: boolean;
};

export type BriefStepGroup = {
  id: string;
  title: string;
  answers: BriefAnswer[];
};

export function selectedServiceName(definition: Definition, answers: Answers, locale: Locale): string {
  const selector = typeSelector(definition);
  if (!selector) return "";
  return formatAnswer(selector, answers[selector.id], locale, "");
}

export function groupBriefAnswers(
  definition: Definition,
  answers: Answers,
  locale: Locale,
  unansweredLabel: string,
): BriefStepGroup[] {
  const applicable = applicableQuestions(definition, answers);
  return definition.steps.flatMap((step) => {
    const rows = applicable
      .filter((question) => question.stepId === step.id)
      .map((question) => {
        const formatted = formatAnswer(question, answers[question.id], locale, unansweredLabel);
        const unanswered = formatted === "" || formatted === unansweredLabel;
        return {
          questionId: question.id,
          label: question.label[locale],
          value: unanswered ? unansweredLabel : formatted,
          unanswered,
          billable: isQuestionEligibleForRules(question),
        };
      });
    if (rows.length === 0) return [];
    return [{ id: step.id, title: step.title[locale], answers: rows }];
  });
}
