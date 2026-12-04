import { customAlphabet } from "nanoid";
import { structuralRuleIssues, type EstimateRule } from "../estimates/suggest.ts";
import { PublishError, validateDefinition } from "./publish.ts";
import { isValidServiceSlug, slugifyServiceName } from "./slugs.ts";

export { estimateRulesOf, isQuestionActive, isQuestionEligibleForRules, rulesReferencingQuestion } from "./rules.ts";
import { estimateRulesOf, isQuestionEligibleForRules, rulesReferencingQuestion } from "./rules.ts";
import type { Condition, Definition, Localized, Question, QuestionType, StepFlow } from "./types.ts";

const newId = customAlphabet("23456789abcdefghjkmnpqrstuvwxyz", 12);

export type ServiceDefinition = {
  id: string;
  slug?: string;
  label: Localized;
  description: Localized;
  active: boolean;
  order: number;
};

export type QuestionDefinition = Omit<Question, "stepId" | "visibleWhen">;

export type StepRole = "initial" | "middle" | "terminal";

export type StepDefinition = {
  id: string;
  title: Localized;
  role: StepRole;
  system?: "service" | "timeline" | "contact";
};

export type QuestionPlacement = {
  questionId: string;
  visibleWhen: Condition;
};

export type StepPlacement = {
  stepId: string;
  questions: QuestionPlacement[];
};

export type FlowDefinition = {
  serviceId: string;
  steps: StepPlacement[];
};

export const defaultServiceLabel: Localized = { en: "Service", ar: "الخدمة" };

export type QuestionnaireV2 = {
  schemaVersion: 2;
  id: string;
  serviceLabel: Localized;
  services: ServiceDefinition[];
  questions: QuestionDefinition[];
  steps: StepDefinition[];
  sharedLayout: {
    initial: StepPlacement[];
    terminal: StepPlacement[];
  };
  flows: FlowDefinition[];
  systemBindings: {
    serviceQuestionId: string;
    contactNameQuestionId: string;
    contactEmailQuestionId: string;
    companyNameQuestionId: Record<string, string>;
  };
  estimateRules?: EstimateRule[];
};

export function createQuestionId() {
  return `q_${newId()}`;
}

export function createOptionId() {
  return `opt_${newId()}`;
}

export function createStepId() {
  return `step_${newId()}`;
}

