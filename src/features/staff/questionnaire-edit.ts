import type { Condition, Localized, QuestionType } from "../questionnaire/types.ts";
import { slugifyServiceName } from "../questionnaire/slugs.ts";
import {
  createOptionId,
  createQuestionId,
  createStepId,
  createTypeId,
  earlierQuestionsInStep,
  findVisibilityConditionIssues,
  type QuestionnaireV2,
  type QuestionDefinition,
  type StepPlacement,
  type VisibilityConditionIssue,
} from "../questionnaire/v2.ts";

export {
  earlierQuestionsInStep,
  findVisibilityConditionIssues,
  type VisibilityConditionIssue,
};

export type PlacementDraft = {
  scope: string;
  stepId: string;
  visibleWhen: Condition;
};

const CHOICE_TYPES = new Set<QuestionType>(["single_choice_cards", "single_choice", "multi_choice"]);

export function choiceType(type: QuestionType) {
  return CHOICE_TYPES.has(type);
}

export function readPlacements(definition: QuestionnaireV2, questionId: string): PlacementDraft[] {
  const found: PlacementDraft[] = [];
  const take = (steps: StepPlacement[], scope: string) => {
    for (const step of steps) {
      const item = step.questions.find((question) => question.questionId === questionId);
      if (item) found.push({ scope, stepId: step.stepId, visibleWhen: item.visibleWhen });
    }
  };
  take(definition.sharedLayout.initial, "initial");
  take(definition.sharedLayout.terminal, "terminal");
  for (const flow of definition.flows) take(flow.steps, flow.serviceId);
  return found;
}

function withoutQuestion(steps: StepPlacement[], questionId: string): StepPlacement[] {
  return steps.map((step) => ({
    ...step,
    questions: step.questions.filter((question) => question.questionId !== questionId),
  }));
}

function updateStepPlacement(
  steps: StepPlacement[],
  scope: string,
  targetPlacements: PlacementDraft[],
  questionId: string,
): StepPlacement[] {
  return steps.map((step) => {
    const targetPlacement = targetPlacements.find(
      (placement) => placement.scope === scope && placement.stepId === step.stepId,
    );

    if (targetPlacement) {
      const existingIndex = step.questions.findIndex((item) => item.questionId === questionId);
      if (existingIndex !== -1) {
        return {
          ...step,
          questions: step.questions
            .map((item, idx) =>
              idx === existingIndex
                ? { questionId, visibleWhen: structuredClone(targetPlacement.visibleWhen) }
                : item,
            )
            .filter((item, idx) => item.questionId !== questionId || idx === existingIndex),
        };
      }
      return {
        ...step,
        questions: [...step.questions, { questionId, visibleWhen: structuredClone(targetPlacement.visibleWhen) }],
      };
    }

    if (step.questions.some((item) => item.questionId === questionId)) {
      return {
        ...step,
        questions: step.questions.filter((item) => item.questionId !== questionId),
      };
    }

    return step;
  });
}

export function writePlacements(
  definition: QuestionnaireV2,
  question: QuestionDefinition,
  placements: PlacementDraft[],
): QuestionnaireV2 {
  // Middle questions are service-owned: keep at most one non-shared placement.
  const shared = placements.filter((place) => place.scope === "initial" || place.scope === "terminal");
  const middle = placements.filter((place) => place.scope !== "initial" && place.scope !== "terminal");
  const limited = shared.length > 0 ? shared.slice(0, 1) : middle.slice(0, 1);

  const next = structuredClone(definition);
  const index = next.questions.findIndex((item) => item.id === question.id);
  if (index === -1) next.questions.push(question);
  else next.questions[index] = question;

  next.sharedLayout.initial = updateStepPlacement(next.sharedLayout.initial, "initial", limited, question.id);
  next.sharedLayout.terminal = updateStepPlacement(next.sharedLayout.terminal, "terminal", limited, question.id);
  next.flows = next.flows.map((flow) => ({
    ...flow,
    steps: updateStepPlacement(flow.steps, flow.serviceId, limited, question.id),
  }));

  return next;
}

