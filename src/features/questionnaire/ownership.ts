import type { EstimateRule } from "../estimates/suggest.ts";
import type { Condition, Localized } from "./types.ts";
import { estimateRulesOf } from "./rules.ts";
import { slugifyServiceName } from "./slugs.ts";
import {
  createOptionId,
  createQuestionId,
  createStepId,
  createTypeId,
  type FlowDefinition,
  type QuestionDefinition,
  type QuestionPlacement,
  type QuestionnaireV2,
  type StepPlacement,
} from "./v2.ts";

export type OwnershipConversion = {
  definition: QuestionnaireV2;
  copiedQuestions: number;
  copiedSteps: number;
  remappedRules: number;
  remappedNotices: number;
  changed: boolean;
};

export type CopyDependencyIssue = {
  dependentQuestionId: string;
  dependentLabel: Localized;
  targetKind: "visibleWhen" | "notice";
  referencedQuestionId: string;
  referencedLabel: Localized | null;
  referencedServiceId: string | null;
  canIncludePrerequisite: boolean;
  validTargetQuestions: QuestionDefinition[];
};

export type CopyResolution =
  | { mode: "include_prerequisites" }
  | { mode: "clear_unresolved" }
  | {
      mode: "explicit";
      includePrerequisites?: boolean;
      clearUnresolved?: boolean;
      fieldRemap?: Record<string, { targetQuestionId: string; valueMap?: Record<string, string> } | null>;
    };

function conditionFields(condition: Condition): string[] {
  switch (condition.op) {
    case "always":
      return [];
    case "eq":
    case "has":
    case "in":
    case "any":
      return [condition.field];
    case "and":
    case "or":
      return condition.rules.flatMap(conditionFields);
  }
}

function conditionMentionsAnyField(condition: Condition, fields: ReadonlySet<string>): boolean {
  switch (condition.op) {
    case "always":
      return false;
    case "eq":
    case "has":
    case "in":
    case "any":
      return fields.has(condition.field);
    case "and":
    case "or":
      return condition.rules.some((rule) => conditionMentionsAnyField(rule, fields));
  }
}

function conditionMentionsService(condition: Condition, serviceQuestionId: string, serviceId: string): boolean {
  switch (condition.op) {
    case "always":
      return false;
    case "eq":
    case "has":
      return condition.field === serviceQuestionId && condition.value === serviceId;
    case "in":
    case "any":
      return condition.field === serviceQuestionId && condition.values.includes(serviceId);
    case "and":
    case "or":
      return condition.rules.some((rule) => conditionMentionsService(rule, serviceQuestionId, serviceId));
  }
}

function remapCondition(
  condition: Condition,
  fieldMap: ReadonlyMap<string, string>,
  valueMaps: ReadonlyMap<string, ReadonlyMap<string, string>>,
): Condition {
  switch (condition.op) {
    case "always":
      return condition;
    case "eq":
    case "has": {
      const field = fieldMap.get(condition.field) ?? condition.field;
      const values = valueMaps.get(condition.field);
      return { ...condition, field, value: values?.get(condition.value) ?? condition.value };
    }
    case "in":
    case "any": {
      const field = fieldMap.get(condition.field) ?? condition.field;
      const values = valueMaps.get(condition.field);
      return {
        ...condition,
        field,
        values: condition.values.map((value) => values?.get(value) ?? value),
      };
    }
    case "and":
    case "or":
      return { ...condition, rules: condition.rules.map((rule) => remapCondition(rule, fieldMap, valueMaps)) };
  }
}

function stripConditionRefs(
  condition: Condition,
  removeFields: ReadonlySet<string>,
  removedService?: { serviceQuestionId: string; serviceId: string },
): Condition {
  switch (condition.op) {
    case "always":
      return condition;
    case "eq":
    case "has":
      if (removeFields.has(condition.field)) return { op: "always" };
      if (
        removedService &&
        condition.field === removedService.serviceQuestionId &&
        condition.value === removedService.serviceId
      ) {
        return { op: "always" };
      }
      return condition;
    case "in":
    case "any": {
      if (removeFields.has(condition.field)) return { op: "always" };
      if (removedService && condition.field === removedService.serviceQuestionId) {
        const remaining = condition.values.filter((value) => value !== removedService.serviceId);
        if (remaining.length === 0) return { op: "always" };
        if (remaining.length !== condition.values.length) {
          return { ...condition, values: remaining };
        }
      }
      return condition;
    }
    case "and":
    case "or": {
      const rules = condition.rules
        .map((rule) => stripConditionRefs(rule, removeFields, removedService))
        .filter((rule) => rule.op !== "always");
      if (rules.length === 0) return { op: "always" };
      if (rules.length === 1) return rules[0]!;
      return { ...condition, rules };
    }
  }
}

function stripConditionField(condition: Condition, field: string): Condition {
  return stripConditionRefs(condition, new Set([field]));
}

function cleanupNoticeAfterStrip(
  question: QuestionDefinition,
  removeFields: ReadonlySet<string>,
  removedService?: { serviceQuestionId: string; serviceId: string },
) {
  if (!question.notice) return;
  const originalWasConditional = question.notice.when.op !== "always";
  const nextWhen = stripConditionRefs(question.notice.when, removeFields, removedService);
  if (originalWasConditional && nextWhen.op === "always") {
    delete question.notice;
  } else {
    question.notice = { ...question.notice, when: nextWhen };
  }
}

function cloneQuestionWithNewIds(source: QuestionDefinition): {
  question: QuestionDefinition;
  optionMap: Map<string, string>;
} {
  const question = structuredClone(source);
  const optionMap = new Map<string, string>();
  question.id = createQuestionId();
  if (question.options) {
    question.options = question.options.map((option) => {
      const next = createOptionId();
      optionMap.set(option.value, next);
      return { ...option, value: next };
    });
    if (question.exclusive) {
      question.exclusive = question.exclusive.map((value) => optionMap.get(value) ?? value);
    }
  }
  return { question, optionMap };
}

function copyQuestionContent(source: QuestionDefinition): {
  question: QuestionDefinition;
  optionMap: Map<string, string>;
} {
  const { question, optionMap } = cloneQuestionWithNewIds(source);
  if (question.notice) {
    question.notice = {
      ...question.notice,
      when: remapCondition(
        question.notice.when,
        new Map([[source.id, question.id]]),
        new Map([[source.id, optionMap]]),
      ),
    };
  }
  return { question, optionMap };
}

function middlePlacements(definition: QuestionnaireV2) {
  const found: { serviceId: string; stepId: string; index: number; item: QuestionPlacement }[] = [];
  for (const flow of definition.flows) {
    flow.steps.forEach((step, stepIndex) => {
      step.questions.forEach((item, index) => {
        found.push({ serviceId: flow.serviceId, stepId: step.stepId, index: stepIndex * 1000 + index, item });
      });
    });
  }
  return found;
}

function sharedLayoutIds(definition: QuestionnaireV2) {
  return new Set(
    [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal].flatMap((step) =>
      step.questions.map((question) => question.questionId),
    ),
  );
}

export function ownershipIssues(definition: QuestionnaireV2): string[] {
  const issues: string[] = [];
  const stepOwners = new Map<string, string>();
  for (const flow of definition.flows) {
    for (const step of flow.steps) {
      const owner = stepOwners.get(step.stepId);
      if (owner && owner !== flow.serviceId) {
        issues.push(`Step "${step.stepId}" is shared by more than one service`);
      } else {
        stepOwners.set(step.stepId, flow.serviceId);
      }
    }
  }
  const questionOwners = new Map<string, string>();
  for (const entry of middlePlacements(definition)) {
    const owner = questionOwners.get(entry.item.questionId);
    if (owner && owner !== entry.serviceId) {
      issues.push(`Question "${entry.item.questionId}" is shared by more than one service`);
    } else {
      questionOwners.set(entry.item.questionId, entry.serviceId);
    }
  }
  return issues;
}

export function isServiceOwned(definition: QuestionnaireV2) {
  return ownershipIssues(definition).length === 0;
}

/**
 * Convert shared middle steps/questions into independent service-owned copies.
 * Shared system layout (service / timeline / contact) stays shared.
 * Idempotent: rerunning on an already-owned draft does nothing.
 */
