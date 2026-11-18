import Decimal from "decimal.js";
import type { Answers, QuestionType } from "../questionnaire/types.ts";
import {
  priceEstimateLine,
  type BillingFrequency,
  type BillingParty,
  type LineOrigin,
  type PricingMethod,
} from "./money.ts";

export const RULE_OPERATORS = [
  "option_eq",
  "option_has",
  "number_eq",
  "number_gt",
  "number_gte",
  "number_lt",
  "number_lte",
] as const;

export type RuleOperator = (typeof RULE_OPERATORS)[number];
export type { LineOrigin };

export type EstimateRule = {
  id: string;
  serviceId: string;
  questionId: string;
  operator: RuleOperator;
  optionIds: string[];
  value: string | null;
  catalogItemId: string;
  enabled: boolean;
};

export type CatalogSnapshot = {
  id: string;
  revision: number;
  internalName: string;
  description: { en: string; ar: string };
  serviceIds: string[];
  active: boolean;
  archived: boolean;
  pricingMethod: PricingMethod;
  defaultHours: string | null;
  hourlyRateOverride: string | null;
  fixedAmount: string | null;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes: string | null;
};

export type SuggestionSource = {
  questionId: string;
  answer: string;
  ruleId: string;
};

export type PricedSuggestion = {
  catalogItemId: string;
  catalogRevision: number;
  description: string;
  pricingMethod: PricingMethod;
  hours: string | null;
  hourlyRate: string | null;
  amount: string;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes: string | null;
  ruleIds: string[];
  sources: SuggestionSource[];
};

export type ReviewReason =
  | "unanswered"
  | "other"
  | "free_text"
  | "missing_price"
  | "archived_catalog"
  | "inactive_catalog"
  | "missing_catalog"
  | "catalog_service";

export type ReviewFinding = {
  key: string;
  questionId: string | null;
  catalogItemId: string | null;
  reason: ReviewReason;
  label: string;
  answer: string | null;
};

export type LineSnapshot = {
  id: string;
  origin: LineOrigin;
  catalogItemId: string | null;
  catalogRevision: number | null;
  description: string;
  pricingMethod: PricingMethod;
  hours: string | null;
  hourlyRate: string | null;
  amount: string;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
};

export type SuggestionDiff =
  | { key: string; kind: "new"; suggestion: PricedSuggestion }
  | { key: string; kind: "defaults_changed"; lineId: string; suggestion: PricedSuggestion }
  | { key: string; kind: "not_applicable"; lineId: string; catalogItemId: string; description: string }
  | { key: string; kind: "manual"; lineId: string; description: string }
  | { key: string; kind: "removed"; suggestion: PricedSuggestion };

type QuestionRef = {
  id: string;
  type: QuestionType;
  label: string;
  requiresEstimateReview?: boolean;
  options?: { value: string; label: { en: string; ar: string } }[];
};

export function isRuleOperator(value: unknown): value is RuleOperator {
  return RULE_OPERATORS.some((operator) => operator === value);
}

export function operatorsForQuestion(type: QuestionType): RuleOperator[] {
  if (type === "single_choice" || type === "single_choice_cards") return ["option_eq"];
  if (type === "multi_choice") return ["option_has"];
  if (type === "short_text") return ["number_eq", "number_gt", "number_gte", "number_lt", "number_lte"];
  return [];
}

function answerText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.filter((item) => typeof item === "string").join(", ");
  return "";
}

function numericAnswer(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value.trim())) return null;
  return value.trim();
}

function compareNumber(operator: RuleOperator, answer: string, expected: string): boolean {
  let left: Decimal;
  let right: Decimal;
  try {
    left = new Decimal(answer);
    right = new Decimal(expected);
  } catch {
    return false;
  }
  if (!left.isFinite() || !right.isFinite()) return false;
  if (operator === "number_eq") return left.eq(right);
  if (operator === "number_gt") return left.gt(right);
  if (operator === "number_gte") return left.gte(right);
  if (operator === "number_lt") return left.lt(right);
  if (operator === "number_lte") return left.lte(right);
  return false;
}