export function questionsInOrder(definition: QuestionnaireV2, scope: string, stepId: string) {
  const steps =
    scope === "initial"
      ? definition.sharedLayout.initial
      : scope === "terminal"
        ? definition.sharedLayout.terminal
        : (definition.flows.find((flow) => flow.serviceId === scope)?.steps ?? []);
  const step = steps.find((item) => item.stepId === stepId);
  if (!step) return [];
  return step.questions.flatMap((item) => {
    const question = definition.questions.find((candidate) => candidate.id === item.questionId);
    return question ? [question] : [];
  });
}

export function moveStep(definition: QuestionnaireV2, typeId: string, stepId: string, direction: -1 | 1): QuestionnaireV2 {
  const next = structuredClone(definition);
  const flow = next.flows.find((item) => item.serviceId === typeId);
  if (!flow) return definition;
  const index = flow.steps.findIndex((step) => step.stepId === stepId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= flow.steps.length) return definition;
  const [item] = flow.steps.splice(index, 1);
  if (!item) return definition;
  flow.steps.splice(target, 0, item);
  return next;
}

export function moveService(definition: QuestionnaireV2, typeId: string, direction: -1 | 1): QuestionnaireV2 {
  const next = structuredClone(definition);
  const sorted = [...next.services].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const index = sorted.findIndex((type) => type.id === typeId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= sorted.length) return definition;
  const [item] = sorted.splice(index, 1);
  if (!item) return definition;
  sorted.splice(target, 0, item);
  sorted.forEach((type, position) => {
    type.order = position;
  });
  next.services = sorted;
  return next;
}

export function setStepTypes(definition: QuestionnaireV2, stepId: string, typeIds: string[]): QuestionnaireV2 {
  const next = structuredClone(definition);
  const owner = typeIds[0];
  if (!owner) return definition;
  // Move an empty owned step to another service; refuse multi-service sharing.
  for (const flow of next.flows) {
    const index = flow.steps.findIndex((step) => step.stepId === stepId);
    if (flow.serviceId === owner) {
      if (index === -1) flow.steps.push({ stepId, questions: [] });
      continue;
    }
    if (index !== -1 && (flow.steps[index]?.questions.length ?? 0) === 0) flow.steps.splice(index, 1);
  }
  return next;
}

export function moveQuestion(
  definition: QuestionnaireV2,
  scope: string,
  stepId: string,
  questionId: string,
  direction: -1 | 1,
): QuestionnaireV2 {
  const next = structuredClone(definition);
  const steps =
    scope === "initial"
      ? next.sharedLayout.initial
      : scope === "terminal"
        ? next.sharedLayout.terminal
        : next.flows.find((flow) => flow.serviceId === scope)?.steps;
  const step = steps?.find((item) => item.stepId === stepId);
  if (!step) return definition;
  const index = step.questions.findIndex((item) => item.questionId === questionId);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= step.questions.length) return definition;
  const [item] = step.questions.splice(index, 1);
  if (!item) return definition;
  step.questions.splice(target, 0, item);
  return next;
}

export function addService(
  definition: QuestionnaireV2,
  label: Localized,
  description: Localized,
  options?: { slug?: string; reservedSlugs?: Iterable<string> },
): QuestionnaireV2 {
  const next = structuredClone(definition);
  const id = createTypeId();
  const usedSlugs = new Set<string>([
    ...next.services.map((type) => type.slug).filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
    ...(options?.reservedSlugs ?? []),
  ]);
  const slug = options?.slug !== undefined ? options.slug : slugifyServiceName(label.en, usedSlugs);
  next.services.push({
    id,
    slug,
    label,
    description,
    active: false,
    order: Math.max(0, ...definition.services.map((type) => type.order)) + 1,
  });
  const stepId = createStepId();
  const questionId = createQuestionId();
  next.steps.push({
    id: stepId,
    title: { en: "About your project", ar: "عن مشروعك" },
    role: "middle",
  });
  next.questions.push({
    id: questionId,
    type: "short_text",
    required: true,
    label: { en: "Company or project name", ar: "اسم الشركة أو المشروع" },
    eligibleForEstimateRules: false,
    active: true,
  });
  next.flows.push({
    serviceId: id,
    steps: [
      {
        stepId,
        questions: [{ questionId, visibleWhen: { op: "always" } }],
      },
    ],
  });
  next.systemBindings.companyNameQuestionId[id] = questionId;
  return next;
}

