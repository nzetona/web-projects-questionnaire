import { countryLabel } from "./countries.ts";
import type { Locale, Question } from "./types";

export function formatAnswer(
  question: Question,
  value: unknown,
  locale: Locale,
  unanswered: string,
): string {
  if (question.type === "url_list") {
    const slots = [0, 1, 2].map((index) => {
      const slot = Array.isArray(value) ? value[index] : "";
      return typeof slot === "string" ? slot.trim() : "";
    });
    if (slots.every((slot) => slot === "")) return "";
    return slots
      .map((slot, index) => `${index + 1}. ${slot || unanswered}`)
      .join("\n");
  }

  if (question.type === "country_multi") {
    const labels = (Array.isArray(value) ? value : [])
      .filter((item): item is string => typeof item === "string" && item !== "")
      .map((item) => countryLabel(item, locale));
    return labels.join(", ");
  }

  if (Array.isArray(value)) {
    const labels = value
      .filter((item): item is string => typeof item === "string" && item !== "")
      .map(
        (item) =>
          question.options?.find((option) => option.value === item)?.label[locale] ?? item,
      );
    return labels.join(", ");
  }

  if (typeof value === "string" && value.trim() !== "") {
    return (
      question.options?.find((option) => option.value === value)?.label[locale] ?? value.trim()
    );
  }

  return "";
}