export function ruleMatches(rule: EstimateRule, type: QuestionType, answer: unknown): boolean {
  if (!rule.enabled || !operatorsForQuestion(type).includes(rule.operator)) return false;
  if (rule.operator === "option_eq") return typeof answer === "string" && rule.optionIds.includes(answer);
  if (rule.operator === "option_has") {
    if (!Array.isArray(answer)) return false;
    return answer.some((item) => typeof item === "string" && rule.optionIds.includes(item));
  }
  const actual = numericAnswer(answer);
  if (!actual || !rule.value) return false;
  return compareNumber(rule.operator, actual, rule.value);
}

export function priceCatalogItem(
  item: CatalogSnapshot,
  globalRate: string | null,
): { ok: true; hours: string | null; hourlyRate: string | null; amount: string } | { ok: false; reason: "missing_hours" | "missing_rate" | "missing_amount" } {
  if (item.pricingMethod === "hourly") {
    const priced = priceEstimateLine({
      pricingMethod: "hourly",
      hours: item.defaultHours,
      hourlyRate: item.hourlyRateOverride ?? globalRate,
    });
    if (!item.defaultHours) return { ok: false, reason: "missing_hours" };
    if (!item.hourlyRateOverride && !globalRate) return { ok: false, reason: "missing_rate" };
    if (!priced) return { ok: false, reason: item.hourlyRateOverride || globalRate ? "missing_hours" : "missing_rate" };
    return { ok: true, hours: priced.hours, hourlyRate: priced.hourlyRate, amount: priced.amount };
  }
  const priced = priceEstimateLine({ pricingMethod: "fixed", amount: item.fixedAmount });
  if (!priced) return { ok: false, reason: "missing_amount" };
  return { ok: true, hours: null, hourlyRate: null, amount: priced.amount };
}

function otherSelected(question: QuestionRef, answer: unknown): boolean {
  const selected = typeof answer === "string" ? [answer] : Array.isArray(answer) ? answer.filter((item) => typeof item === "string") : [];
  return selected.some((value) => {
    const option = question.options?.find((item) => item.value === value);
    if (!option) return value.trim().toLowerCase() === "other";
    const en = option.label.en.trim().toLowerCase();
    const ar = option.label.ar.trim();
    return option.value.trim().toLowerCase() === "other" || en === "other" || ar === "أخرى" || ar === "آخر";
  });
}

export function questionReviews(questions: QuestionRef[], applicableIds: Set<string>, answers: Answers): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  for (const question of questions) {
    if (!question.requiresEstimateReview || !applicableIds.has(question.id)) continue;
    const answer = answers[question.id];
    const text = answerText(answer);
    if (!text) {
      findings.push({
        key: `question:${question.id}:unanswered`,
        questionId: question.id,
        catalogItemId: null,
        reason: "unanswered",
        label: question.label,
        answer: null,
      });
      continue;
    }
    if (question.type === "short_text" || question.type === "long_text") {
      findings.push({
        key: `question:${question.id}:free_text`,
        questionId: question.id,
        catalogItemId: null,
        reason: "free_text",
        label: question.label,
        answer: text,
      });
    }
    if (otherSelected(question, answer)) {
      findings.push({
        key: `question:${question.id}:other`,
        questionId: question.id,
        catalogItemId: null,
        reason: "other",
        label: question.label,
        answer: text,
      });
    }
  }
  return findings;
}

