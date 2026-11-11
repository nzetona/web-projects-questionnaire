import {
  isBillingFrequency,
  isBillingParty,
  isPricingMethod,
  type BillingFrequency,
  type FrozenEstimateLine,
  type FrozenPricing,
  type PartyTotals,
} from "../estimates/money.ts";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function asMoney(value: unknown): string | null {
  return typeof value === "string" && /^\d+\.\d{2}$/.test(value) ? value : null;
}

function asLine(value: unknown): FrozenEstimateLine | null {
  const row = asRecord(value);
  if (!row || typeof row.description !== "string") return null;
  if (!isPricingMethod(row.pricingMethod) || !isBillingFrequency(row.billingFrequency) || !isBillingParty(row.billingParty)) {
    return null;
  }
  const amount = asMoney(row.amount);
  if (!amount || typeof row.showOnProposal !== "boolean") return null;
  const hours = row.hours === null ? null : asMoney(row.hours);
  const hourlyRate = row.hourlyRate === null ? null : asMoney(row.hourlyRate);
  if (row.pricingMethod === "hourly" && (!hours || !hourlyRate)) return null;
  if (row.pricingMethod === "fixed" && (hours || hourlyRate)) return null;
  if (row.internalNotes !== null && typeof row.internalNotes !== "string") return null;
  if (row.questionId !== null && typeof row.questionId !== "string") return null;
  const origin = row.origin === "generated" || row.origin === "manual_override" ? row.origin : "manual";
  const catalogItemId = typeof row.catalogItemId === "string" ? row.catalogItemId : null;
  const catalogRevision = typeof row.catalogRevision === "number" ? row.catalogRevision : null;
  const ruleIds = Array.isArray(row.ruleIds) ? row.ruleIds.filter((item) => typeof item === "string") : [];
  const sources = Array.isArray(row.sources)
    ? row.sources.flatMap((item) => {
        const source = asRecord(item);
        if (!source || typeof source.questionId !== "string" || typeof source.answer !== "string" || typeof source.ruleId !== "string") {
          return [];
        }
        return [{ questionId: source.questionId, answer: source.answer, ruleId: source.ruleId }];
      })
    : [];
  return {
    description: row.description,
    pricingMethod: row.pricingMethod,
    hours,
    hourlyRate,
    amount,
    billingFrequency: row.billingFrequency,
    billingParty: row.billingParty,
    showOnProposal: row.showOnProposal,
    internalNotes: row.internalNotes,
    questionId: row.questionId,
    origin,
    catalogItemId,
    catalogRevision,
    ruleIds,
    sources,
  };
}

function asAmounts(value: unknown): Record<BillingFrequency, string> | null {
  const row = asRecord(value);
  if (!row) return null;
  const once = asMoney(row.once);
  const monthly = asMoney(row.monthly);
  const yearly = asMoney(row.yearly);
  if (!once || !monthly || !yearly) return null;
  return { once, monthly, yearly };
}

function asTotals(value: unknown): PartyTotals | null {
  const row = asRecord(value);
  if (!row) return null;
  const effective = asAmounts(row.effective);
  const provider = asAmounts(row.provider);
  if (!effective || !provider) return null;
  return { effective, provider };
}

export function readFrozenPricing(value: unknown): FrozenPricing | null {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    const row = asRecord(parsed);
    if (!row || !Array.isArray(row.lines)) return null;
    const lines = row.lines.flatMap((item) => asLine(item) ?? []);
    if (lines.length !== row.lines.length) return null;
    const totals = asTotals(row.totals);
    if (!totals) return null;
    return { lines, totals };
  } catch {
    return null;
  }
}

export function frozenPricingKey(pricing: FrozenPricing): string {
  return JSON.stringify(pricing);
}
