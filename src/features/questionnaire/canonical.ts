import { applicableQuestions } from "./evaluate";
import { normalizeUrl, validateAnswers, type FieldError } from "./validate";
import type { Answers, Definition, Locale, Question } from "./types";

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeAnswer(question: Question, value: unknown): unknown {
  if (question.type === "multi_choice") {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    return [...new Set(selected)].sort();
  }
  if (question.type === "country_multi") {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    return [...new Set(selected.map((item) => item.toUpperCase()))].sort();
  }
  if (question.type === "phone") return textOf(value).replace(/[\s()-]+/g, "");
  if (question.type === "single_choice" || question.type === "single_choice_cards") {
    return textOf(value);
  }
  if (question.type === "url") return normalizeUrl(textOf(value)) ?? "";
  if (question.type === "url_list") {
    const source = Array.isArray(value) ? value : [];
    return [0, 1, 2].map((index) => {
      const slot = typeof source[index] === "string" ? source[index] : "";
      return normalizeUrl(slot) ?? "";
    });
  }
  if (question.type === "email") return textOf(value).toLowerCase();
  return textOf(value);
}

export function canonicalAnswers(definition: Definition, raw: Answers): Answers {
  const answers: Answers = {};
  for (const question of applicableQuestions(definition, raw)) {
    answers[question.id] = normalizeAnswer(question, raw[question.id]);
  }
  return answers;
}

export function prepareSubmission(
  definition: Definition,
  locale: Locale,
  raw: Answers,
): { errors: FieldError[]; answers: Answers } {
  return {
    errors: validateAnswers(definition, raw),
    answers: canonicalAnswers(definition, raw),
  };
}