export function buildSuggestions(input: {
  serviceId: string;
  locale: "en" | "ar";
  rules: EstimateRule[];
  questions: QuestionRef[];
  applicableIds: Set<string>;
  answers: Answers;
  catalog: CatalogSnapshot[];
  globalRate: string | null;
}): { suggestions: PricedSuggestion[]; reviews: ReviewFinding[] } {
  const questions = new Map(input.questions.map((question) => [question.id, question]));
  const catalog = new Map(input.catalog.map((item) => [item.id, item]));
  const grouped = new Map<string, { item: CatalogSnapshot | null; sources: SuggestionSource[] }>();
  const reviews = questionReviews(input.questions, input.applicableIds, input.answers);

  for (const rule of input.rules) {
    if (!rule.enabled || rule.serviceId !== input.serviceId) continue;
    if (!input.applicableIds.has(rule.questionId)) continue;
    const question = questions.get(rule.questionId);
    if (!question || !ruleMatches(rule, question.type, input.answers[rule.questionId])) continue;
    const source: SuggestionSource = {
      questionId: rule.questionId,
      answer: answerText(input.answers[rule.questionId]),
      ruleId: rule.id,
    };
    const current = grouped.get(rule.catalogItemId) ?? { item: catalog.get(rule.catalogItemId) ?? null, sources: [] };
    current.sources.push(source);
    grouped.set(rule.catalogItemId, current);
  }

  const suggestions: PricedSuggestion[] = [];
  for (const [catalogItemId, group] of grouped) {
    const label = group.sources[0] ? (questions.get(group.sources[0].questionId)?.label ?? catalogItemId) : catalogItemId;
    if (!group.item) {
      reviews.push({
        key: `catalog:${catalogItemId}:missing_catalog`,
        questionId: group.sources[0]?.questionId ?? null,
        catalogItemId,
        reason: "missing_catalog",
        label,
        answer: group.sources[0]?.answer ?? null,
      });
      continue;
    }
    if (group.item.archived) {
      reviews.push({
        key: `catalog:${catalogItemId}:archived_catalog`,
        questionId: group.sources[0]?.questionId ?? null,
        catalogItemId,
        reason: "archived_catalog",
        label: group.item.internalName,
        answer: group.sources[0]?.answer ?? null,
      });
      continue;
    }
    if (!group.item.active) {
      reviews.push({
        key: `catalog:${catalogItemId}:inactive_catalog`,
        questionId: group.sources[0]?.questionId ?? null,
        catalogItemId,
        reason: "inactive_catalog",
        label: group.item.internalName,
        answer: group.sources[0]?.answer ?? null,
      });
      continue;
    }
    if (!group.item.serviceIds.includes(input.serviceId)) {
      reviews.push({
        key: `catalog:${catalogItemId}:catalog_service`,
        questionId: group.sources[0]?.questionId ?? null,
        catalogItemId,
        reason: "catalog_service",
        label: group.item.internalName,
        answer: group.sources[0]?.answer ?? null,
      });
      continue;
    }
    const priced = priceCatalogItem(group.item, input.globalRate);
    if (!priced.ok) {
      reviews.push({
        key: `catalog:${catalogItemId}:missing_price`,
        questionId: group.sources[0]?.questionId ?? null,
        catalogItemId,
        reason: "missing_price",
        label: group.item.internalName,
        answer: group.sources[0]?.answer ?? null,
      });
      continue;
    }
    suggestions.push({
      catalogItemId,
      catalogRevision: group.item.revision,
      description: group.item.description[input.locale] || group.item.description.en,
      pricingMethod: group.item.pricingMethod,
      hours: priced.hours,
      hourlyRate: priced.hourlyRate,
      amount: priced.amount,
      billingFrequency: group.item.billingFrequency,
      billingParty: group.item.billingParty,
      showOnProposal: group.item.showOnProposal,
      internalNotes: group.item.internalNotes,
      ruleIds: group.sources.map((source) => source.ruleId),
      sources: group.sources,
    });
  }

  return { suggestions, reviews };
}

function sameCharge(line: LineSnapshot, suggestion: PricedSuggestion): boolean {
  return (
    line.catalogRevision === suggestion.catalogRevision &&
    line.description === suggestion.description &&
    line.pricingMethod === suggestion.pricingMethod &&
    line.hours === suggestion.hours &&
    line.hourlyRate === suggestion.hourlyRate &&
    line.amount === suggestion.amount &&
    line.billingFrequency === suggestion.billingFrequency &&
    line.billingParty === suggestion.billingParty &&
    line.showOnProposal === suggestion.showOnProposal
  );
}