export function ensureServiceOwned(input: QuestionnaireV2): OwnershipConversion {
  const definition = structuredClone(input);
  const initialStepCount = definition.steps.length;
  const initialQuestionCount = definition.questions.length;
  let copiedQuestions = 0;
  let copiedSteps = 0;
  let remappedRules = 0;
  let remappedNotices = 0;

  // 1) Split middle steps that appear in multiple flows.
  const stepFlows = new Map<string, string[]>();
  for (const flow of definition.flows) {
    for (const step of flow.steps) {
      const list = stepFlows.get(step.stepId) ?? [];
      list.push(flow.serviceId);
      stepFlows.set(step.stepId, list);
    }
  }
  for (const [stepId, serviceIds] of stepFlows) {
    if (serviceIds.length < 2) continue;
    const source = definition.steps.find((step) => step.id === stepId);
    if (!source || source.role !== "middle") continue;
    for (const serviceId of serviceIds.slice(1)) {
      const flow = definition.flows.find((item) => item.serviceId === serviceId);
      const placement = flow?.steps.find((item) => item.stepId === stepId);
      if (!flow || !placement) continue;
      const nextId = createStepId();
      definition.steps.push({ id: nextId, title: structuredClone(source.title), role: "middle" });
      placement.stepId = nextId;
      copiedSteps += 1;
    }
  }

  // 2) Split middle questions that appear in more than one service flow.
  const questionOwners = new Map<string, { serviceId: string; stepId: string }[]>();
  for (const entry of middlePlacements(definition)) {
    const list = questionOwners.get(entry.item.questionId) ?? [];
    list.push({ serviceId: entry.serviceId, stepId: entry.stepId });
    questionOwners.set(entry.item.questionId, list);
  }

  // Per-service question remaps (oldId -> newId) and option remaps (oldQuestionId -> optionMap)
  const serviceFieldMaps = new Map<string, Map<string, string>>();
  const serviceValueMaps = new Map<string, Map<string, Map<string, string>>>();
  const ensureFieldMap = (serviceId: string) => {
    const existing = serviceFieldMaps.get(serviceId);
    if (existing) return existing;
    const created = new Map<string, string>();
    serviceFieldMaps.set(serviceId, created);
    return created;
  };
  const ensureValueMaps = (serviceId: string) => {
    const existing = serviceValueMaps.get(serviceId);
    if (existing) return existing;
    const created = new Map<string, Map<string, string>>();
    serviceValueMaps.set(serviceId, created);
    return created;
  };

  for (const [questionId, owners] of questionOwners) {
    if (owners.length < 2) continue;
    if (sharedLayoutIds(definition).has(questionId)) continue;
    const source = definition.questions.find((question) => question.id === questionId);
    if (!source) continue;

    // Keep first owner's placement with the original id.
    for (const owner of owners.slice(1)) {
      const flow = definition.flows.find((item) => item.serviceId === owner.serviceId);
      const step = flow?.steps.find((item) => item.stepId === owner.stepId);
      const placement = step?.questions.find((item) => item.questionId === questionId);
      if (!flow || !step || !placement) continue;

      const { question, optionMap } = copyQuestionContent(source);
      definition.questions.push(question);
      placement.questionId = question.id;
      ensureFieldMap(owner.serviceId).set(questionId, question.id);
      if (optionMap.size > 0) ensureValueMaps(owner.serviceId).set(questionId, optionMap);

      if (definition.systemBindings.companyNameQuestionId[owner.serviceId] === questionId) {
        definition.systemBindings.companyNameQuestionId[owner.serviceId] = question.id;
      }
      copiedQuestions += 1;
    }
  }

  // 3) Remap visibility and notice conditions inside each flow using that service's copies.
  const sharedIds = sharedLayoutIds(definition);
  const questionsById = new Map(definition.questions.map((question) => [question.id, question]));
  for (const flow of definition.flows) {
    const fieldMap = serviceFieldMaps.get(flow.serviceId) ?? new Map<string, string>();
    const valueMaps = serviceValueMaps.get(flow.serviceId) ?? new Map<string, Map<string, string>>();
    if (fieldMap.size === 0 && valueMaps.size === 0) continue;
    for (const step of flow.steps) {
      for (const item of step.questions) {
        item.visibleWhen = remapCondition(item.visibleWhen, fieldMap, valueMaps);
        const question = questionsById.get(item.questionId);
        if (question && !sharedIds.has(question.id) && question.notice) {
          const nextWhen = remapCondition(question.notice.when, fieldMap, valueMaps);
          if (JSON.stringify(nextWhen) !== JSON.stringify(question.notice.when)) {
            question.notice = { ...question.notice, when: nextWhen };
            remappedNotices += 1;
          }
        }
      }
    }
  }

  // 4) Remap estimate rules for services that received copied questions.
  if (definition.estimateRules) {
    definition.estimateRules = definition.estimateRules.map((rule) => {
      const fieldMap = serviceFieldMaps.get(rule.serviceId);
      const valueMaps = serviceValueMaps.get(rule.serviceId);
      if (!fieldMap && !valueMaps) return rule;
      const nextQuestionId = fieldMap?.get(rule.questionId) ?? rule.questionId;
      const optionMap = valueMaps?.get(rule.questionId);
      const optionIds = optionMap ? rule.optionIds.map((id) => optionMap.get(id) ?? id) : rule.optionIds;
      if (nextQuestionId === rule.questionId && optionIds.every((id, index) => id === rule.optionIds[index])) return rule;
      remappedRules += 1;
      return { ...rule, questionId: nextQuestionId, optionIds };
    });
  }

  // 5) Drop middle steps that are no longer referenced by any flow.
  const usedSteps = new Set<string>([
    ...definition.sharedLayout.initial.map((step) => step.stepId),
    ...definition.sharedLayout.terminal.map((step) => step.stepId),
    ...definition.flows.flatMap((flow) => flow.steps.map((step) => step.stepId)),
  ]);
  definition.steps = definition.steps.filter((step) => step.role !== "middle" || usedSteps.has(step.id));

  // 6) Drop middle questions that are no longer placed anywhere.
  const usedQuestions = new Set<string>([
    ...[...definition.sharedLayout.initial, ...definition.sharedLayout.terminal].flatMap((step) =>
      step.questions.map((item) => item.questionId),
    ),
    ...definition.flows.flatMap((flow) => flow.steps.flatMap((step) => step.questions.map((item) => item.questionId))),
  ]);
  definition.questions = definition.questions.filter((question) => usedQuestions.has(question.id));

  const pruned =
    definition.steps.length !== initialStepCount || definition.questions.length !== initialQuestionCount;
  const changed = copiedQuestions > 0 || copiedSteps > 0 || remappedRules > 0 || remappedNotices > 0 || pruned;
  return { definition, copiedQuestions, copiedSteps, remappedRules, remappedNotices, changed };
}

export function questionOwner(definition: QuestionnaireV2, questionId: string) {
  for (const flow of definition.flows) {
    for (const step of flow.steps) {
      if (step.questions.some((item) => item.questionId === questionId)) {
        return { serviceId: flow.serviceId, stepId: step.stepId, shared: false as const };
      }
    }
  }
  for (const step of definition.sharedLayout.initial) {
    if (step.questions.some((item) => item.questionId === questionId)) {
      return { serviceId: "initial", stepId: step.stepId, shared: true as const };
    }
  }
  for (const step of definition.sharedLayout.terminal) {
    if (step.questions.some((item) => item.questionId === questionId)) {
      return { serviceId: "terminal", stepId: step.stepId, shared: true as const };
    }
  }
  return null;
}

function remapRules(
  rules: EstimateRule[],
  serviceId: string,
  fieldMap: Map<string, string>,
  valueMaps: Map<string, Map<string, string>>,
  targetServiceId: string,
): EstimateRule[] {
  return rules
    .filter((rule) => rule.serviceId === serviceId && fieldMap.has(rule.questionId))
    .map((rule) => {
      const optionMap = valueMaps.get(rule.questionId);
      return {
        ...structuredClone(rule),
        id: crypto.randomUUID(),
        serviceId: targetServiceId,
        questionId: fieldMap.get(rule.questionId) ?? rule.questionId,
        optionIds: optionMap ? rule.optionIds.map((id) => optionMap.get(id) ?? id) : [...rule.optionIds],
      };
    });
}

