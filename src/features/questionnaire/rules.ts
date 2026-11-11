import type { EstimateRule } from "../estimates/suggest.ts";

export function estimateRulesOf(definition: { estimateRules?: EstimateRule[] }): EstimateRule[] {
  return Array.isArray(definition.estimateRules) ? definition.estimateRules : [];
}
