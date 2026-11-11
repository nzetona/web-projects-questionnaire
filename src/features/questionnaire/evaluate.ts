import type {
  Answers,
  Condition,
  Definition,
  Flow,
  Question,
  Step,
} from "./types";

export function typeSelector(definition: Definition): Question | undefined {
  return definition.questions.find((question) => {
    const step = definition.steps.find((item) => item.id === question.stepId);
    return step?.flow === "first" && (question.type === "single_choice" || question.type === "single_choice_cards");
  });
}

export function flowOf(answers: Answers, definition?: Definition): Flow | null {
  const selector = definition ? typeSelector(definition) : undefined;
  const value = selector ? answers[selector.id] : answers.service;
  if (typeof value !== "string" || value.trim() === "") return null;
  if (!definition) return value === "business" || value === "ecommerce" ? value : null;
  const known = definition.steps.some((step) => step.flow === value);
  return known ? value : null;
}

export function stepVisible(step: Step, flow: Flow | null): boolean {
  if (step.flow === "first") return true;
  if (step.flow === "last") return flow !== null;
  return step.flow === flow;
}

function single(answers: Answers, field: string): string | null {
  const value = answers[field];
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function multi(answers: Answers, field: string): string[] {
  const value = answers[field];
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

export function matches(condition: Condition, answers: Answers): boolean {
  switch (condition.op) {
    case "always":
      return true;
    case "eq":
      return single(answers, condition.field) === condition.value;
    case "in": {
      const value = single(answers, condition.field);
      return value !== null && condition.values.includes(value);
    }
    case "has":
      return multi(answers, condition.field).includes(condition.value);
    case "any":
      return multi(answers, condition.field).some((value) =>
        condition.values.includes(value),
      );
    case "and":
      return condition.rules.every((rule) => matches(rule, answers));
    case "or":
      return condition.rules.some((rule) => matches(rule, answers));
  }
}

function questionById(definition: Definition, id: string): Question | undefined {
  return definition.questions.find((question) => question.id === id);
}

export function applicableQuestions(
  definition: Definition,
  raw: Answers,
): Question[] {
  const flow = flowOf(raw, definition);
  const visibleAnswers: Answers = {};
  const visible: Question[] = [];

  for (const question of definition.questions) {
    const step = definition.steps.find((item) => item.id === question.stepId);
    if (!step || !stepVisible(step, flow)) continue;
    if (!matches(question.visibleWhen, visibleAnswers)) continue;
    visible.push(question);
    if (Object.prototype.hasOwnProperty.call(raw, question.id)) {
      visibleAnswers[question.id] = raw[question.id];
    }
  }

  return visible;
}

export function applicableAnswers(
  definition: Definition,
  raw: Answers,
): Answers {
  const applicable: Answers = {};
  for (const question of applicableQuestions(definition, raw)) {
    if (Object.prototype.hasOwnProperty.call(raw, question.id)) {
      applicable[question.id] = raw[question.id];
    }
  }
  return applicable;
}

export function noticeVisible(question: Question, answers: Answers): boolean {
  if (!question.notice) return false;
  return matches(question.notice.when, answers);
}

export function toggleMulti(
  question: Question,
  current: string[],
  value: string,
): string[] {
  const allowed = new Set(question.options?.map((option) => option.value));
  if (!allowed.has(value)) return current;
  const exclusive = new Set(question.exclusive ?? []);
  const selected = current.includes(value);

  if (exclusive.has(value)) {
    return selected ? [] : [value];
  }

  const normal = current.filter((item) => !exclusive.has(item));
  if (selected) return normal.filter((item) => item !== value);
  if (question.maxNormal && normal.length >= question.maxNormal) return normal;
  return [...normal, value];
}

export function sharedAnswerIds(definition: Definition): string[] {
  const groups = new Map<string, Set<string>>();
  for (const question of definition.questions) {
    const step = definition.steps.find((item) => item.id === question.stepId);
    if (!step) continue;
    const group = step.flow === "first" || step.flow === "last" ? "shared" : step.flow;
    const found = groups.get(question.id) ?? new Set<string>();
    found.add(group);
    groups.set(question.id, found);
  }
  return [...groups.entries()]
    .filter(([, flows]) => flows.has("shared") || flows.size > 1)
    .map(([id]) => id);
}

export function answersForFlowChange(
  definition: Definition,
  answers: Answers,
  nextFlow: Flow,
): Answers {
  const keep = new Set(sharedAnswerIds(definition));
  const selector = typeSelector(definition);
  const selectorId = selector?.id ?? "service";
  const next: Answers = { [selectorId]: nextFlow };
  for (const [key, value] of Object.entries(answers)) {
    if (keep.has(key) && key !== selectorId) next[key] = value;
  }
  return next;
}

export function questionIsVisible(
  definition: Definition,
  answers: Answers,
  questionId: string,
): boolean {
  return applicableQuestions(definition, answers).some(
    (question) => question.id === questionId,
  );
}

export function getQuestion(
  definition: Definition,
  questionId: string,
): Question | undefined {
  return questionById(definition, questionId);
}

export function questionnaireViewState(
  definition: Definition,
  answers: Answers,
  lockedServiceId?: string | null,
) {
  const selector = typeSelector(definition);
  const selectorId = selector?.id ?? "service";
  const effectiveAnswers: Answers = lockedServiceId
    ? { ...answers, [selectorId]: lockedServiceId }
    : answers;
  const flow = flowOf(effectiveAnswers, definition);
  const allApplicable = applicableQuestions(definition, effectiveAnswers);
  const hiddenSelectorId = lockedServiceId && selector ? selector.id : null;
  const visibleApplicable = hiddenSelectorId
    ? allApplicable.filter((question) => question.id !== hiddenSelectorId)
    : allApplicable;
  const steps = definition.steps.filter((step) => {
    if (!stepVisible(step, flow)) return false;
    if (hiddenSelectorId && step.flow === "first") {
      return visibleApplicable.some((question) => question.stepId === step.id);
    }
    return true;
  });
  return {
    selector,
    selectorId,
    effectiveAnswers,
    flow,
    steps,
    visibleApplicable,
  };
}
