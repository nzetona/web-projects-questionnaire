import type { EstimateRule } from "../estimates/suggest.ts";

export function estimateRulesOf(definition: { estimateRules?: EstimateRule[] }): EstimateRule[] {
  return Array.isArray(definition.estimateRules) ? definition.estimateRules : [];
}

export function isQuestionActive(question?: { active?: boolean; [key: string]: unknown } | null): boolean {
  return question?.active !== false;
}

export function isQuestionEligibleForRules(
  question: { id: string; eligibleForEstimateRules?: boolean; active?: boolean },
  definition?: { estimateRules?: EstimateRule[] },
): boolean {
  if (question.active === false) return false;
  if (question.eligibleForEstimateRules !== undefined) {
    return question.eligibleForEstimateRules;
  }
  // For legacy definitions without the field, treat questions already referenced by estimate rules as enabled.
  if (definition?.estimateRules) {
    return definition.estimateRules.some((rule) => rule.questionId === question.id);
  }
  return false;
}

export function rulesReferencingQuestion(
  definition: { estimateRules?: EstimateRule[] },
  questionId: string,
): EstimateRule[] {
  return estimateRulesOf(definition).filter((rule) => rule.questionId === questionId);
}

