import Decimal from "decimal.js";

const halfUp = Decimal.ROUND_HALF_UP;

export const BILLING_FREQUENCIES = ["once", "monthly", "yearly"] as const;
export const BILLING_PARTIES = ["effective", "provider"] as const;
export const PRICING_METHODS = ["hourly", "fixed"] as const;
export const ESTIMATE_HOURS_MAX = "99999999.99";
export const ESTIMATE_MONEY_MAX = "9999999999.99";

export type BillingFrequency = (typeof BILLING_FREQUENCIES)[number];
export type BillingParty = (typeof BILLING_PARTIES)[number];
export type PricingMethod = (typeof PRICING_METHODS)[number];

export type FrequencyAmounts = Record<BillingFrequency, string>;

export type PartyTotals = {
  effective: FrequencyAmounts;
  provider: FrequencyAmounts;
};

export type LineOrigin = "generated" | "manual" | "manual_override";

export type EstimateSource = {
  questionId: string;
  answer: string;
  ruleId: string;
};

export type EstimateLineView = {
  id: string;
  description: string;
  pricingMethod: PricingMethod;
  hours: string | null;
  hourlyRate: string | null;
  amount: string;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes: string | null;
  questionId: string | null;
  origin: LineOrigin;
  catalogItemId: string | null;
  catalogRevision: number | null;
  ruleIds: string[];
  sources: EstimateSource[];
};

export type FrozenEstimateLine = Omit<EstimateLineView, "id">;

export type FrozenPricing = {
  lines: FrozenEstimateLine[];
  totals: PartyTotals;
};

export function emptyFrequencyAmounts(): FrequencyAmounts {
  return { once: "0.00", monthly: "0.00", yearly: "0.00" };
}

export function emptyPartyTotals(): PartyTotals {
  return { effective: emptyFrequencyAmounts(), provider: emptyFrequencyAmounts() };
}

export function isPricingMethod(value: unknown): value is PricingMethod {
  return value === "hourly" || value === "fixed";
}

export function isBillingFrequency(value: unknown): value is BillingFrequency {
  return value === "once" || value === "monthly" || value === "yearly";
}

export function isBillingParty(value: unknown): value is BillingParty {
  return value === "effective" || value === "provider";
}

function parseNonNegative(value: string): Decimal | null {
  try {
    const parsed = new Decimal(value.trim());
    if (!parsed.isFinite() || parsed.isNegative()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function roundDecimal(value: string, scale: number, max?: string): string | null {
  const parsed = parseNonNegative(value);
  if (!parsed) return null;
  const rounded = parsed.toDecimalPlaces(scale, halfUp);
  if (max && rounded.gt(max)) return null;
  return rounded.toFixed(scale);
}

export function roundMoney(amount: string): string | null {
  return roundDecimal(amount, 2, ESTIMATE_MONEY_MAX);
}

export function formatAed(amount: string): string {
  const [whole, fraction = "00"] = amount.split(".");
  const digits = whole.replace(/^0+(?=\d)/, "") || "0";
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `AED ${grouped}.${fraction.slice(0, 2).padEnd(2, "0")}`;
}

export function roundHours(hours: string): string | null {
  return roundDecimal(hours, 2, ESTIMATE_HOURS_MAX);
}

export function priceEstimateLine(input: {
  pricingMethod: PricingMethod;
  hours?: string | null;
  hourlyRate?: string | null;
  amount?: string | null;
}): Pick<FrozenEstimateLine, "pricingMethod" | "hours" | "hourlyRate" | "amount"> | null {
  if (input.pricingMethod === "hourly") {
    const hours = roundHours(input.hours ?? "");
    const hourlyRate = roundMoney(input.hourlyRate ?? "");
    if (!hours || !hourlyRate) return null;
    const total = new Decimal(hours).times(hourlyRate).toDecimalPlaces(2, halfUp);
    if (total.gt(ESTIMATE_MONEY_MAX)) return null;
    return { pricingMethod: "hourly", hours, hourlyRate, amount: total.toFixed(2) };
  }

  const amount = roundMoney(input.amount ?? "");
  if (!amount) return null;
  return { pricingMethod: "fixed", hours: null, hourlyRate: null, amount };
}

export function partyTotals(
  lines: Array<{ amount: string; billingFrequency: BillingFrequency; billingParty: BillingParty }>,
): PartyTotals {
  const totals = emptyPartyTotals();
  const buckets = {
    effective: { once: new Decimal(0), monthly: new Decimal(0), yearly: new Decimal(0) },
    provider: { once: new Decimal(0), monthly: new Decimal(0), yearly: new Decimal(0) },
  };
  for (const line of lines) {
    buckets[line.billingParty][line.billingFrequency] = buckets[line.billingParty][line.billingFrequency].plus(
      new Decimal(line.amount).toDecimalPlaces(2, halfUp),
    );
  }
  for (const party of BILLING_PARTIES) {
    for (const frequency of BILLING_FREQUENCIES) {
      totals[party][frequency] = buckets[party][frequency].toFixed(2);
    }
  }
  return totals;
}