export function addMiddleStep(definition: QuestionnaireV2, title: Localized, typeIds: string[]): QuestionnaireV2 {
  const next = structuredClone(definition);
  // Service-owned steps: one step belongs to exactly one service.
  const typeId = typeIds[0];
  if (!typeId) return definition;
  const id = createStepId();
  next.steps.push({ id, title, role: "middle" });
  next.flows.find((flow) => flow.serviceId === typeId)?.steps.push({ stepId: id, questions: [] });
  return next;
}

export function deleteQuestion(definition: QuestionnaireV2, questionId: string): QuestionnaireV2 {
  const next = structuredClone(definition);
  next.questions = next.questions.filter((question) => question.id !== questionId);
  next.sharedLayout.initial = withoutQuestion(next.sharedLayout.initial, questionId);
  next.sharedLayout.terminal = withoutQuestion(next.sharedLayout.terminal, questionId);
  next.flows = next.flows.map((flow) => ({ ...flow, steps: withoutQuestion(flow.steps, questionId) }));
  for (const [typeId, bound] of Object.entries(next.systemBindings.companyNameQuestionId)) {
    if (bound === questionId) delete next.systemBindings.companyNameQuestionId[typeId];
  }
  return next;
}

export function stepQuestionCount(definition: QuestionnaireV2, stepId: string) {
  const groups = [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal, ...definition.flows.flatMap((flow) => flow.steps)];
  return groups.filter((step) => step.stepId === stepId).reduce((total, step) => total + step.questions.length, 0);
}

export function blankQuestion(): QuestionDefinition {
  return {
    id: createQuestionId(),
    type: "short_text",
    required: false,
    label: { en: "", ar: "" },
    eligibleForEstimateRules: false,
    active: true,
  };
}

export function conditionRuleCount(condition: Condition): number {
  if (condition.op === "always") return 0;
  if (condition.op === "and" || condition.op === "or") {
    return condition.rules.reduce((total, rule) => total + conditionRuleCount(rule), 0);
  }
  return 1;
}

export function conditionLabel(
  condition: Condition,
  names: Map<string, string>,
  values: Map<string, string> = new Map(),
  joiners: { and: string; or: string } = { and: "and", or: "or" },
): string {
  const name = (field: string) => names.get(field) ?? field;
  const answer = (field: string, value: string) => values.get(`${field}:${value}`) ?? value;
  switch (condition.op) {
    case "always":
      return "Always";
    case "eq":
    case "has":
      return `${name(condition.field)} = ${answer(condition.field, condition.value)}`;
    case "in":
    case "any":
      return `${name(condition.field)}: ${condition.values.map((value) => answer(condition.field, value)).join(", ")}`;
    case "and":
      return condition.rules.map((rule) => conditionLabel(rule, names, values, joiners)).join(` ${joiners.and} `);
    case "or":
      return condition.rules.map((rule) => conditionLabel(rule, names, values, joiners)).join(` ${joiners.or} `);
  }
}

export type ConditionRule = {
  field: string;
  op: "eq" | "in" | "has" | "any";
  value: string;
  values: string[];
};

export type ConditionBuilder =
  | { mode: "always" }
  | { mode: "all" | "any"; rules: ConditionRule[] };

export function protectedQuestionIds(definition: QuestionnaireV2) {
  const ids = new Set([
    definition.systemBindings.serviceQuestionId,
    definition.systemBindings.contactNameQuestionId,
    definition.systemBindings.contactEmailQuestionId,
  ]);
  for (const id of Object.values(definition.systemBindings.companyNameQuestionId)) ids.add(id);
  return ids;
}

