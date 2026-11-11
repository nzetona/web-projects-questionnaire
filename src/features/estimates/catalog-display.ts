import type { Localized } from "../questionnaire/types.ts";
import { estimateRulesOf } from "../questionnaire/rules.ts";
import { formatAed } from "./money.ts";
import { priceCatalogItem, type CatalogSnapshot, type EstimateRule, type RuleOperator } from "./suggest.ts";

export type CatalogRuleLink = {
  ruleId: string;
  catalogItemId: string;
  enabled: boolean;
  operator: RuleOperator;
  serviceLabel: Localized;
  questionLabel: Localized;
  detail: Localized;
};

export type CatalogRuleReference = CatalogRuleLink & {
  scope: "live" | "draft" | "history";
  versionNumber: number | null;
};

type RuleSource = {
  services: { id: string; label: Localized }[];
  questions: { id: string; label: Localized; options?: { value: string; label: Localized }[] }[];
  estimateRules?: EstimateRule[];
};

function labelOf(label: Localized | undefined, fallback: string): Localized {
  return { en: label?.en || fallback, ar: label?.ar || label?.en || fallback };
}

export function catalogRuleLinks(definition: RuleSource): CatalogRuleLink[] {
  const services = new Map(definition.services.map((service) => [service.id, service.label]));
  const questions = new Map(definition.questions.map((question) => [question.id, question]));
  return estimateRulesOf(definition).map((rule) => {
    const question = questions.get(rule.questionId);
    const optionText = (locale: "en" | "ar") =>
      rule.optionIds.map((id) => question?.options?.find((option) => option.value === id)?.label[locale] || id).join(", ");
    return {
      ruleId: rule.id,
      catalogItemId: rule.catalogItemId,
      enabled: rule.enabled,
      operator: rule.operator,
      serviceLabel: labelOf(services.get(rule.serviceId), rule.serviceId),
      questionLabel: labelOf(question?.label, rule.questionId),
      detail: rule.value ? { en: rule.value, ar: rule.value } : { en: optionText("en"), ar: optionText("ar") },
    };
  });
}

export function catalogRuleUsage(input: {
  live: RuleSource | null;
  draft: RuleSource | null;
  history: { versionNumber: number; definition: RuleSource }[];
}): CatalogRuleReference[] {
  const live = (input.live ? catalogRuleLinks(input.live) : []).map((link) => ({ ...link, scope: "live" as const, versionNumber: null }));
  const draft = (input.draft ? catalogRuleLinks(input.draft) : []).map((link) => ({ ...link, scope: "draft" as const, versionNumber: null }));
  const history = input.history.flatMap((version) =>
    catalogRuleLinks(version.definition).map((link) => ({ ...link, scope: "history" as const, versionNumber: version.versionNumber })),
  );
  return [...live, ...draft, ...history];
}

export type CatalogPriceSummary =
  | { kind: "hourly"; hours: string; rate: string; amount: string; custom: boolean }
  | { kind: "fixed"; amount: string }
  | { kind: "missing"; reason: "missing_hours" | "missing_rate" | "missing_amount" };

function displayHours(hours: string) {
  const [whole, fraction = ""] = hours.split(".");
  if (!fraction || /^0+$/.test(fraction)) return String(Number(whole));
  return `${Number(whole)}.${fraction.replace(/0+$/, "")}`;
}

export function catalogPriceSummary(
  item: Pick<CatalogSnapshot, "pricingMethod" | "defaultHours" | "hourlyRateOverride" | "fixedAmount">,
  globalRate: string | null,
): CatalogPriceSummary {
  const override = item.hourlyRateOverride?.trim() ? item.hourlyRateOverride : null;
  const priced = priceCatalogItem({ ...item, hourlyRateOverride: override } as CatalogSnapshot, globalRate);
  if (!priced.ok) return { kind: "missing", reason: priced.reason };
  if (item.pricingMethod === "hourly" && priced.hours && priced.hourlyRate) {
    return {
      kind: "hourly",
      hours: displayHours(priced.hours),
      rate: formatAed(priced.hourlyRate),
      amount: formatAed(priced.amount),
      custom: Boolean(override),
    };
  }
  return { kind: "fixed", amount: formatAed(priced.amount) };
}