function availableBeforeCopyDestination(
  definition: QuestionnaireV2,
  destination: { serviceId: string; stepId?: string },
): string[] {
  const ordered: string[] = [];
  for (const step of definition.sharedLayout.initial) {
    for (const item of step.questions) ordered.push(item.questionId);
  }
  const destFlow = definition.flows.find((flow) => flow.serviceId === destination.serviceId);
  if (destFlow) {
    for (const step of destFlow.steps) {
      for (const item of step.questions) ordered.push(item.questionId);
      if (destination.stepId && step.stepId === destination.stepId) break;
    }
  }
  return ordered;
}

function sourceOrderRanks(definition: QuestionnaireV2) {
  const ranks = new Map<string, number>();
  let cursor = 0;
  for (const step of definition.sharedLayout.initial) {
    for (const item of step.questions) {
      if (!ranks.has(item.questionId)) ranks.set(item.questionId, cursor++);
    }
  }
  for (const flow of definition.flows) {
    for (const step of flow.steps) {
      for (const item of step.questions) {
        if (!ranks.has(item.questionId)) ranks.set(item.questionId, cursor++);
      }
    }
  }
  for (const step of definition.sharedLayout.terminal) {
    for (const item of step.questions) {
      if (!ranks.has(item.questionId)) ranks.set(item.questionId, cursor++);
    }
  }
  return ranks;
}

function orderSourceQuestionIds(definition: QuestionnaireV2, sourceQuestionIds: string[]): string[] {
  const ranks = sourceOrderRanks(definition);
  const originalOrder = new Map<string, number>();
  const deduped: string[] = [];
  for (const id of sourceQuestionIds) {
    if (!originalOrder.has(id)) {
      originalOrder.set(id, deduped.length);
      deduped.push(id);
    }
  }
  return deduped.sort((left, right) => {
    const leftOwner = questionOwner(definition, left);
    const rightOwner = questionOwner(definition, right);
    if (leftOwner && rightOwner && leftOwner.serviceId === rightOwner.serviceId) {
      const lr = ranks.get(left) ?? Number.MAX_SAFE_INTEGER;
      const rr = ranks.get(right) ?? Number.MAX_SAFE_INTEGER;
      if (lr !== rr) return lr - rr;
    }
    return (originalOrder.get(left) ?? 0) - (originalOrder.get(right) ?? 0);
  });
}

function findPlacementForQuestion(definition: QuestionnaireV2, questionId: string): QuestionPlacement | null {
  for (const flow of definition.flows) {
    for (const step of flow.steps) {
      const found = step.questions.find((item) => item.questionId === questionId);
      if (found) return found;
    }
  }
  for (const step of [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal]) {
    const found = step.questions.find((item) => item.questionId === questionId);
    if (found) return found;
  }
  return null;
}

function expandPrerequisiteIds(
  definition: QuestionnaireV2,
  sourceQuestionIds: string[],
  destination: { serviceId: string; stepId?: string },
): string[] {
  const validBefore = new Set(availableBeforeCopyDestination(definition, destination));
  const selected = new Set(sourceQuestionIds);
  const queue = [...sourceQuestionIds];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    const question = definition.questions.find((item) => item.id === currentId);
    const placement = findPlacementForQuestion(definition, currentId);
    const refs = [
      ...(placement ? conditionFields(placement.visibleWhen) : []),
      ...(question?.notice ? conditionFields(question.notice.when) : []),
    ];
    for (const refId of refs) {
      if (refId === currentId || validBefore.has(refId) || selected.has(refId)) continue;
      const owner = questionOwner(definition, refId);
      if (owner && !owner.shared) {
        selected.add(refId);
        queue.push(refId);
      }
    }
  }
  return orderSourceQuestionIds(definition, [...selected]);
}

function conditionOperatorsCompatible(source: QuestionDefinition, condition: Condition, field: string): boolean {
  const expectedMulti = source.type === "multi_choice" || source.type === "country_multi";
  const walk = (node: Condition): boolean => {
    switch (node.op) {
      case "always":
        return true;
      case "eq":
      case "in":
        return node.field !== field || !expectedMulti;
      case "has":
      case "any":
        return node.field !== field || expectedMulti;
      case "and":
      case "or":
        return node.rules.every(walk);
    }
  };
  return walk(condition);
}

export function analyzeCopyDependencies(
  definition: QuestionnaireV2,
  sourceQuestionIds: string[],
  destination: { serviceId: string; stepId?: string },
): CopyDependencyIssue[] {
  const orderedIds = orderSourceQuestionIds(definition, sourceQuestionIds);
  const validBefore = new Set(availableBeforeCopyDestination(definition, destination));
  const validTargetQuestions = availableBeforeCopyDestination(definition, destination)
    .map((id) => definition.questions.find((item) => item.id === id))
    .filter((item): item is QuestionDefinition => item !== undefined);

  const issues: CopyDependencyIssue[] = [];
  const placedInBatchSoFar = new Set<string>();

  for (const sourceId of orderedIds) {
    const question = definition.questions.find((item) => item.id === sourceId);
    const placement = findPlacementForQuestion(definition, sourceId);
    if (!question) continue;

    const seenForQuestion = new Set<string>();
    if (placement) {
      for (const refId of conditionFields(placement.visibleWhen)) {
        const key = `visibleWhen:${refId}`;
        if (seenForQuestion.has(key)) continue;
        seenForQuestion.add(key);
        if (validBefore.has(refId) || placedInBatchSoFar.has(refId)) continue;
        const refQuestion = definition.questions.find((item) => item.id === refId);
        const refOwner = questionOwner(definition, refId);
        issues.push({
          dependentQuestionId: sourceId,
          dependentLabel: question.label,
          targetKind: "visibleWhen",
          referencedQuestionId: refId,
          referencedLabel: refQuestion?.label ?? null,
          referencedServiceId: refOwner?.serviceId ?? null,
          canIncludePrerequisite: Boolean(refOwner && !refOwner.shared),
          validTargetQuestions,
        });
      }
    }

    if (question.notice) {
      for (const refId of conditionFields(question.notice.when)) {
        const key = `notice:${refId}`;
        if (seenForQuestion.has(key)) continue;
        seenForQuestion.add(key);
        if (refId === sourceId || validBefore.has(refId) || placedInBatchSoFar.has(refId)) continue;
        const refQuestion = definition.questions.find((item) => item.id === refId);
        const refOwner = questionOwner(definition, refId);
        issues.push({
          dependentQuestionId: sourceId,
          dependentLabel: question.label,
          targetKind: "notice",
          referencedQuestionId: refId,
          referencedLabel: refQuestion?.label ?? null,
          referencedServiceId: refOwner?.serviceId ?? null,
          canIncludePrerequisite: Boolean(refOwner && !refOwner.shared),
          validTargetQuestions,
        });
      }
    }

    placedInBatchSoFar.add(sourceId);
  }

  return issues;
}

