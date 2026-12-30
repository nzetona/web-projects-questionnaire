import { isValidCountryCode } from "./countries.ts";
import { applicableQuestions } from "./evaluate";
import { LIMITS, type Answers, type Definition, type Question } from "./types";

export type FieldError = {
  id: string;
  code: "required" | "format" | "length" | "choice";
};

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (withScheme.length > LIMITS.url) return null;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

function optionValues(question: Question): Set<string> {
  return new Set(question.options?.map((option) => option.value) ?? []);
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validateAnswers(
  definition: Definition,
  answers: Answers,
): FieldError[] {
  const errors: FieldError[] = [];
  for (const question of applicableQuestions(definition, answers)) {
    const value = answers[question.id];
    const error = validateQuestion(question, value);
    if (error) errors.push({ id: question.id, code: error });
  }
  return errors;
}

function validateQuestion(
  question: Question,
  value: unknown,
): FieldError["code"] | null {
  if (question.type === "multi_choice") {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    const allowed = optionValues(question);
    if (selected.some((item) => !allowed.has(item))) return "choice";
    const exclusive = selected.filter((item) => question.exclusive?.includes(item));
    if (exclusive.length > 1) return "choice";
    if (exclusive.length === 1 && selected.length > 1) return "choice";
    const normal = selected.filter((item) => !question.exclusive?.includes(item));
    if (question.maxNormal && normal.length > question.maxNormal) return "choice";
    if (question.required && selected.length === 0) return "required";
    return null;
  }

  if (question.type === "country_multi") {
    const selected = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
    if (selected.some((item) => !isValidCountryCode(item))) return "choice";
    if (question.required && selected.length === 0) return "required";
    return null;
  }

  if (question.type === "single_choice" || question.type === "single_choice_cards") {
    const selected = textOf(value);
    if (!selected) return question.required ? "required" : null;
    if (!optionValues(question).has(selected)) return "choice";
    return null;
  }

  if (question.type === "url_list") {
    const slots = Array.isArray(value) ? value : ["", "", ""];
    if (slots.length !== LIMITS.urlSlots) return "format";
    for (const slot of slots) {
      if (typeof slot !== "string") return "format";
      if (normalizeUrl(slot) === null) return "format";
    }
    return null;
  }

  const text = textOf(value);
  if (!text) return question.required ? "required" : null;

  if (question.type === "short_text" && text.length > LIMITS.shortText) return "length";
  if (question.type === "long_text" && text.length > LIMITS.longText) return "length";
  if (question.type === "email") {
    if (text.length > LIMITS.email || !emailPattern.test(text)) return "format";
  }
  if (question.type === "url" && normalizeUrl(text) === null) return "format";
  if (question.type === "phone") {
    if (text.length > LIMITS.phone || !/^\+[1-9]\d{1,14}$/.test(text)) return "format";
  }
  return null;
}