export function createTypeId() {
  return `type_${newId()}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isQuestionnaireV2(value: unknown): value is QuestionnaireV2 {
  return isRecord(value) && value.schemaVersion === 2;
}

function localized(value: unknown): Localized | null {
  if (!isRecord(value) || typeof value.en !== "string" || typeof value.ar !== "string") return null;
  return { en: value.en, ar: value.ar };
}

function blank(text: Localized | undefined): boolean {
  return !text || text.en.trim() === "" || text.ar.trim() === "";
}

export function adaptToV2(input: unknown): QuestionnaireV2 {
  if (isQuestionnaireV2(input)) return parseQuestionnaireV2(input);
  return legacyToV2(validateDefinition(input));
}

function legacyToV2(legacy: Definition): QuestionnaireV2 {
  const opening = legacy.steps.find((step) => step.flow === "first");
  const selector =
    legacy.questions.find((question) => question.id === "service") ??
    legacy.questions.find(
      (question) =>
        question.stepId === opening?.id &&
        (question.type === "single_choice" || question.type === "single_choice_cards"),
    );
  const discovered = new Set(legacy.steps.map((step) => step.flow).filter((flow) => flow !== "first" && flow !== "last"));
  const fromOptions = (selector?.options ?? []).filter((option) => discovered.has(option.value));
  const usedSlugs = new Set<string>();
  const services: ServiceDefinition[] = (fromOptions.length > 0 ? fromOptions : [...discovered].map((id) => ({
    value: id,
    label: { en: id, ar: id },
  }))).map((option, index) => {
    const slug = slugifyServiceName(option.label.en, usedSlugs);
    usedSlugs.add(slug);
    return {
      id: option.value,
      slug,
      label: option.label,
      description: option.label,
      active: true,
      order: index,
    };
  });

  const steps: StepDefinition[] = legacy.steps.map((step) => ({
    id: step.id,
    title: step.title,
    role: step.flow === "first" ? "initial" : step.flow === "last" ? "terminal" : "middle",
    ...(step.flow === "first" ? { system: "service" as const } : {}),
    ...(step.id === "timeline" ? { system: "timeline" as const } : {}),
    ...(step.id === "contact" ? { system: "contact" as const } : {}),
  }));

  const buckets = new Map<string, QuestionPlacement[]>();
  for (const step of legacy.steps) buckets.set(step.id, []);
  for (const question of legacy.questions) {
    buckets.get(question.stepId)?.push({ questionId: question.id, visibleWhen: question.visibleWhen });
  }
  const placementFor = (stepId: string): StepPlacement => ({ stepId, questions: buckets.get(stepId) ?? [] });

  const questions: QuestionDefinition[] = legacy.questions.map((question) => {
    const content = { ...question } as Partial<Question>;
    delete content.stepId;
    delete content.visibleWhen;
    return content as QuestionDefinition;
  });

  return {
    schemaVersion: 2,
    id: legacy.id,
    serviceLabel: opening && !blank(opening.title) ? opening.title : defaultServiceLabel,
    services,
    questions,
    steps,
    sharedLayout: {
      initial: legacy.steps.filter((step) => step.flow === "first").map((step) => placementFor(step.id)),
      terminal: legacy.steps.filter((step) => step.flow === "last").map((step) => placementFor(step.id)),
    },
    flows: services.map((type) => ({
      serviceId: type.id,
      steps: legacy.steps.filter((step) => step.flow === type.id).map((step) => placementFor(step.id)),
    })),
    systemBindings: {
      serviceQuestionId: selector?.id ?? "service",
      contactNameQuestionId: "contact_name",
      contactEmailQuestionId: "contact_email",
      companyNameQuestionId: {
        ...(legacy.questions.some((question) => question.id === "b_name") ? { business: "b_name" } : {}),
        ...(legacy.questions.some((question) => question.id === "e_name") ? { ecommerce: "e_name" } : {}),
      },
    },
  };
}

const questionTypes = new Set<QuestionType>([
  "single_choice_cards",
  "single_choice",
  "multi_choice",
  "short_text",
  "long_text",
  "url",
  "url_list",
  "email",
  "phone",
]);

function readCondition(value: unknown): Condition | null {
  if (!isRecord(value) || typeof value.op !== "string") return null;
  if (value.op === "always") return { op: "always" };
  if ((value.op === "eq" || value.op === "has") && typeof value.field === "string" && typeof value.value === "string") {
    return { op: value.op, field: value.field, value: value.value };
  }
  if ((value.op === "in" || value.op === "any") && typeof value.field === "string" && Array.isArray(value.values)) {
    const values = value.values.filter((item): item is string => typeof item === "string");
    if (values.length !== value.values.length || values.length === 0) return null;
    return { op: value.op, field: value.field, values };
  }
  if ((value.op === "and" || value.op === "or") && Array.isArray(value.rules)) {
    const rules = value.rules.map(readCondition);
    if (rules.some((rule) => !rule) || rules.length === 0) return null;
    return { op: value.op, rules: rules.filter((rule): rule is Condition => rule !== null) };
  }
  return null;
}

function readQuestion(value: unknown): QuestionDefinition | null {
  if (!isRecord(value) || typeof value.id !== "string" || !questionTypes.has(value.type as QuestionType)) return null;
  const label = localized(value.label);
  if (!label || typeof value.required !== "boolean") return null;
  const question: QuestionDefinition = { id: value.id, type: value.type as QuestionType, required: value.required, label };
  const help = localized(value.help);
  if (value.help !== undefined) {
    if (!help) return null;
    question.help = help;
  }
  if (value.options !== undefined) {
    if (!Array.isArray(value.options)) return null;
    const options = [];
    for (const option of value.options) {
      if (!isRecord(option) || typeof option.value !== "string") return null;
      const optionLabel = localized(option.label);
      if (!optionLabel) return null;
      options.push({ value: option.value, label: optionLabel });
    }
    question.options = options;
  }
  if (value.exclusive !== undefined) {
    if (!Array.isArray(value.exclusive) || value.exclusive.some((item) => typeof item !== "string")) return null;
    question.exclusive = value.exclusive;
  }
  if (value.maxNormal !== undefined) {
    if (typeof value.maxNormal !== "number") return null;
    question.maxNormal = value.maxNormal;
  }
  if (value.notice !== undefined) {
    if (!isRecord(value.notice)) return null;
    const when = readCondition(value.notice.when);
    const text = localized(value.notice.text);
    if (!when || !text) return null;
    question.notice = { when, text };
  }
  if (value.requiresEstimateReview !== undefined) {
    if (typeof value.requiresEstimateReview !== "boolean") return null;
    if (value.requiresEstimateReview) question.requiresEstimateReview = true;
  }
  if (value.eligibleForEstimateRules !== undefined) {
    if (typeof value.eligibleForEstimateRules !== "boolean") return null;
    question.eligibleForEstimateRules = value.eligibleForEstimateRules;
  }
  if (value.active !== undefined) {
    if (typeof value.active !== "boolean") return null;
    question.active = value.active;
  }
  return question;
}

export function readPlacement(value: unknown): StepPlacement | null {
  if (!isRecord(value) || typeof value.stepId !== "string" || !Array.isArray(value.questions)) return null;
  const questions: QuestionPlacement[] = [];
  for (const placement of value.questions) {
    if (!isRecord(placement) || typeof placement.questionId !== "string") return null;
    const visibleWhen = placement.visibleWhen === undefined ? { op: "always" as const } : readCondition(placement.visibleWhen);
    if (!visibleWhen) return null;
    questions.push({ questionId: placement.questionId, visibleWhen });
  }
  return { stepId: value.stepId, questions };
}

export function parseQuestionnaireV2(input: unknown): QuestionnaireV2 {
  const issues = validateQuestionnaireV2(input);
  if (issues.length > 0) throw new PublishError(issues);
  return input as QuestionnaireV2;
}

function conceptName(definition: QuestionnaireV2) {
  return definition.serviceLabel?.en.trim() || defaultServiceLabel.en;
}

export type VisibilityConditionIssue = {
  questionId: string;
  stepId: string;
  scope: string;
  kind: "multi_parent" | "cross_step" | "forward_reference" | "self_reference" | "unknown_parent";
  parentIds: string[];
  message: string;
};

export function earlierQuestionsInStep(
  definition: QuestionnaireV2,
  scope: string,
  stepId: string,
  questionId: string,
): QuestionDefinition[] {
  const steps =
    scope === "initial"
      ? definition.sharedLayout.initial
      : scope === "terminal"
        ? definition.sharedLayout.terminal
        : (definition.flows.find((flow) => flow.serviceId === scope)?.steps ?? []);
  const step = steps.find((item) => item.stepId === stepId);
  if (!step) return [];
  const questionMap = new Map(definition.questions.map((q) => [q.id, q]));
  const results: QuestionDefinition[] = [];
  for (const item of step.questions) {
    if (item.questionId === questionId) break;
    const q = questionMap.get(item.questionId);
    if (q) results.push(q);
  }
  return results;
}

export function findVisibilityConditionIssues(
  definition: QuestionnaireV2,
  locale: "en" | "ar" = "en",
): VisibilityConditionIssue[] {
  const issues: VisibilityConditionIssue[] = [];
  const questionMap = new Map(definition.questions.map((q) => [q.id, q]));

  const inspectStep = (step: StepPlacement, scope: string) => {
    const seenEarlierInStep = new Set<string>();
    const allStepQuestionIds = new Set(step.questions.map((p) => p.questionId));

    for (const item of step.questions) {
      if (item.visibleWhen && item.visibleWhen.op !== "always") {
        const fields = conditionFields(item.visibleWhen);
        const uniqueFields = [...new Set(fields)];
        const q = questionMap.get(item.questionId);
        const qLabel = q ? (q.label[locale] || q.label.en) || q.id : item.questionId;

        if (uniqueFields.length === 0) {
          issues.push({
            questionId: item.questionId,
            stepId: step.stepId,
            scope,
            kind: "unknown_parent",
            parentIds: [],
            message:
              locale === "ar"
                ? `شرط ظهور «${qLabel}» غير مكتمل أو لا يحدد سؤالاً أساسياً.`
                : `Visibility condition for “${qLabel}” is incomplete or does not specify a parent question.`,
          });
        } else if (uniqueFields.length > 1) {
          const parentLabels = uniqueFields
            .map((id) => {
              const p = questionMap.get(id);
              return p ? (p.label[locale] || p.label.en) || id : id;
            })
            .map((l) => `“${l}”`)
            .join(", ");
          issues.push({
            questionId: item.questionId,
            stepId: step.stepId,
            scope,
            kind: "multi_parent",
            parentIds: uniqueFields,
            message:
              locale === "ar"
                ? `يشير شرط ظهور «${qLabel}» إلى عدة أسئلة (${parentLabels}). يمكن لكل سؤال مشروط أن يشير إلى سؤال رئيسي واحد فقط في نفس الخطوة.`
                : `Visibility condition for “${qLabel}” references multiple parent questions (${parentLabels}). Each conditional question may reference only one direct parent in the same step.`,
          });
        } else {
          const parentId = uniqueFields[0]!;
          const parentQ = questionMap.get(parentId);
          const parentLabel = parentQ ? (parentQ.label[locale] || parentQ.label.en) || parentId : parentId;

          if (parentId === item.questionId) {
            issues.push({
              questionId: item.questionId,
              stepId: step.stepId,
              scope,
              kind: "self_reference",
              parentIds: [parentId],
              message:
                locale === "ar"
                  ? `لا يمكن أن يشير شرط ظهور «${qLabel}» إلى السؤال نفسه.`
                  : `Visibility condition for “${qLabel}” cannot reference the question itself.`,
            });
          } else if (seenEarlierInStep.has(parentId)) {
            // Valid single direct parent earlier in the same step.
          } else if (allStepQuestionIds.has(parentId)) {
            // In the same step, but appears after this question (forward reference / dependency cycle)
            issues.push({
              questionId: item.questionId,
              stepId: step.stepId,
              scope,
              kind: "forward_reference",
              parentIds: [parentId],
              message:
                locale === "ar"
                  ? `يشير شرط ظهور «${qLabel}» إلى «${parentLabel}»، وهو لا يظهر قبله في نفس الخطوة.`
                  : `Visibility condition for “${qLabel}” references “${parentLabel}”, which does not appear earlier in the same step.`,
            });
          } else {
            // In another step, service, or unknown
            issues.push({
              questionId: item.questionId,
              stepId: step.stepId,
              scope,
              kind: parentQ ? "cross_step" : "unknown_parent",
              parentIds: [parentId],
              message:
                locale === "ar"
                  ? `يشير شرط ظهور «${qLabel}» إلى «${parentLabel}» في خطوة أخرى. يجب أن تشير شروط الظهور فقط إلى سؤال سابق في نفس الخطوة.`
                  : `Visibility condition for “${qLabel}” references “${parentLabel}” in another step. Visibility conditions can only reference an earlier question in the same step.`,
            });
          }
        }
      }
      seenEarlierInStep.add(item.questionId);
    }
  };

  for (const step of definition.sharedLayout.initial) inspectStep(step, "initial");
  for (const flow of definition.flows) {
    for (const step of flow.steps) inspectStep(step, flow.serviceId);
  }
  for (const step of definition.sharedLayout.terminal) inspectStep(step, "terminal");

  return issues;
}

export function publishReadiness(definition: QuestionnaireV2) {
  const issues: string[] = [];
  const name = conceptName(definition);
  const active = definition.services.filter((type) => type.active);
  if (active.length === 0) issues.push(`At least one ${name} must be active before publishing.`);
  for (const type of active) {
    const flow = definition.flows.find((item) => item.serviceId === type.id);
    const questions = flow?.steps.reduce((total, step) => total + step.questions.length, 0) ?? 0;
    if (!flow || flow.steps.length === 0 || questions === 0) {
      issues.push(`Active ${name} "${type.label.en}" needs its own steps and questions.`);
    }
  }
  const conditionIssues = findVisibilityConditionIssues(definition, "en");
  for (const issue of conditionIssues) {
    const isShared = issue.scope === "initial" || issue.scope === "terminal";
    const isActiveService = active.some((type) => type.id === issue.scope);
    if (isShared || isActiveService) {
      issues.push(issue.message);
    }
  }
  return issues;
}

export function conditionFields(condition?: Condition): string[] {
  if (!condition) return [];
  switch (condition.op) {
    case "always":
      return [];
    case "eq":
    case "in":
    case "has":
    case "any":
      return condition.field ? [condition.field] : [];
    case "and":
    case "or":
      return Array.isArray(condition.rules) ? condition.rules.flatMap(conditionFields) : [];
    default:
      return [];
  }
}

export function questionDependencies(
  question: QuestionDefinition,
  placement?: QuestionPlacement,
): string[] {
  const refs = new Set<string>();
  if (placement) {
    for (const f of conditionFields(placement.visibleWhen)) {
      refs.add(f);
    }
  }
  if (question.notice) {
    for (const f of conditionFields(question.notice.when)) {
      if (f !== question.id) refs.add(f);
    }
  }
  return [...refs];
}

export type DependencyOrderViolation = {
  dependentQuestionId: string;
  prerequisiteQuestionId: string;
  dependentLabel: Localized;
  prerequisiteLabel: Localized;
  message: string;
};

export function findDependencyOrderViolation(
  definition: QuestionnaireV2,
  serviceId: string,
  proposedSteps?: StepPlacement[],
  locale: "en" | "ar" = "en",
): DependencyOrderViolation | null {
  const flow = definition.flows.find((f) => f.serviceId === serviceId);
  const steps = proposedSteps ?? [
    ...definition.sharedLayout.initial,
    ...(flow?.steps ?? []),
    ...definition.sharedLayout.terminal,
  ];

  const questionsMap = new Map(definition.questions.map((q) => [q.id, q]));
  const seenEarlier = new Set<string>();

  for (const step of steps) {
    for (const item of step.questions) {
      const q = questionsMap.get(item.questionId);
      if (!q) {
        seenEarlier.add(item.questionId);
        continue;
      }

      for (const field of conditionFields(item.visibleWhen)) {
        if (!seenEarlier.has(field)) {
          const prereq = questionsMap.get(field);
          const depTitle = (q.label[locale] || q.label.en) || q.id;
          const prereqTitle = prereq ? (prereq.label[locale] || prereq.label.en) || prereq.id : field;
          const message =
            locale === "ar"
              ? `يجب أن يظهر «${depTitle}» بعد «${prereqTitle}»`
              : `“${depTitle}” must appear after “${prereqTitle}”`;
          return {
            dependentQuestionId: q.id,
            prerequisiteQuestionId: field,
            dependentLabel: q.label,
            prerequisiteLabel: prereq?.label ?? { en: field, ar: field },
            message,
          };
        }
      }

      if (q.notice) {
        for (const field of conditionFields(q.notice.when)) {
          if (field !== q.id && !seenEarlier.has(field)) {
            const prereq = questionsMap.get(field);
            const depTitle = (q.label[locale] || q.label.en) || q.id;
            const prereqTitle = prereq ? (prereq.label[locale] || prereq.label.en) || prereq.id : field;
            const message =
              locale === "ar"
                ? `يجب أن يظهر «${depTitle}» بعد «${prereqTitle}»`
                : `“${depTitle}” must appear after “${prereqTitle}”`;
            return {
              dependentQuestionId: q.id,
              prerequisiteQuestionId: field,
              dependentLabel: q.label,
              prerequisiteLabel: prereq?.label ?? { en: field, ar: field },
              message,
            };
          }
        }
      }

      seenEarlier.add(item.questionId);
    }
  }

  return null;
}

export function resolvedPlacements(definition: QuestionnaireV2, serviceId: string): QuestionPlacement[] {
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  return [
    ...definition.sharedLayout.initial.flatMap((step) => step.questions),
    ...(flow?.steps.flatMap((step) => step.questions) ?? []),
    ...definition.sharedLayout.terminal.flatMap((step) => step.questions),
  ];
}

export function validateQuestionnaireV2(input: unknown): string[] {
  if (!isQuestionnaireV2(input)) return ["The questionnaire definition is missing a supported schema version."];
  const definition = input;
  if (!Array.isArray(definition.services) || blank(localized(definition.serviceLabel) ?? undefined)) {
    return ["The questionnaire definition is missing a supported schema version."];
  }
  const name = conceptName(definition);
  const issues: string[] = [];
  const seen = (kind: string, ids: string[]) => {
    const found = new Set<string>();
    for (const id of ids) {
      if (found.has(id)) issues.push(`Duplicate ${kind} id "${id}"`);
      found.add(id);
    }
  };
  seen(name, definition.services.map((type) => type.id));
  seen("question", definition.questions.map((question) => question.id));
  seen("step", definition.steps.map((step) => step.id));

  const seenSlugs = new Set<string>();
  for (const type of definition.services) {
    if (blank(type.label)) issues.push(`${name} "${type.id}" is missing a translation`);
    if (blank(type.description)) issues.push(`${name} "${type.id}" is missing a description translation`);
    if (type.slug !== undefined) {
      if (!isValidServiceSlug(type.slug)) {
        issues.push(`${name} "${type.label.en || type.id}" needs a valid URL slug (lowercase letters, numbers, and hyphens).`);
      } else if (seenSlugs.has(type.slug)) {
        issues.push(`Duplicate URL slug "${type.slug}" on ${name} "${type.label.en || type.id}".`);
      } else {
        seenSlugs.add(type.slug);
      }
    }
  }
  for (const question of definition.questions) {
    if (!readQuestion(question)) issues.push(`Question "${question.id}" is incomplete`);
    if (blank(question.label)) issues.push(`Question "${question.id}" is missing a translation`);
    if (question.help && blank(question.help)) issues.push(`Question "${question.id}" help is missing a translation`);
  }
  for (const step of definition.steps) {
    if (blank(step.title)) issues.push(`Step "${step.id}" is missing a translation`);
  }

  const questions = new Map(definition.questions.map((question) => [question.id, question]));
  const steps = new Map(definition.steps.map((step) => [step.id, step]));
  const checkGroup = (group: StepPlacement[], flow: string) => {
    const order: string[] = [];
    for (const placement of group) {
      const step = steps.get(placement.stepId);
      if (!step) {
        issues.push(`Flow "${flow}" uses unknown step "${placement.stepId}"`);
        continue;
      }
      if (flow !== "shared" && step.role === "middle" && !definition.flows.some((item) => item.serviceId === flow && item.steps.some((entry) => entry.stepId === step.id))) {
        issues.push(`Step "${step.id}" is not available to "${flow}"`);
      }
      for (const item of placement.questions) {
        const question = questions.get(item.questionId);
        if (!question) issues.push(`Unknown question "${item.questionId}"`);
        if (order.includes(item.questionId)) issues.push(`Question "${item.questionId}" appears twice in "${flow}"`);
        const earlier = new Set(order);
        for (const field of conditionFields(item.visibleWhen)) {
          if (!earlier.has(field)) {
            issues.push(`Question "${item.questionId}" depends on "${field}", which is not earlier in "${flow}"`);
          }
        }
        if (question?.notice) {
          const allowedNoticeFields = new Set([...earlier, item.questionId]);
          for (const field of conditionFields(question.notice.when)) {
            if (!allowedNoticeFields.has(field)) {
              issues.push(
                `Question "${item.questionId}" notice depends on "${field}", which is not the question itself or an earlier question in "${flow}"`,
              );
            }
          }
        }
        order.push(item.questionId);
      }
    }
  };

  checkGroup([...definition.sharedLayout.initial, ...definition.sharedLayout.terminal], "shared");
  for (const flow of definition.flows) {
    if (!definition.services.some((type) => type.id === flow.serviceId)) {
      issues.push(`Unknown ${name} "${flow.serviceId}"`);
    }
    checkGroup(
      [...definition.sharedLayout.initial, ...flow.steps, ...definition.sharedLayout.terminal],
      flow.serviceId,
    );
  }

  const bindings = definition.systemBindings;
  const contactStep = definition.steps.find((step) => step.system === "contact");
  const initialStep = definition.steps.find((step) => step.system === "service");
  if (!contactStep || !initialStep || !definition.steps.some((step) => step.system === "timeline")) {
    issues.push(`The ${name}, timeline, and contact steps are required`);
  }
  const sharedQuestionIds = new Set(
    [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal].flatMap((step) =>
      step.questions.map((question) => question.questionId),
    ),
  );
  for (const id of [bindings.contactNameQuestionId, bindings.contactEmailQuestionId]) {
    const question = questions.get(id);
    const placement = definition.sharedLayout.terminal
      .find((step) => step.stepId === contactStep?.id)
      ?.questions.find((item) => item.questionId === id);
    if (!question || !question.required || !sharedQuestionIds.has(id) || !placement || placement.visibleWhen.op !== "always") {
      issues.push(`Required contact question "${id}" must stay required and always visible on the contact step`);
    }
  }
  const selector = questions.get(bindings.serviceQuestionId);
  const selectorPlacement = definition.sharedLayout.initial
    .find((step) => step.stepId === initialStep?.id)
    ?.questions.find((item) => item.questionId === selector?.id);
  if (
    !selector ||
    selector.type !== "single_choice_cards" ||
    !selector.required ||
    !selectorPlacement ||
    selectorPlacement.visibleWhen.op !== "always"
  ) {
    issues.push(`The ${name} question must stay a required single choice on the opening step`);
  }
  for (const question of definition.questions) {
    if (question.type === "multi_choice" && question.maxNormal !== undefined) {
      const count = question.options?.length ?? 0;
      if (!Number.isInteger(question.maxNormal) || question.maxNormal < 1 || question.maxNormal > count) {
        issues.push(`Question "${question.id}" selection limit must be a positive integer no higher than its ${count} choices`);
      }
    }
    if (question.notice && blank(question.notice.text)) {
      issues.push(`Question "${question.id}" notice is missing a translation`);
    }
  }

  const checkConditionValuesAndOperators = (
    ownerId: string,
    kind: "visibility" | "notice",
    condition: Condition,
  ) => {
    const checkLeaf = (node: Condition) => {
      switch (node.op) {
        case "always":
          return;
        case "eq":
        case "in":
        case "has":
        case "any": {
          const source = questions.get(node.field);
          if (!source) {
            if (kind === "notice") {
              issues.push(`Question "${ownerId}" notice depends on unknown question "${node.field}"`);
            }
            return;
          }
          const validOp =
            source.type === "multi_choice"
              ? node.op === "has" || node.op === "any"
              : node.op === "eq" || node.op === "in";
          if (!validOp) {
            issues.push(`Question "${ownerId}" ${kind} uses an operator "${node.op}" that does not fit "${node.field}"`);
          }
          if (
            source.type === "single_choice" ||
            source.type === "single_choice_cards" ||
            source.type === "multi_choice"
          ) {
            const allowed = new Set(
              source.id === definition.systemBindings.serviceQuestionId
                ? definition.services.map((type) => type.id)
                : source.options?.map((option) => option.value) ?? [],
            );
            const refs = "value" in node ? [node.value] : node.values;
            for (const value of refs) {
              if (!allowed.has(value)) {
                issues.push(
                  kind === "notice"
                    ? `Question "${ownerId}" notice depends on a missing answer "${value}" from "${node.field}"`
                    : `Question "${ownerId}" depends on a missing answer "${value}" from "${node.field}"`,
                );
              }
            }
          }
          return;
        }
        case "and":
        case "or":
          node.rules.forEach(checkLeaf);
          return;
      }
    };
    checkLeaf(condition);
  };

  for (const step of [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal, ...definition.flows.flatMap((flow) => flow.steps)]) {
    for (const item of step.questions) {
      checkConditionValuesAndOperators(item.questionId, "visibility", item.visibleWhen);
    }
  }
  for (const question of definition.questions) {
    if (question.notice) {
      checkConditionValuesAndOperators(question.id, "notice", question.notice.when);
    }
  }
  for (const type of definition.services.filter((item) => item.active)) {
    const companyId = bindings.companyNameQuestionId[type.id];
    const placed = resolvedPlacements(definition, type.id).some((question) => question.questionId === companyId);
    const companyQuestion = questions.get(companyId);
    if (!companyId || !placed || companyQuestion?.active === false) {
      issues.push(`Active ${name} "${type.label.en}" needs a company name question`);
    }
  }
  for (const question of definition.questions) {
    if (question.active === false) {
      if (
        question.id === bindings.serviceQuestionId ||
        question.id === bindings.contactNameQuestionId ||
        question.id === bindings.contactEmailQuestionId
      ) {
        issues.push(`Protected system question "${question.id}" cannot be inactive`);
      }
      const referencingRules = rulesReferencingQuestion(definition, question.id);
      if (referencingRules.length > 0) {
        issues.push(`Inactive question "${question.id}" cannot be referenced by estimate rules`);
      }
      for (const step of [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal, ...definition.flows.flatMap((f) => f.steps)]) {
        for (const item of step.questions) {
          if (item.questionId === question.id) continue;
          const targetQ = questions.get(item.questionId);
          if (targetQ && targetQ.active !== false && conditionFields(item.visibleWhen).includes(question.id)) {
            issues.push(`Active question "${item.questionId}" depends on inactive question "${question.id}"`);
          }
        }
      }
      for (const otherQ of definition.questions) {
        if (otherQ.id === question.id || otherQ.active === false || !otherQ.notice) continue;
        if (conditionFields(otherQ.notice.when).includes(question.id)) {
          issues.push(`Active question "${otherQ.id}" notice depends on inactive question "${question.id}"`);
        }
      }
    }
    if (question.eligibleForEstimateRules === false) {
      const referencing = rulesReferencingQuestion(definition, question.id);
      if (referencing.length > 0) {
        issues.push(`Question "${question.id}" cannot disable estimate rules eligibility while referenced by ${referencing.length} rule(s).`);
      }
    }
  }
  issues.push(
    ...structuralRuleIssues(definition.estimateRules, {
      services: definition.services.map((service) => service.id),
      question: (id) => {
        const question = questions.get(id);
        if (!question) return null;
        const options =
          id === definition.systemBindings.serviceQuestionId
            ? definition.services.map((service) => service.id)
            : question.options?.map((option) => option.value) ?? [];
        return { type: question.type, options };
      },
      placed: (serviceId, questionId) => resolvedPlacements(definition, serviceId).some((item) => item.questionId === questionId),
      isEligible: (id) => {
        const question = questions.get(id);
        if (!question) return false;
        return isQuestionEligibleForRules(question, definition);
      },
    }),
  );
  return issues;
}

export function projectToRuntime(definition: QuestionnaireV2, options?: { includeInactive?: boolean }): Definition {
  const types = definition.services
    .filter((type) => options?.includeInactive || type.active)
    .sort((left, right) => left.order - right.order);
  const steps: Definition["steps"] = [
    ...definition.sharedLayout.initial.map((placement) => stepRuntime(definition, placement.stepId, "first")),
    ...types.flatMap((type) => {
      const flow = definition.flows.find((item) => item.serviceId === type.id);
      return (flow?.steps ?? []).map((placement) => stepRuntime(definition, placement.stepId, type.id));
    }),
    ...definition.sharedLayout.terminal.map((placement) => stepRuntime(definition, placement.stepId, "last")),
  ];
  const questions: Question[] = [];
  const push = (placement: StepPlacement, flow: StepFlow) => {
    for (const item of placement.questions) {
      const content = definition.questions.find((question) => question.id === item.questionId);
      if (!content) continue;
      if (!options?.includeInactive && content.active === false) continue;
      const question: Question = {
        ...content,
        stepId: runtimeStepId(placement.stepId, flow),
        visibleWhen: item.visibleWhen,
      };
      if (question.id === definition.systemBindings.serviceQuestionId) {
        question.options = types.map((type) => ({ value: type.id, label: type.label, description: type.description }));
      }
      questions.push(question);
    }
  };
  for (const placement of definition.sharedLayout.initial) push(placement, "first");
  for (const type of types) {
    const flow = definition.flows.find((item) => item.serviceId === type.id);
    for (const placement of flow?.steps ?? []) push(placement, type.id);
  }
  for (const placement of definition.sharedLayout.terminal) push(placement, "last");
  return { id: definition.id, steps, questions };
}

export function chargeableQuestionIds(value: unknown): Set<string> {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return new Set();
    }
  }
  if (isQuestionnaireV2(parsed)) {
    return new Set(
      parsed.questions.filter((question) => isQuestionEligibleForRules(question, parsed)).map((question) => question.id),
    );
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { questions?: unknown }).questions)) return new Set();
  const legacy = parsed as Definition & { estimateRules?: EstimateRule[] };
  return new Set(
    legacy.questions.filter((question) => isQuestionEligibleForRules(question, legacy)).map((question) => question.id),
  );
}

function runtimeStepId(stepId: string, flow: StepFlow) {
  return flow === "first" || flow === "last" ? stepId : `${stepId}::${flow}`;
}

function stepRuntime(definition: QuestionnaireV2, stepId: string, flow: StepFlow): Definition["steps"][number] {
  const step = definition.steps.find((item) => item.id === stepId);
  return { id: runtimeStepId(stepId, flow), title: step?.title ?? { en: stepId, ar: stepId }, flow };
}

export function placementsOf(definition: QuestionnaireV2, questionId: string) {
  const found: { flow: string; stepId: string }[] = [];
  for (const placement of definition.sharedLayout.initial) {
    if (placement.questions.some((question) => question.questionId === questionId)) {
      found.push({ flow: "shared", stepId: placement.stepId });
    }
  }
  for (const placement of definition.sharedLayout.terminal) {
    if (placement.questions.some((question) => question.questionId === questionId)) {
      found.push({ flow: "shared", stepId: placement.stepId });
    }
  }
  for (const flow of definition.flows) {
    for (const placement of flow.steps) {
      if (placement.questions.some((question) => question.questionId === questionId)) {
        found.push({ flow: flow.serviceId, stepId: placement.stepId });
      }
    }
  }
  return found;
}

export function cloneService(definition: QuestionnaireV2, sourceId: string): QuestionnaireV2 {
  const source = definition.services.find((type) => type.id === sourceId);
  const flow = definition.flows.find((item) => item.serviceId === sourceId);
  if (!source || !flow) return definition;
  const next = structuredClone(definition);
  const typeId = createTypeId();
  const remap = new Map<string, string>();
  const optionMaps = new Map<string, Map<string, string>>();
  optionMaps.set(definition.systemBindings.serviceQuestionId, new Map([[sourceId, typeId]]));
  const copiedQuestions: QuestionDefinition[] = [];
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
        const already = remap.get(item.questionId);
        if (already) return { questionId: already, visibleWhen: item.visibleWhen };
        const sourceQuestion = definition.questions.find((question) => question.id === item.questionId);
        if (!sourceQuestion) return { ...item };
        const id = createQuestionId();
        remap.set(item.questionId, id);
        const copy = structuredClone(sourceQuestion);
        copy.id = id;
        if (copy.options) {
          const optionMap = new Map<string, string>();
          copy.options = copy.options.map((option) => {
            const value = createOptionId();
            optionMap.set(option.value, value);
            return { ...option, value };
          });
          if (copy.exclusive) copy.exclusive = copy.exclusive.map((value) => optionMap.get(value) ?? value);
          optionMaps.set(item.questionId, optionMap);
        }
        next.questions.push(copy);
        copiedQuestions.push(copy);
        return { questionId: id, visibleWhen: item.visibleWhen };
      }),
    };
  });
  const remapCondition = (condition: Condition): Condition => {
    switch (condition.op) {
      case "always":
        return condition;
      case "eq":
      case "has": {
        const field = remap.get(condition.field) ?? condition.field;
        const values = optionMaps.get(condition.field);
        return { ...condition, field, value: values?.get(condition.value) ?? condition.value };
      }
      case "in":
      case "any": {
        const field = remap.get(condition.field) ?? condition.field;
        const values = optionMaps.get(condition.field);
        return { ...condition, field, values: condition.values.map((value) => values?.get(value) ?? value) };
      }
      case "and":
      case "or":
        return { ...condition, rules: condition.rules.map(remapCondition) };
    }
  };
  for (const copy of copiedQuestions) {
    if (copy.notice) {
      copy.notice = {
        ...copy.notice,
        when: remapCondition(copy.notice.when),
      };
    }
  }
  const usedSlugs = new Set(
    next.services.map((type) => type.slug).filter((slug): slug is string => typeof slug === "string" && slug.length > 0),
  );
  const cloneLabelEn = `Copy of ${source.label.en}`;
  next.services.push({
    id: typeId,
    slug: slugifyServiceName(cloneLabelEn, usedSlugs),
    label: { en: cloneLabelEn, ar: `نسخة من ${source.label.ar}` },
    description: source.description,
    active: false,
    order: Math.max(...definition.services.map((type) => type.order), 0) + 1,
  });
  next.flows.push({
    serviceId: typeId,
    steps: copiedSteps.map((placement) => ({
      ...placement,
      questions: placement.questions.map((item) => ({ ...item, visibleWhen: remapCondition(item.visibleWhen) })),
    })),
  });
  const company = definition.systemBindings.companyNameQuestionId[sourceId];
  if (company) next.systemBindings.companyNameQuestionId[typeId] = remap.get(company) ?? company;
  const rules = estimateRulesOf(definition)
    .filter((rule) => rule.serviceId === sourceId)
    .map((rule) => {
      const optionMap = optionMaps.get(rule.questionId);
      return {
        ...structuredClone(rule),
        id: createQuestionId().replace(/^q_/, "rule_"),
        serviceId: typeId,
        questionId: remap.get(rule.questionId) ?? rule.questionId,
        optionIds: optionMap ? rule.optionIds.map((id) => optionMap.get(id) ?? id) : [...rule.optionIds],
      };
    });
  if (rules.length > 0) next.estimateRules = [...estimateRulesOf(next), ...rules];
  return next;
}

export function briefFields(definition: unknown, answers: Record<string, unknown>) {
  const bindings = answerBindings(definition);
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const serviceId = text(answers[bindings.serviceQuestionId]);
  const companyId = bindings.companyNameQuestionId[serviceId];
  return {
    serviceId,
    contactName: text(answers[bindings.contactNameQuestionId]),
    contactEmail: text(answers[bindings.contactEmailQuestionId]),
    projectName: text(companyId ? answers[companyId] : undefined) || text(answers.b_name) || text(answers.e_name),
  };
}

export function answerBindings(value: unknown) {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (isQuestionnaireV2(parsed)) return parsed.systemBindings;
  return {
    serviceQuestionId: "service",
    contactNameQuestionId: "contact_name",
    contactEmailQuestionId: "contact_email",
    companyNameQuestionId: { business: "b_name", ecommerce: "e_name" },
  };
}