function buildFinalConditionRemaps(
  definition: QuestionnaireV2,
  issues: CopyDependencyIssue[],
  destination: { serviceId: string; stepId?: string },
  fieldMap: Map<string, string>,
  valueMaps: Map<string, Map<string, string>>,
  resolution?: CopyResolution,
): { ok: true; removeFields: Set<string> } | { ok: false; remaining: CopyDependencyIssue[] } {
  const validBefore = new Set(availableBeforeCopyDestination(definition, destination));
  const clearAllUnresolved =
    resolution?.mode === "clear_unresolved" ||
    (resolution?.mode === "explicit" && resolution.clearUnresolved === true);
  const explicitMap = resolution?.mode === "explicit" ? resolution.fieldRemap : undefined;
  const removeFields = new Set<string>();
  const remaining: CopyDependencyIssue[] = [];

  for (const issue of issues) {
    const refId = issue.referencedQuestionId;
    if (explicitMap && Object.prototype.hasOwnProperty.call(explicitMap, refId)) {
      const mapping = explicitMap[refId];
      if (mapping === null) {
        removeFields.add(refId);
        continue;
      }
      if (mapping) {
        const target = definition.questions.find((q) => q.id === mapping.targetQuestionId);
        const dependentPlacement = findPlacementForQuestion(definition, issue.dependentQuestionId);
        const dependentQuestion = definition.questions.find((q) => q.id === issue.dependentQuestionId);
        const cond =
          issue.targetKind === "visibleWhen" ? dependentPlacement?.visibleWhen : dependentQuestion?.notice?.when;
        if (target && validBefore.has(target.id) && (!cond || conditionOperatorsCompatible(target, cond, refId))) {
          fieldMap.set(refId, target.id);
          if (mapping.valueMap) {
            valueMaps.set(refId, new Map(Object.entries(mapping.valueMap)));
          }
          continue;
        }
      }
      remaining.push(issue);
      continue;
    }

    if (clearAllUnresolved) {
      removeFields.add(refId);
      continue;
    }

    remaining.push(issue);
  }

  if (remaining.length > 0) return { ok: false, remaining };
  return { ok: true, removeFields };
}

export function tryCopyQuestionsToStep(
  definition: QuestionnaireV2,
  sourceQuestionIds: string[],
  destination: { serviceId: string; stepId: string },
  options?: { copyRules?: boolean; resolution?: CopyResolution },
):
  | { kind: "ok"; definition: QuestionnaireV2; questions: QuestionDefinition[] }
  | { kind: "unresolved"; issues: CopyDependencyIssue[] }
  | { kind: "invalid" } {
  if (sourceQuestionIds.length === 0) return { kind: "invalid" };
  const destFlowCheck = definition.flows.find((item) => item.serviceId === destination.serviceId);
  const destStepCheck = destFlowCheck?.steps.find((item) => item.stepId === destination.stepId);
  if (!destFlowCheck || !destStepCheck) return { kind: "invalid" };

  const includePrereqs =
    options?.resolution?.mode === "include_prerequisites" ||
    (options?.resolution?.mode === "explicit" && options.resolution.includePrerequisites === true);
  const orderedIds = includePrereqs
    ? expandPrerequisiteIds(definition, sourceQuestionIds, destination)
    : orderSourceQuestionIds(definition, sourceQuestionIds);

  const issues = analyzeCopyDependencies(definition, orderedIds, destination);
  const fieldMap = new Map<string, string>();
  const valueMaps = new Map<string, Map<string, string>>();
  const resolutionResult = buildFinalConditionRemaps(
    definition,
    issues,
    destination,
    fieldMap,
    valueMaps,
    options?.resolution,
  );
  if (!resolutionResult.ok) {
    return { kind: "unresolved", issues: resolutionResult.remaining };
  }

  const next = structuredClone(definition);
  const flow = next.flows.find((item) => item.serviceId === destination.serviceId);
  const step = flow?.steps.find((item) => item.stepId === destination.stepId);
  if (!flow || !step) return { kind: "invalid" };

  const copiedQuestions: QuestionDefinition[] = [];
  const sourceRecords: { sourceId: string; newQuestion: QuestionDefinition; sourceNoticeWhen?: Condition }[] = [];
  const originalPlacements = new Map<string, QuestionPlacement>();
  for (const f of definition.flows) {
    for (const s of f.steps) {
      for (const p of s.questions) {
        if (orderedIds.includes(p.questionId)) {
          originalPlacements.set(p.questionId, p);
        }
      }
    }
  }

  for (const sourceId of orderedIds) {
    const source = definition.questions.find((question) => question.id === sourceId);
    if (!source) continue;
    const { question, optionMap } = cloneQuestionWithNewIds(source);
    next.questions.push(question);
    copiedQuestions.push(question);
    fieldMap.set(sourceId, question.id);
    if (optionMap.size > 0) valueMaps.set(sourceId, optionMap);
    sourceRecords.push({
      sourceId,
      newQuestion: question,
      sourceNoticeWhen: source.notice ? structuredClone(source.notice.when) : undefined,
    });
  }

  const { removeFields } = resolutionResult;
  for (const { sourceId, newQuestion, sourceNoticeWhen } of sourceRecords) {
    const originalPlacement = originalPlacements.get(sourceId);
    const remappedVisible = originalPlacement
      ? remapCondition(structuredClone(originalPlacement.visibleWhen), fieldMap, valueMaps)
      : ({ op: "always" } as const);
    const visibleWhen = removeFields.size > 0 ? stripConditionRefs(remappedVisible, removeFields) : remappedVisible;
    step.questions.push({ questionId: newQuestion.id, visibleWhen });

    if (newQuestion.notice && sourceNoticeWhen) {
      const remappedNotice = remapCondition(sourceNoticeWhen, fieldMap, valueMaps);
      newQuestion.notice = { ...newQuestion.notice, when: remappedNotice };
      if (removeFields.size > 0) cleanupNoticeAfterStrip(newQuestion, removeFields);
    }
  }

  if (options?.copyRules) {
    const sourceServices = new Set<string>();
    for (const sourceId of orderedIds) {
      const owner = questionOwner(definition, sourceId);
      if (owner?.serviceId) sourceServices.add(owner.serviceId);
    }
    for (const sourceServiceId of sourceServices) {
      const copied = remapRules(
        estimateRulesOf(definition),
        sourceServiceId,
        fieldMap,
        valueMaps,
        destination.serviceId,
      );
      next.estimateRules = [...estimateRulesOf(next), ...copied];
    }
  }

  return { kind: "ok", definition: next, questions: copiedQuestions };
}

export function copyQuestionsToStep(
  definition: QuestionnaireV2,
  sourceQuestionIds: string[],
  destination: { serviceId: string; stepId: string },
  options?: { copyRules?: boolean; resolution?: CopyResolution },
): { definition: QuestionnaireV2; questions: QuestionDefinition[] } | null {
  const result = tryCopyQuestionsToStep(definition, sourceQuestionIds, destination, options);
  return result.kind === "ok" ? { definition: result.definition, questions: result.questions } : null;
}

export function copyQuestionToStep(
  definition: QuestionnaireV2,
  sourceQuestionId: string,
  destination: { serviceId: string; stepId: string },
  options?: { copyRules?: boolean; resolution?: CopyResolution },
): { definition: QuestionnaireV2; question: QuestionDefinition } | null {
  const result = copyQuestionsToStep(definition, [sourceQuestionId], destination, options);
  if (!result || result.questions.length === 0) return null;
  return { definition: result.definition, question: result.questions[0]! };
}

