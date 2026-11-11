import Decimal from "decimal.js";
import {
  ESTIMATE_MONEY_MAX,
  isBillingFrequency,
  isBillingParty,
  isPricingMethod,
  priceEstimateLine,
  roundHours,
  roundMoney,
  type BillingFrequency,
  type BillingParty,
  type PricingMethod,
} from "./money.ts";

export const ESTIMATE_DESCRIPTION_MAX = 255;
export const ESTIMATE_NOTES_MAX = 2000;
export const ESTIMATE_QUESTION_ID_MAX = 64;
export const ESTIMATE_CATALOG_ID_MAX = 36;

export type EstimateLineField =
  | "catalogItemId"
  | "questionId"
  | "description"
  | "hours"
  | "hourlyRate"
  | "amount"
  | "internalNotes"
  | "pricing";

export type EstimateLineInvalidReason =
  | "description_required"
  | "description_too_long"
  | "hours_invalid"
  | "hourly_rate_invalid"
  | "amount_invalid"
  | "amount_too_large"
  | "notes_too_long"
  | "question_invalid"
  | "catalog_invalid"
  | "pricing_invalid";

export type EstimateLineConflictReason = "duplicate_catalog_item";

export type EstimateLineValidationInput = {
  description: string;
  pricingMethod: PricingMethod;
  hours?: string | null;
  hourlyRate?: string | null;
  amount?: string | null;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes?: string | null;
  questionId?: string | null;
  catalogItemId?: string | null;
};

export type EstimateLineIssue = {
  field: EstimateLineField;
  reason: EstimateLineInvalidReason;
};

export type PreparedEstimateLineResult =
  | {
      ok: true;
      values: {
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
      };
      catalogItemId: string | null;
    }
  | {
      ok: false;
      reason: EstimateLineInvalidReason;
      field: EstimateLineField;
      issues: EstimateLineIssue[];
    };

function isFiniteNonNegativeOverMax(value: string | null | undefined, max: string): boolean {
  if (!value) return false;
  try {
    const parsed = new Decimal(value.trim());
    if (!parsed.isFinite() || parsed.isNegative()) return false;
    return parsed.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).gt(max);
  } catch {
    return false;
  }
}

export function prepareEstimateLine(input: EstimateLineValidationInput): PreparedEstimateLineResult {
  const issues: EstimateLineIssue[] = [];
  const description = input.description.trim();
  const notes = input.internalNotes?.trim() ?? "";
  const questionId = input.questionId?.trim() || null;
  const catalogItemId = input.catalogItemId?.trim() || null;

  if (description.length === 0) {
    issues.push({ field: "description", reason: "description_required" });
  } else if (description.length > ESTIMATE_DESCRIPTION_MAX) {
    issues.push({ field: "description", reason: "description_too_long" });
  }

  let priced: Pick<
    { pricingMethod: PricingMethod; hours: string | null; hourlyRate: string | null; amount: string },
    "pricingMethod" | "hours" | "hourlyRate" | "amount"
  > | null = null;

  if (
    !isPricingMethod(input.pricingMethod) ||
    !isBillingFrequency(input.billingFrequency) ||
    !isBillingParty(input.billingParty) ||
    typeof input.showOnProposal !== "boolean"
  ) {
    issues.push({ field: "pricing", reason: "pricing_invalid" });
  } else if (input.pricingMethod === "hourly") {
    const hours = roundHours(input.hours ?? "");
    const hourlyRate = roundMoney(input.hourlyRate ?? "");
    if (!hours) issues.push({ field: "hours", reason: "hours_invalid" });
    if (!hourlyRate) issues.push({ field: "hourlyRate", reason: "hourly_rate_invalid" });
    if (hours && hourlyRate) {
      priced = priceEstimateLine({ pricingMethod: "hourly", hours: input.hours, hourlyRate: input.hourlyRate });
      if (!priced) issues.push({ field: "pricing", reason: "amount_too_large" });
    }
  } else {
    priced = priceEstimateLine({ pricingMethod: "fixed", amount: input.amount });
    if (!priced) {
      issues.push({
        field: "amount",
        reason: isFiniteNonNegativeOverMax(input.amount, ESTIMATE_MONEY_MAX) ? "amount_too_large" : "amount_invalid",
      });
    }
  }

  if (notes.length > ESTIMATE_NOTES_MAX) {
    issues.push({ field: "internalNotes", reason: "notes_too_long" });
  }
  if (questionId && questionId.length > ESTIMATE_QUESTION_ID_MAX) {
    issues.push({ field: "questionId", reason: "question_invalid" });
  }
  if (catalogItemId && catalogItemId.length > ESTIMATE_CATALOG_ID_MAX) {
    issues.push({ field: "catalogItemId", reason: "catalog_invalid" });
  }

  if (issues.length > 0 || !priced) {
    const first = issues[0] ?? { field: "pricing" as const, reason: "pricing_invalid" as const };
    return { ok: false, reason: first.reason, field: first.field, issues: issues.length > 0 ? issues : [first] };
  }

  return {
    ok: true,
    values: {
      description,
      pricingMethod: priced.pricingMethod,
      hours: priced.hours,
      hourlyRate: priced.hourlyRate,
      amount: priced.amount,
      billingFrequency: input.billingFrequency,
      billingParty: input.billingParty,
      showOnProposal: input.showOnProposal,
      internalNotes: notes.length > 0 ? notes : null,
      questionId,
    },
    catalogItemId,
  };
}