export function conditionMentions(condition: Condition, field: string, value?: string): boolean {
  switch (condition.op) {
    case "always":
      return false;
    case "eq":
    case "has":
      return condition.field === field && (value === undefined || condition.value === value);
    case "in":
    case "any":
      return condition.field === field && (value === undefined || condition.values.includes(value));
    case "and":
    case "or":
      return condition.rules.some((rule) => conditionMentions(rule, field, value));
  }
}

function everyPlacement(definition: QuestionnaireV2) {
  return [
    ...definition.sharedLayout.initial,
    ...definition.sharedLayout.terminal,
    ...definition.flows.flatMap((flow) => flow.steps),
  ];
}

export function referencingQuestions(definition: QuestionnaireV2, field: string, value?: string) {
  const found = new Set<string>();
  for (const step of everyPlacement(definition)) {
    for (const item of step.questions) {
      if (conditionMentions(item.visibleWhen, field, value)) found.add(item.questionId);
    }
  }
  for (const question of definition.questions) {
    if (question.notice && conditionMentions(question.notice.when, field, value)) {
      found.add(question.id);
    }
  }
  return definition.questions.filter((question) => found.has(question.id));
}

function remapNoticeCondition(
  condition: Condition,
  fieldMap: Map<string, string>,
  valueMap: Map<string, string>,
): Condition {
  switch (condition.op) {
    case "always":
      return condition;
    case "eq":
    case "has": {
      const nextField = fieldMap.get(condition.field) ?? condition.field;
      const nextValue = fieldMap.has(condition.field) ? (valueMap.get(condition.value) ?? condition.value) : condition.value;
      return { ...condition, field: nextField, value: nextValue };
    }
    case "in":
    case "any": {
      const nextField = fieldMap.get(condition.field) ?? condition.field;
      const nextValues = fieldMap.has(condition.field)
        ? condition.values.map((value) => valueMap.get(value) ?? value)
        : condition.values;
      return { ...condition, field: nextField, values: nextValues };
    }
    case "and":
    case "or":
      return { ...condition, rules: condition.rules.map((rule) => remapNoticeCondition(rule, fieldMap, valueMap)) };
  }
}

export function duplicateQuestion(definition: QuestionnaireV2, questionId: string) {
  const source = definition.questions.find((question) => question.id === questionId);
  if (!source) return null;
  const copy = structuredClone(source);
  copy.id = createQuestionId();
  const valueRemap = new Map<string, string>();
  if (copy.options) {
    copy.options = copy.options.map((option) => ({ ...option, value: createOptionId() }));
    source.options?.forEach((option, index) => {
      valueRemap.set(option.value, copy.options?.[index]?.value ?? option.value);
    });
    if (copy.exclusive) copy.exclusive = copy.exclusive.map((value) => valueRemap.get(value) ?? value);
  }
  if (copy.notice) {
    copy.notice = {
      ...copy.notice,
      when: remapNoticeCondition(copy.notice.when, new Map([[questionId, copy.id]]), valueRemap),
    };
  }
  const placements = readPlacements(definition, questionId).map((place) => ({
    ...place,
    visibleWhen: structuredClone(place.visibleWhen),
  }));
  return { definition: writePlacements(definition, copy, placements), question: copy, placements };
}

export function journeyIds(definition: QuestionnaireV2, serviceId: string) {
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  return [...definition.sharedLayout.initial, ...(flow?.steps ?? []), ...definition.sharedLayout.terminal].flatMap((step) =>
    step.questions.map((question) => question.questionId),
  );
}