export function tryDuplicateStep(
  definition: QuestionnaireV2,
  source: { serviceId: string; stepId: string },
  destinationServiceId: string,
  options?: { copyRules?: boolean; resolution?: CopyResolution },
):
  | { kind: "ok"; definition: QuestionnaireV2; stepId: string }
  | { kind: "unresolved"; issues: CopyDependencyIssue[] }
  | { kind: "invalid" } {
  const flow = definition.flows.find((item) => item.serviceId === source.serviceId);
  const placement = flow?.steps.find((item) => item.stepId === source.stepId);
  const step = definition.steps.find((item) => item.id === source.stepId);
  const dest = definition.flows.find((item) => item.serviceId === destinationServiceId);
  if (!flow || !placement || !step || step.role !== "middle" || !dest) return { kind: "invalid" };

  const sourceIds = placement.questions.map((item) => item.questionId);
  const includePrereqs =
    options?.resolution?.mode === "include_prerequisites" ||
    (options?.resolution?.mode === "explicit" && options.resolution.includePrerequisites === true);
  const orderedIds = includePrereqs
    ? expandPrerequisiteIds(definition, sourceIds, { serviceId: destinationServiceId })
    : sourceIds;

  const issues = analyzeCopyDependencies(definition, orderedIds, { serviceId: destinationServiceId });
  const fieldMap = new Map<string, string>();
  const valueMaps = new Map<string, Map<string, string>>();
  const resolutionResult = buildFinalConditionRemaps(
    definition,
    issues,
    { serviceId: destinationServiceId },
    fieldMap,
    valueMaps,
    options?.resolution,
  );
  if (!resolutionResult.ok) {
    return { kind: "unresolved", issues: resolutionResult.remaining };
  }

  const next = structuredClone(definition);
  const destFlow = next.flows.find((item) => item.serviceId === destinationServiceId);
  if (!destFlow) return { kind: "invalid" };
  const stepId = createStepId();
  next.steps.push({
    id: stepId,
    title: {
      en: source.serviceId === destinationServiceId ? `Copy of ${step.title.en}` : step.title.en,
      ar: source.serviceId === destinationServiceId ? `نسخة من ${step.title.ar}` : step.title.ar,
    },
    role: "middle",
  });

  const placementMap = new Map<string, QuestionPlacement>();
  for (const item of placement.questions) placementMap.set(item.questionId, item);
  for (const extraId of orderedIds) {
    if (!placementMap.has(extraId)) {
      const p = findPlacementForQuestion(definition, extraId);
      if (p) placementMap.set(extraId, p);
    }
  }

  const copiedRecords: { sourceId: string; question: QuestionDefinition; sourceNoticeWhen?: Condition; sourceVisible: Condition }[] = [];
  for (const sourceId of orderedIds) {
    const sourceQuestion = definition.questions.find((question) => question.id === sourceId);
    if (!sourceQuestion) continue;
    const { question, optionMap } = cloneQuestionWithNewIds(sourceQuestion);
    next.questions.push(question);
    fieldMap.set(sourceId, question.id);
    if (optionMap.size > 0) valueMaps.set(sourceId, optionMap);
    copiedRecords.push({
      sourceId,
      question,
      sourceNoticeWhen: sourceQuestion.notice ? structuredClone(sourceQuestion.notice.when) : undefined,
      sourceVisible: structuredClone(placementMap.get(sourceId)?.visibleWhen ?? { op: "always" }),
    });
  }

  const { removeFields } = resolutionResult;
  const questions: QuestionPlacement[] = [];
  for (const { question, sourceNoticeWhen, sourceVisible } of copiedRecords) {
    const remappedVisible = remapCondition(sourceVisible, fieldMap, valueMaps);
    const visibleWhen = removeFields.size > 0 ? stripConditionRefs(remappedVisible, removeFields) : remappedVisible;
    questions.push({ questionId: question.id, visibleWhen });
    if (question.notice && sourceNoticeWhen) {
      const remappedNotice = remapCondition(sourceNoticeWhen, fieldMap, valueMaps);
      question.notice = { ...question.notice, when: remappedNotice };
      if (removeFields.size > 0) cleanupNoticeAfterStrip(question, removeFields);
    }
  }
  destFlow.steps.push({ stepId, questions });

  if (options?.copyRules !== false) {
    next.estimateRules = [
      ...estimateRulesOf(next),
      ...remapRules(estimateRulesOf(definition), source.serviceId, fieldMap, valueMaps, destinationServiceId),
    ];
  }
  if (definition.systemBindings.companyNameQuestionId[source.serviceId]) {
    const company = definition.systemBindings.companyNameQuestionId[source.serviceId];
    if (company && fieldMap.has(company) && !next.systemBindings.companyNameQuestionId[destinationServiceId]) {
      next.systemBindings.companyNameQuestionId[destinationServiceId] = fieldMap.get(company)!;
    }
  }
  return { kind: "ok", definition: next, stepId };
}

export function duplicateStep(
  definition: QuestionnaireV2,
  source: { serviceId: string; stepId: string },
  destinationServiceId: string,
  options?: { copyRules?: boolean; resolution?: CopyResolution },
): QuestionnaireV2 | null {
  const result = tryDuplicateStep(definition, source, destinationServiceId, options);
  return result.kind === "ok" ? result.definition : null;
}

export function duplicateService(
  definition: QuestionnaireV2,
  sourceId: string,
  options?: { reservedSlugs?: Iterable<string> },
): QuestionnaireV2 | null {
  const source = definition.services.find((type) => type.id === sourceId);
  const flow = definition.flows.find((item) => item.serviceId === sourceId);
  if (!source || !flow) return null;
  const next = structuredClone(definition);
  const typeId = createTypeId();
  const fieldMap = new Map<string, string>();
  const valueMaps = new Map<string, Map<string, string>>();
  valueMaps.set(definition.systemBindings.serviceQuestionId, new Map([[sourceId, typeId]]));
  const copiedQuestions: { question: QuestionDefinition; sourceNoticeWhen?: Condition }[] = [];

  const copiedSteps: StepPlacement[] = flow.steps.map((placement) => {
    const original = definition.steps.find((step) => step.id === placement.stepId);
    const stepId = createStepId();
    next.steps.push({
      id: stepId,
      title: original?.title ?? { en: "Step", ar: "خطوة" },
      role: "middle",
    });
    return {
      stepId,
      questions: placement.questions.map((item) => {
        const already = fieldMap.get(item.questionId);
        if (already) return { questionId: already, visibleWhen: item.visibleWhen };
        const sourceQuestion = definition.questions.find((question) => question.id === item.questionId);
        if (!sourceQuestion) return { ...item };
        const { question, optionMap } = cloneQuestionWithNewIds(sourceQuestion);
        next.questions.push(question);
        fieldMap.set(item.questionId, question.id);
        if (optionMap.size > 0) valueMaps.set(item.questionId, optionMap);
        copiedQuestions.push({
          question,
          sourceNoticeWhen: sourceQuestion.notice ? structuredClone(sourceQuestion.notice.when) : undefined,
        });
        return { questionId: question.id, visibleWhen: item.visibleWhen };
      }),
    };
  });

  for (const { question, sourceNoticeWhen } of copiedQuestions) {
    if (question.notice && sourceNoticeWhen) {
      question.notice = {
        ...question.notice,
        when: remapCondition(sourceNoticeWhen, fieldMap, valueMaps),
      };
    }
  }

  const usedSlugs = new Set<string>([
    ...next.services.map((type) => type.slug).filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
    ...(options?.reservedSlugs ?? []),
  ]);
  const copyLabelEn = `Copy of ${source.label.en}`;
  next.services.push({
    id: typeId,
    slug: slugifyServiceName(copyLabelEn, usedSlugs),
    label: { en: copyLabelEn, ar: `نسخة من ${source.label.ar}` },
    description: structuredClone(source.description),
    active: false,
    order: Math.max(0, ...definition.services.map((type) => type.order)) + 1,
  });
  next.flows.push({
    serviceId: typeId,
    steps: copiedSteps.map((placement) => ({
      ...placement,
      questions: placement.questions.map((item) => ({
        ...item,
        visibleWhen: remapCondition(item.visibleWhen, fieldMap, valueMaps),
      })),
    })),
  });

  const company = definition.systemBindings.companyNameQuestionId[sourceId];
  if (company) next.systemBindings.companyNameQuestionId[typeId] = fieldMap.get(company) ?? company;
  next.estimateRules = [...estimateRulesOf(next), ...remapRules(estimateRulesOf(definition), sourceId, fieldMap, valueMaps, typeId)];
  return next;
}

export type RemovalImpact = {
  conditions: { questionId: string; label: string }[];
  noticeConditions: { questionId: string; label: string }[];
  rules: EstimateRule[];
  companyBindings: string[];
  protected: boolean;
  blockedReason: "system_field" | "company_binding" | null;
};

