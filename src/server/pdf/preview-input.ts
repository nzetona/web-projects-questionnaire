import { COUNTRIES, isValidCountryCode } from "../../features/questionnaire/countries.ts";
import { validateAnswers } from "../../features/questionnaire/validate.ts";
import { LIMITS, type Answers, type Definition, type Question } from "../../features/questionnaire/types.ts";

export const MAX_PREVIEW_BYTES = 100_000;
const MAX_FIELDS = 80;
const MAX_CHOICES = 50;

export function boundedPreviewAnswers(definition: Definition, answers: Answers): Answers | null {
  const keys = Object.keys(answers);
  if (keys.length > MAX_FIELDS) return null;
  const questions = new Map(definition.questions.map((question) => [question.id, question]));
  for (const key of keys) {
    const question = questions.get(key);
    if (!question || !valueFits(question, answers[key])) return null;
  }
  const errors = validateAnswers(definition, answers).filter((error) => error.code !== "required");
  if (errors.length > 0) return null;
  return answers;
}

function valueFits(question: Question, value: unknown) {
  if (question.type === "multi_choice") {
    if (!Array.isArray(value) || value.length > MAX_CHOICES) return false;
    return value.every((item) => typeof item === "string" && item.length <= 64);
  }
  if (question.type === "country_multi") {
    if (!Array.isArray(value) || value.length > COUNTRIES.length) return false;
    return value.every((item) => typeof item === "string" && isValidCountryCode(item));
  }
  if (question.type === "url_list") {
    if (!Array.isArray(value) || value.length !== LIMITS.urlSlots) return false;
    return value.every((item) => typeof item === "string" && item.length <= LIMITS.url);
  }
  if (typeof value !== "string") return false;
  if (question.type === "long_text") return value.length <= LIMITS.longText;
  if (question.type === "short_text") return value.length <= LIMITS.shortText;
  if (question.type === "email") return value.length <= LIMITS.email;
  if (question.type === "phone") return value.length <= LIMITS.phone;
  if (question.type === "url") return value.length <= LIMITS.url;
  if (!value) return true;
  return (question.options ?? []).some((option) => option.value === value);
}