export function diffSuggestions(lines: LineSnapshot[], suggestions: PricedSuggestion[], dismissed: string[]): SuggestionDiff[] {
  const suggested = new Map(suggestions.map((item) => [item.catalogItemId, item]));
  const present = new Set(lines.flatMap((line) => (line.catalogItemId ? [line.catalogItemId] : [])));
  const dismissedIds = new Set(dismissed);
  const diffs: SuggestionDiff[] = [];

  for (const suggestion of suggestions) {
    if (present.has(suggestion.catalogItemId)) continue;
    if (dismissedIds.has(suggestion.catalogItemId)) {
      diffs.push({ key: `removed:${suggestion.catalogItemId}`, kind: "removed", suggestion });
      continue;
    }
    diffs.push({ key: `new:${suggestion.catalogItemId}`, kind: "new", suggestion });
  }

  for (const line of lines) {
    if (!line.catalogItemId) continue;
    const suggestion = suggested.get(line.catalogItemId);
    if (!suggestion) {
      if (line.origin === "generated") {
        diffs.push({
          key: `drop:${line.id}`,
          kind: "not_applicable",
          lineId: line.id,
          catalogItemId: line.catalogItemId,
          description: line.description,
        });
      }
      continue;
    }
    if (line.origin !== "generated") {
      diffs.push({ key: `manual:${line.id}`, kind: "manual", lineId: line.id, description: line.description });
      continue;
    }
    if (!sameCharge(line, suggestion)) {
      diffs.push({ key: `change:${line.id}`, kind: "defaults_changed", lineId: line.id, suggestion });
    }
  }

  return diffs;
}

export function structuralRuleIssues(
  rules: unknown,
  ctx: {
    services: string[];
    question: (id: string) => { type: QuestionType; options: string[] } | null;
    placed: (serviceId: string, questionId: string) => boolean;
    isEligible?: (questionId: string) => boolean;
  },
): string[] {
  if (rules === undefined) return [];
  if (!Array.isArray(rules)) return ["Estimate rules must be a list."];
  const issues: string[] = [];
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!rule || typeof rule !== "object") {
      issues.push("An estimate rule is incomplete.");
      continue;
    }
    const row = rule as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : "";
    if (!id || seen.has(id)) issues.push(`Estimate rule "${id || "unknown"}" needs a unique id.`);
    seen.add(id);
    if (typeof row.serviceId !== "string" || !ctx.services.includes(row.serviceId)) {
      issues.push(`Estimate rule "${id}" uses an unknown service.`);
    }
    const question = typeof row.questionId === "string" ? ctx.question(row.questionId) : null;
    if (!question) issues.push(`Estimate rule "${id}" uses an unknown question.`);
    if (typeof row.serviceId === "string" && typeof row.questionId === "string" && question && !ctx.placed(row.serviceId, row.questionId)) {
      issues.push(`Estimate rule "${id}" uses a question that is not on that service.`);
    }
    if (typeof row.questionId === "string" && question && ctx.isEligible && !ctx.isEligible(row.questionId)) {
      issues.push(`Estimate rule "${id}" uses question "${row.questionId}" which is not eligible for estimate rules.`);
    }
    if (!isRuleOperator(row.operator) || !question || !operatorsForQuestion(question.type).includes(row.operator)) {
      issues.push(`Estimate rule "${id}" uses an operator that does not fit its question.`);
    }
    const optionIds = Array.isArray(row.optionIds) ? row.optionIds.filter((item) => typeof item === "string") : [];
    if (row.operator === "option_eq") {
      if (optionIds.length !== 1) {
        issues.push(`Estimate rule "${id}" needs exactly one option id.`);
      }
      for (const optionId of optionIds) {
        if (question && !question.options.includes(optionId)) issues.push(`Estimate rule "${id}" uses a missing option "${optionId}".`);
      }
    }
    if (row.operator === "option_has") {
      if (optionIds.length === 0 || optionIds.length !== (Array.isArray(row.optionIds) ? row.optionIds.length : 0)) {
        issues.push(`Estimate rule "${id}" needs option ids.`);
      }
      for (const optionId of optionIds) {
        if (question && !question.options.includes(optionId)) issues.push(`Estimate rule "${id}" uses a missing option "${optionId}".`);
      }
    }
    if (typeof row.operator === "string" && row.operator.startsWith("number_")) {
      if (typeof row.value !== "string" || !/^\d+(\.\d+)?$/.test(row.value)) {
        issues.push(`Estimate rule "${id}" needs a numeric comparison value.`);
      }
    }
    if (typeof row.catalogItemId !== "string" || row.catalogItemId.trim() === "") {
      issues.push(`Estimate rule "${id}" needs a catalog item.`);
    }
    if (typeof row.enabled !== "boolean") issues.push(`Estimate rule "${id}" needs an enabled flag.`);
  }
  return issues;
}