export function removalImpact(definition: QuestionnaireV2, questionId: string): RemovalImpact {
  const systemIds = new Set([
    definition.systemBindings.serviceQuestionId,
    definition.systemBindings.contactNameQuestionId,
    definition.systemBindings.contactEmailQuestionId,
  ]);
  const companyBindings = Object.entries(definition.systemBindings.companyNameQuestionId)
    .filter(([, id]) => id === questionId)
    .map(([serviceId]) => serviceId);
  const blockedReason = systemIds.has(questionId)
    ? ("system_field" as const)
    : companyBindings.length > 0
      ? ("company_binding" as const)
      : null;

  const conditions: { questionId: string; label: string }[] = [];
  const noticeConditions: { questionId: string; label: string }[] = [];
  const seenCombined = new Set<string>();
  const targetField = new Set([questionId]);

  for (const step of [
    ...definition.sharedLayout.initial,
    ...definition.sharedLayout.terminal,
    ...definition.flows.flatMap((flow) => flow.steps),
  ]) {
    for (const item of step.questions) {
      if (item.questionId === questionId) continue;
      if (conditionMentionsAnyField(item.visibleWhen, targetField)) {
        const question = definition.questions.find((candidate) => candidate.id === item.questionId);
        const label = question?.label.en ?? item.questionId;
        if (!seenCombined.has(item.questionId)) {
          seenCombined.add(item.questionId);
          conditions.push({ questionId: item.questionId, label });
        }
      }
    }
  }

  for (const question of definition.questions) {
    if (question.id === questionId || !question.notice) continue;
    if (conditionMentionsAnyField(question.notice.when, targetField)) {
      const label = question.label.en || question.id;
      noticeConditions.push({ questionId: question.id, label });
      if (!seenCombined.has(question.id)) {
        seenCombined.add(question.id);
        conditions.push({ questionId: question.id, label });
      }
    }
  }

  return {
    conditions,
    noticeConditions,
    rules: estimateRulesOf(definition).filter((rule) => rule.questionId === questionId),
    companyBindings,
    protected: blockedReason !== null,
    blockedReason,
  };
}

export function removeQuestionFromDraft(
  definition: QuestionnaireV2,
  questionId: string,
  resolution: { clearConditions: boolean; removeRules: boolean; clearCompanyBindings: boolean },
): QuestionnaireV2 | null {
  const impact = removalImpact(definition, questionId);
  if (impact.protected) return null;
  if (impact.conditions.length > 0 && !resolution.clearConditions) return null;
  if (impact.rules.length > 0 && !resolution.removeRules) return null;
  if (impact.companyBindings.length > 0 && !resolution.clearCompanyBindings) return null;

  const next = structuredClone(definition);
  next.questions = next.questions.filter((question) => question.id !== questionId);
  if (resolution.clearConditions) {
    const removeSet = new Set([questionId]);
    for (const q of next.questions) cleanupNoticeAfterStrip(q, removeSet);
  }
  const strip = (steps: StepPlacement[]) =>
    steps.map((step) => ({
      ...step,
      questions: step.questions
        .filter((item) => item.questionId !== questionId)
        .map((item) => ({
          ...item,
          visibleWhen: resolution.clearConditions ? stripConditionField(item.visibleWhen, questionId) : item.visibleWhen,
        })),
    }));
  next.sharedLayout.initial = strip(next.sharedLayout.initial);
  next.sharedLayout.terminal = strip(next.sharedLayout.terminal);
  next.flows = next.flows.map((flow) => ({ ...flow, steps: strip(flow.steps) }));
  if (resolution.removeRules) {
    next.estimateRules = estimateRulesOf(next).filter((rule) => rule.questionId !== questionId);
  }
  if (resolution.clearCompanyBindings) {
    for (const serviceId of impact.companyBindings) delete next.systemBindings.companyNameQuestionId[serviceId];
  }
  return next;
}

export type QuestionDeactivationImpact = {
  blocked: boolean;
  systemField: boolean;
  companyBindings: string[];
  conditions: { questionId: string; label: Localized }[];
  noticeConditions: { questionId: string; label: Localized }[];
  rules: EstimateRule[];
  reasons: string[];
};

export function questionDeactivationImpact(
  definition: QuestionnaireV2,
  questionId: string,
  locale: "en" | "ar" = "en",
): QuestionDeactivationImpact {
  const systemIds = new Set([
    definition.systemBindings.serviceQuestionId,
    definition.systemBindings.contactNameQuestionId,
    definition.systemBindings.contactEmailQuestionId,
  ]);
  const systemField = systemIds.has(questionId);

  const companyBindings = Object.entries(definition.systemBindings.companyNameQuestionId)
    .filter(([serviceId, id]) => id === questionId && definition.services.some((s) => s.id === serviceId && s.active))
    .map(([serviceId]) => serviceId);

  const conditions: { questionId: string; label: Localized }[] = [];
  const noticeConditions: { questionId: string; label: Localized }[] = [];
  const seenCombined = new Set<string>();
  const targetField = new Set([questionId]);

  for (const step of [
    ...definition.sharedLayout.initial,
    ...definition.sharedLayout.terminal,
    ...definition.flows.flatMap((flow) => flow.steps),
  ]) {
    for (const item of step.questions) {
      if (item.questionId === questionId) continue;
      const q = definition.questions.find((cand) => cand.id === item.questionId);
      if (q && q.active !== false && conditionMentionsAnyField(item.visibleWhen, targetField)) {
        if (!seenCombined.has(item.questionId)) {
          seenCombined.add(item.questionId);
          conditions.push({ questionId: item.questionId, label: q.label });
        }
      }
    }
  }

  for (const q of definition.questions) {
    if (q.id === questionId || q.active === false || !q.notice) continue;
    if (conditionMentionsAnyField(q.notice.when, targetField)) {
      noticeConditions.push({ questionId: q.id, label: q.label });
      if (!seenCombined.has(q.id)) {
        seenCombined.add(q.id);
        conditions.push({ questionId: q.id, label: q.label });
      }
    }
  }

  const rules = estimateRulesOf(definition).filter((r) => r.questionId === questionId);

  const reasons: string[] = [];
  if (systemField) {
    reasons.push(
      locale === "ar"
        ? "هذا سؤال نظامي محمي ولا يمكن تعطيله."
        : "This is a protected system question and cannot be deactivated.",
    );
  }

  if (companyBindings.length > 0) {
    const serviceNames = companyBindings
      .map((sid) => {
        const s = definition.services.find((svc) => svc.id === sid);
        return s ? (s.label[locale] || s.label.en) : sid;
      })
      .join(", ");
    reasons.push(
      locale === "ar"
        ? `مرتبط كسؤال لاسم الشركة للخدمات التالية: ${serviceNames}. يرجى تغيير هذا الضبط أولاً.`
        : `Bound as the company name question for service(s): ${serviceNames}. Reassign this service setting first.`,
    );
  }

  if (conditions.length > 0) {
    const names = conditions.map((c) => (c.label[locale] || c.label.en) || c.questionId).join(", ");
    reasons.push(
      locale === "ar"
        ? `مستخدم في شرط ظهور الأسئلة التالية: ${names}. يجب إزالة هذا الشرط أولاً.`
        : `Referenced by the visibility condition of: ${names}. Update or remove these conditions first.`,
    );
  }

  if (noticeConditions.length > 0) {
    const names = noticeConditions.map((c) => (c.label[locale] || c.label.en) || c.questionId).join(", ");
    reasons.push(
      locale === "ar"
        ? `مستخدم في الإشعار الشرطي للأسئلة التالية: ${names}. يجب تعديل هذه الإشعارات أولاً.`
        : `Referenced by the conditional notice of: ${names}. Update or remove these notices first.`,
    );
  }

  if (rules.length > 0) {
    reasons.push(
      locale === "ar"
        ? `مستخدم في ${rules.length} من قواعد التقدير. يجب حذف أو تعديل هذه القواعد أولاً.`
        : `Referenced by ${rules.length} estimate rule(s). Remove or update these rules first.`,
    );
  }

  const blocked =
    systemField ||
    companyBindings.length > 0 ||
    conditions.length > 0 ||
    noticeConditions.length > 0 ||
    rules.length > 0;

  return {
    blocked,
    systemField,
    companyBindings,
    conditions,
    noticeConditions,
    rules,
    reasons,
  };
}

export function deactivateQuestionInDraft(
  definition: QuestionnaireV2,
  questionId: string,
): QuestionnaireV2 | null {
  const impact = questionDeactivationImpact(definition, questionId);
  if (impact.blocked) return null;

  const next = structuredClone(definition);
  const q = next.questions.find((item) => item.id === questionId);
  if (!q) return null;
  q.active = false;
  return next;
}