export function earlierQuestionIds(definition: QuestionnaireV2, scope: string, stepId: string, questionId: string) {
  const flows = scope === "initial" || scope === "terminal" ? definition.flows.map((flow) => flow.serviceId) : [scope];
  let shared: Set<string> | null = null;
  for (const typeId of flows) {
    const order = journeyIds(definition, typeId);
    const index = order.indexOf(questionId);
    const prior = new Set<string>();
    if (index >= 0) {
      order.slice(0, index).forEach((id) => prior.add(id));
    } else {
      const flow = definition.flows.find((item) => item.serviceId === typeId);
      const groups = [...definition.sharedLayout.initial, ...(flow?.steps ?? []), ...definition.sharedLayout.terminal];
      for (const step of groups) {
        step.questions.forEach((question) => prior.add(question.questionId));
        if (step.stepId === stepId) break;
      }
    }
    prior.delete(questionId);
    if (!shared) {
      shared = prior;
      continue;
    }
    const next = new Set<string>();
    for (const id of shared) if (prior.has(id)) next.add(id);
    shared = next;
  }
  return shared ?? new Set<string>();
}

export function readBuilder(condition: Condition): ConditionBuilder {
  if (condition.op === "always") return { mode: "always" };
  if (condition.op === "and" || condition.op === "or") {
    return {
      mode: condition.op === "and" ? "all" : "any",
      rules: condition.rules.flatMap((rule) => (rule.op === "eq" || rule.op === "in" || rule.op === "has" || rule.op === "any" ? [ruleToDraft(rule)] : [])),
    };
  }
  if (condition.op === "eq" || condition.op === "in" || condition.op === "has" || condition.op === "any") {
    return { mode: "all", rules: [ruleToDraft(condition)] };
  }
  return { mode: "always" };
}

function ruleToDraft(condition: Extract<Condition, { op: "eq" | "in" | "has" | "any" }>): ConditionRule {
  return {
    field: condition.field,
    op: condition.op,
    value: "value" in condition ? condition.value : "",
    values: "values" in condition ? condition.values : [],
  };
}

export function writeBuilder(builder: ConditionBuilder): Condition {
  if (builder.mode === "always" || builder.rules.length === 0) return { op: "always" };
  const rules = builder.rules.map((rule) =>
    rule.op === "eq" || rule.op === "has"
      ? { op: rule.op, field: rule.field, value: rule.value }
      : { op: rule.op, field: rule.field, values: rule.values.filter(Boolean) },
  );
  if (rules.length === 1) return rules[0] ?? { op: "always" };
  return { op: builder.mode === "all" ? "and" : "or", rules };
}

export function operatorsFor(type: QuestionType): ConditionRule["op"][] {
  if (type === "multi_choice" || type === "country_multi") return ["has", "any"];
  if (type === "single_choice" || type === "single_choice_cards") return ["eq", "in"];
  return ["eq"];
}

export function questionPosition(definition: QuestionnaireV2, scope: string, stepId: string, questionId: string) {
  const ordered = questionsInOrder(definition, scope, stepId);
  const index = ordered.findIndex((question) => question.id === questionId);
  return index === -1 ? null : index + 1;
}

export function stepPosition(definition: QuestionnaireV2, stepId: string, serviceId?: string) {
  const initial = definition.sharedLayout.initial.findIndex((step) => step.stepId === stepId);
  if (initial >= 0) return initial + 1;
  const positions = definition.flows.flatMap((flow) => {
    if (serviceId && flow.serviceId !== serviceId) return [];
    const index = flow.steps.findIndex((step) => step.stepId === stepId);
    if (index < 0) return [];
    return [definition.sharedLayout.initial.length + index + 1];
  });
  const terminal = definition.sharedLayout.terminal.findIndex((step) => step.stepId === stepId);
  if (terminal >= 0) {
    const lengths = definition.flows
      .filter((flow) => !serviceId || flow.serviceId === serviceId)
      .map((flow) => flow.steps.length);
    if (new Set(lengths).size > 1) return null;
    return definition.sharedLayout.initial.length + (lengths[0] ?? 0) + terminal + 1;
  }
  if (positions.length === 0) return null;
  if (new Set(positions).size > 1) return null;
  return positions[0] ?? null;
}