export function questionReactivationImpact(
  definition: QuestionnaireV2,
  questionId: string,
  locale: "en" | "ar" = "en",
): { blocked: boolean; reasons: string[] } {
  const target = definition.questions.find((q) => q.id === questionId);
  if (!target) return { blocked: true, reasons: ["Question not found"] };

  const reasons: string[] = [];
  const questionsMap = new Map(definition.questions.map((q) => [q.id, q]));
  const inactivePrereqs = new Set<string>();

  for (const step of [
    ...definition.sharedLayout.initial,
    ...definition.sharedLayout.terminal,
    ...definition.flows.flatMap((flow) => flow.steps),
  ]) {
    const p = step.questions.find((item) => item.questionId === questionId);
    if (!p) continue;
    for (const field of conditionFields(p.visibleWhen)) {
      const prereq = questionsMap.get(field);
      if (prereq && prereq.active === false) {
        inactivePrereqs.add((prereq.label[locale] || prereq.label.en) || field);
      }
    }
  }

  if (target.notice) {
    for (const field of conditionFields(target.notice.when)) {
      if (field === questionId) continue;
      const prereq = questionsMap.get(field);
      if (prereq && prereq.active === false) {
        inactivePrereqs.add((prereq.label[locale] || prereq.label.en) || field);
      }
    }
  }

  if (inactivePrereqs.size > 0) {
    const names = [...inactivePrereqs].join(", ");
    reasons.push(
      locale === "ar"
        ? `لا يمكن إعادة تفعيل السؤال لأنه يعتمد على سؤال معطل: ${names}. يرجى تفعيل السؤال المسبق أولاً.`
        : `Cannot reactivate because it depends on inactive question: ${names}. Reactivate the prerequisite question first.`,
    );
  }

  return {
    blocked: reasons.length > 0,
    reasons,
  };
}

export function reactivateQuestionInDraft(
  definition: QuestionnaireV2,
  questionId: string,
): QuestionnaireV2 | null {
  const impact = questionReactivationImpact(definition, questionId);
  if (impact.blocked) return null;

  const next = structuredClone(definition);
  const q = next.questions.find((item) => item.id === questionId);
  if (!q) return null;
  q.active = true;
  return next;
}

export type StepRemovalImpact = {
  found: boolean;
  questionIds: string[];
  blockedQuestions: {
    questionId: string;
    label: string;
    reason: "system_field" | "company_binding";
    boundServiceIds: string[];
  }[];
  externalConditions: { questionId: string; label: string }[];
  rules: EstimateRule[];
};

export function stepRemovalImpact(definition: QuestionnaireV2, serviceId: string, stepId: string): StepRemovalImpact {
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  const placement = flow?.steps.find((item) => item.stepId === stepId);
  const step = definition.steps.find((item) => item.id === stepId);
  if (!flow || !placement || !step || step.role !== "middle") {
    return { found: false, questionIds: [], blockedQuestions: [], externalConditions: [], rules: [] };
  }
  const questionIds = placement.questions.map((item) => item.questionId);
  const stepQSet = new Set(questionIds);
  const blockedQuestions: StepRemovalImpact["blockedQuestions"] = [];
  const externalConditionsMap = new Map<string, { questionId: string; label: string }>();
  const ruleIds = new Set<string>();
  const rules: EstimateRule[] = [];

  for (const qId of questionIds) {
    const q = definition.questions.find((item) => item.id === qId);
    const impact = removalImpact(definition, qId);
    if (impact.blockedReason) {
      blockedQuestions.push({
        questionId: qId,
        label: q?.label.en ?? qId,
        reason: impact.blockedReason,
        boundServiceIds: impact.companyBindings,
      });
    }
    for (const cond of impact.conditions) {
      if (!stepQSet.has(cond.questionId) && !externalConditionsMap.has(cond.questionId)) {
        externalConditionsMap.set(cond.questionId, cond);
      }
    }
    for (const rule of impact.rules) {
      if (!ruleIds.has(rule.id)) {
        ruleIds.add(rule.id);
        rules.push(rule);
      }
    }
  }

  return {
    found: true,
    questionIds,
    blockedQuestions,
    externalConditions: [...externalConditionsMap.values()],
    rules,
  };
}

export function removeStepFromDraft(
  definition: QuestionnaireV2,
  serviceId: string,
  stepId: string,
  mode: { kind: "remove-questions"; clearDependencies: boolean } | { kind: "move-questions"; targetStepId: string },
): QuestionnaireV2 | null {
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  const placement = flow?.steps.find((item) => item.stepId === stepId);
  const step = definition.steps.find((item) => item.id === stepId);
  if (!flow || !placement || !step || step.role !== "middle") return null;

  let next = structuredClone(definition);
  const nextFlow = next.flows.find((item) => item.serviceId === serviceId);
  if (!nextFlow) return null;

  if (mode.kind === "move-questions") {
    const target = nextFlow.steps.find((item) => item.stepId === mode.targetStepId);
    if (!target || mode.targetStepId === stepId) return null;
    target.questions.push(...placement.questions);
  } else {
    for (const item of placement.questions) {
      const removed = removeQuestionFromDraft(next, item.questionId, {
        clearConditions: mode.clearDependencies,
        removeRules: mode.clearDependencies,
        clearCompanyBindings: mode.clearDependencies,
      });
      if (!removed) return null;
      next = removed;
    }
  }

  const refreshed = next.flows.find((item) => item.serviceId === serviceId);
  if (!refreshed) return null;
  refreshed.steps = refreshed.steps.filter((item) => item.stepId !== stepId);
  const stillUsed = next.flows.some((item) => item.steps.some((entry) => entry.stepId === stepId));
  if (!stillUsed) next.steps = next.steps.filter((item) => item.id !== stepId);
  return next;
}

export type ServiceRemovalImpact = {
  found: boolean;
  ownedStepIds: string[];
  ownedQuestionIds: string[];
  externalConditions: { questionId: string; ownerScope: string; label: string }[];
  externalRules: EstimateRule[];
  ownRules: EstimateRule[];
  externalCompanyBindings: string[];
  blockedReasons: ("not_found" | "shared_system_question_in_service")[];
  protectedQuestionIds: string[];
};

export function serviceRemovalImpact(definition: QuestionnaireV2, serviceId: string): ServiceRemovalImpact {
  const service = definition.services.find((item) => item.id === serviceId);
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  if (!service || !flow) {
    return {
      found: false,
      ownedStepIds: [],
      ownedQuestionIds: [],
      externalConditions: [],
      externalRules: [],
      ownRules: [],
      externalCompanyBindings: [],
      blockedReasons: ["not_found"],
      protectedQuestionIds: [],
    };
  }

  const systemIds = new Set([
    definition.systemBindings.serviceQuestionId,
    definition.systemBindings.contactNameQuestionId,
    definition.systemBindings.contactEmailQuestionId,
  ]);
  const sharedIds = sharedLayoutIds(definition);
  const otherStepIds = new Set([
    ...definition.sharedLayout.initial.map((s) => s.stepId),
    ...definition.sharedLayout.terminal.map((s) => s.stepId),
    ...definition.flows.filter((f) => f.serviceId !== serviceId).flatMap((f) => f.steps.map((s) => s.stepId)),
  ]);
  const otherQuestionIds = new Set([
    ...sharedIds,
    ...definition.flows
      .filter((f) => f.serviceId !== serviceId)
      .flatMap((f) => f.steps.flatMap((s) => s.questions.map((q) => q.questionId))),
  ]);

  const ownedStepIds: string[] = [];
  const ownedQuestionIds: string[] = [];
  const protectedQuestionIds: string[] = [];

  for (const stepPlacement of flow.steps) {
    const step = definition.steps.find((candidate) => candidate.id === stepPlacement.stepId);
    if (step?.role === "middle" && !otherStepIds.has(stepPlacement.stepId)) {
      ownedStepIds.push(stepPlacement.stepId);
    }
    for (const item of stepPlacement.questions) {
      if (systemIds.has(item.questionId)) {
        protectedQuestionIds.push(item.questionId);
      } else if (!otherQuestionIds.has(item.questionId) && !ownedQuestionIds.includes(item.questionId)) {
        ownedQuestionIds.push(item.questionId);
      }
    }
  }

  const blockedReasons: ServiceRemovalImpact["blockedReasons"] =
    protectedQuestionIds.length > 0 ? ["shared_system_question_in_service"] : [];

  const removeQSet = new Set(ownedQuestionIds);
  const serviceQuestionId = definition.systemBindings.serviceQuestionId;
  const externalConditions: ServiceRemovalImpact["externalConditions"] = [];
  const seenExt = new Set<string>();

  const scanPlacementGroup = (steps: StepPlacement[], scope: string) => {
    for (const step of steps) {
      for (const item of step.questions) {
        if (removeQSet.has(item.questionId)) continue;
        if (
          conditionMentionsAnyField(item.visibleWhen, removeQSet) ||
          conditionMentionsService(item.visibleWhen, serviceQuestionId, serviceId)
        ) {
          if (!seenExt.has(item.questionId)) {
            seenExt.add(item.questionId);
            const q = definition.questions.find((candidate) => candidate.id === item.questionId);
            externalConditions.push({
              questionId: item.questionId,
              ownerScope: scope,
              label: q?.label.en ?? item.questionId,
            });
          }
        }
      }
    }
  };

  scanPlacementGroup(definition.sharedLayout.initial, "shared");
  scanPlacementGroup(definition.sharedLayout.terminal, "shared");
  for (const otherFlow of definition.flows) {
    if (otherFlow.serviceId === serviceId) continue;
    scanPlacementGroup(otherFlow.steps, otherFlow.serviceId);
  }

  for (const question of definition.questions) {
    if (removeQSet.has(question.id) || !question.notice) continue;
    if (
      conditionMentionsAnyField(question.notice.when, removeQSet) ||
      conditionMentionsService(question.notice.when, serviceQuestionId, serviceId)
    ) {
      if (!seenExt.has(question.id)) {
        seenExt.add(question.id);
        const owner = questionOwner(definition, question.id);
        externalConditions.push({
          questionId: question.id,
          ownerScope: owner?.shared ? "shared" : (owner?.serviceId ?? "shared"),
          label: question.label.en || question.id,
        });
      }
    }
  }

  const externalCompanyBindings = Object.entries(definition.systemBindings.companyNameQuestionId)
    .filter(([otherServiceId, qId]) => otherServiceId !== serviceId && removeQSet.has(qId))
    .map(([otherServiceId]) => otherServiceId);

  const allRules = estimateRulesOf(definition);
  const ownRules = allRules.filter((rule) => rule.serviceId === serviceId);
  const externalRules = allRules.filter(
    (rule) =>
      rule.serviceId !== serviceId &&
      (removeQSet.has(rule.questionId) || (rule.questionId === serviceQuestionId && rule.optionIds.includes(serviceId))),
  );

  return {
    found: true,
    ownedStepIds,
    ownedQuestionIds,
    externalConditions,
    externalRules,
    ownRules,
    externalCompanyBindings,
    blockedReasons,
    protectedQuestionIds,
  };
}

export function removeServiceFromDraft(
  definition: QuestionnaireV2,
  serviceId: string,
  clearDependencies: boolean,
): QuestionnaireV2 | null {
  const impact = serviceRemovalImpact(definition, serviceId);
  if (!impact.found || impact.blockedReasons.length > 0) return null;
  const hasExternal =
    impact.externalConditions.length > 0 ||
    impact.externalRules.length > 0 ||
    impact.externalCompanyBindings.length > 0;
  if (hasExternal && !clearDependencies) return null;

  const next = structuredClone(definition);
  const removeQSet = new Set(impact.ownedQuestionIds);
  const removeStepSet = new Set(impact.ownedStepIds);
  const serviceQuestionId = next.systemBindings.serviceQuestionId;
  const removedServiceRef = { serviceQuestionId, serviceId };

  next.questions = next.questions.filter((question) => !removeQSet.has(question.id));
  for (const question of next.questions) {
    cleanupNoticeAfterStrip(question, removeQSet, removedServiceRef);
  }

  const stripSteps = (steps: StepPlacement[]) =>
    steps.map((step) => ({
      ...step,
      questions: step.questions
        .filter((item) => !removeQSet.has(item.questionId))
        .map((item) => ({
          ...item,
          visibleWhen: stripConditionRefs(item.visibleWhen, removeQSet, removedServiceRef),
        })),
    }));

  next.sharedLayout.initial = stripSteps(next.sharedLayout.initial);
  next.sharedLayout.terminal = stripSteps(next.sharedLayout.terminal);
  next.flows = next.flows
    .filter((item) => item.serviceId !== serviceId)
    .map((item) => ({ ...item, steps: stripSteps(item.steps) }));

  next.steps = next.steps.filter((step) => !removeStepSet.has(step.id));
  next.services = next.services.filter((service) => service.id !== serviceId);
  delete next.systemBindings.companyNameQuestionId[serviceId];
  for (const otherServiceId of impact.externalCompanyBindings) {
    delete next.systemBindings.companyNameQuestionId[otherServiceId];
  }

  const prunedRules: EstimateRule[] = [];
  for (const rule of estimateRulesOf(next)) {
    if (rule.serviceId === serviceId) continue;
    if (removeQSet.has(rule.questionId)) continue;
    if (rule.questionId === serviceQuestionId && rule.optionIds.includes(serviceId)) {
      const remainingOptions = rule.optionIds.filter((opt) => opt !== serviceId);
      if (remainingOptions.length === 0) continue;
      prunedRules.push({ ...rule, optionIds: remainingOptions });
      continue;
    }
    prunedRules.push(rule);
  }
  next.estimateRules = prunedRules;
  return next;
}

export function addOwnedStep(definition: QuestionnaireV2, serviceId: string, title: { en: string; ar: string }): QuestionnaireV2 {
  const next = structuredClone(definition);
  const id = createStepId();
  next.steps.push({ id, title, role: "middle" });
  next.flows.find((flow) => flow.serviceId === serviceId)?.steps.push({ stepId: id, questions: [] });
  return next;
}

export function placeOwnedQuestion(
  definition: QuestionnaireV2,
  question: QuestionDefinition,
  placement: { scope: string; stepId: string; visibleWhen: Condition },
): QuestionnaireV2 {
  const next = structuredClone(definition);
  const index = next.questions.findIndex((item) => item.id === question.id);
  if (index === -1) next.questions.push(question);
  else next.questions[index] = question;

  const without = (steps: StepPlacement[]) =>
    steps.map((step) => ({ ...step, questions: step.questions.filter((item) => item.questionId !== question.id) }));
  next.sharedLayout.initial = without(next.sharedLayout.initial);
  next.sharedLayout.terminal = without(next.sharedLayout.terminal);
  next.flows = next.flows.map((flow) => ({ ...flow, steps: without(flow.steps) }));

  if (placement.scope === "initial") {
    const step = next.sharedLayout.initial.find((item) => item.stepId === placement.stepId);
    step?.questions.push({ questionId: question.id, visibleWhen: placement.visibleWhen });
  } else if (placement.scope === "terminal") {
    const step = next.sharedLayout.terminal.find((item) => item.stepId === placement.stepId);
    step?.questions.push({ questionId: question.id, visibleWhen: placement.visibleWhen });
  } else {
    const step = next.flows.find((flow) => flow.serviceId === placement.scope)?.steps.find((item) => item.stepId === placement.stepId);
    step?.questions.push({ questionId: question.id, visibleWhen: placement.visibleWhen });
  }
  return next;
}

export function serviceCompleteness(definition: QuestionnaireV2, serviceId: string) {
  const service = definition.services.find((item) => item.id === serviceId);
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  const issues: string[] = [];
  if (!service) return { steps: 0, questions: 0, issues: ["Missing service"] };
  const middleQuestions = flow?.steps.reduce((total, step) => total + step.questions.length, 0) ?? 0;
  if (!flow || flow.steps.length === 0 || middleQuestions === 0) issues.push("Needs steps and questions");
  if (!definition.systemBindings.companyNameQuestionId[serviceId]) issues.push("Needs a company name question");
  return {
    steps: flow?.steps.length ?? 0,
    questions: middleQuestions,
    issues,
  };
}

export function ensureFlow(definition: QuestionnaireV2, serviceId: string): FlowDefinition {
  const existing = definition.flows.find((flow) => flow.serviceId === serviceId);
  if (existing) return existing;
  return { serviceId, steps: [] };
}
