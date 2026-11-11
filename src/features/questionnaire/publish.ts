import { z } from "zod";
import type { Condition, Definition, Question } from "./types";

export class PublishError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(issues.join("\n"));
    this.name = "PublishError";
    this.issues = issues;
  }
}

const localized = z
  .object({
    en: z.string().trim().min(1, "missing translation"),
    ar: z.string().trim().min(1, "missing translation"),
  })
  .strict();

const conditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.discriminatedUnion("op", [
    z.object({ op: z.literal("always") }).strict(),
    z
      .object({
        op: z.literal("eq"),
        field: z.string().trim().min(1),
        value: z.string(),
      })
      .strict(),
    z
      .object({
        op: z.literal("in"),
        field: z.string().trim().min(1),
        values: z.array(z.string()).min(1),
      })
      .strict(),
    z
      .object({
        op: z.literal("has"),
        field: z.string().trim().min(1),
        value: z.string(),
      })
      .strict(),
    z
      .object({
        op: z.literal("any"),
        field: z.string().trim().min(1),
        values: z.array(z.string()).min(1),
      })
      .strict(),
    z
      .object({
        op: z.literal("and"),
        rules: z.array(conditionSchema).min(1),
      })
      .strict(),
    z
      .object({
        op: z.literal("or"),
        rules: z.array(conditionSchema).min(1),
      })
      .strict(),
  ]),
);

const questionSchema = z
  .object({
    id: z.string().trim().min(1),
    stepId: z.string().trim().min(1),
    type: z.enum([
      "single_choice_cards",
      "single_choice",
      "multi_choice",
      "short_text",
      "long_text",
      "url",
      "url_list",
      "email",
      "phone",
    ]),
    required: z.boolean(),
    visibleWhen: conditionSchema,
    label: localized,
    help: localized.optional(),
    options: z
      .array(
        z
          .object({
            value: z.string().trim().min(1),
            label: localized,
          })
          .strict(),
      )
      .optional(),
    exclusive: z.array(z.string().trim().min(1)).optional(),
    maxNormal: z.number().int().positive().optional(),
    notice: z
      .object({
        when: conditionSchema,
        text: localized,
      })
      .strict()
      .optional(),
  })
  .strict();

const definitionSchema = z
  .object({
    id: z.string().trim().min(1),
    steps: z
      .array(
        z
          .object({
            id: z.string().trim().min(1),
            title: localized,
            flow: z.enum(["first", "business", "ecommerce", "last"]),
          })
          .strict(),
      )
      .min(1),
    questions: z.array(questionSchema).min(1),
  })
  .strict();

function conditionFields(condition: Condition): string[] {
  switch (condition.op) {
    case "always":
      return [];
    case "eq":
    case "in":
    case "has":
    case "any":
      return [condition.field];
    case "and":
    case "or":
      return condition.rules.flatMap(conditionFields);
  }
}

function translationIssue(path: PropertyKey[], languageKey: "en" | "ar"): string {
  const language = languageKey === "en" ? "English" : "Arabic";
  const location = path.slice(0, -1).join(".");
  return `Missing ${language} translation at ${location}`;
}

function formatIssue(issue: z.ZodError["issues"][number]): string[] {
  const path = issue.path;
  const key = path.at(-1);
  if (
    (key === "en" || key === "ar") &&
    (issue.code === "too_small" || issue.code === "invalid_type")
  ) {
    return [translationIssue(path, key)];
  }
  if (issue.code === "invalid_union" && "errors" in issue) {
    return issue.errors.flatMap((group) => group.flatMap(formatIssue));
  }
  const location = path.join(".");
  return [location ? `${location}: ${issue.message}` : issue.message];
}

function duplicateIds(kind: string, ids: string[], issues: string[]) {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) issues.push(`Duplicate ${kind} id "${id}"`);
    seen.add(id);
  }
}

function circularRule(questions: Question[]): string[] | null {
  const known = new Set(questions.map((question) => question.id));
  const edges = new Map<string, string[]>();
  for (const question of questions) {
    edges.set(
      question.id,
      conditionFields(question.visibleWhen).filter((field) => known.has(field)),
    );
  }

  const color = new Map<string, "visiting" | "done">();
  const stack: string[] = [];

  function visit(id: string): string[] | null {
    color.set(id, "visiting");
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      if (color.get(next) === "visiting") {
        return stack.slice(stack.indexOf(next));
      }
      if (!color.has(next)) {
        const found = visit(next);
        if (found) return found;
      }
    }
    stack.pop();
    color.set(id, "done");
    return null;
  }

  for (const question of questions) {
    if (!color.has(question.id)) {
      const found = visit(question.id);
      if (found) return found;
    }
  }
  return null;
}

const choiceTypes = new Set(["single_choice_cards", "single_choice", "multi_choice"]);

function structuralIssues(definition: Definition): string[] {
  const issues: string[] = [];
  duplicateIds("step", definition.steps.map((step) => step.id), issues);
  duplicateIds("question", definition.questions.map((question) => question.id), issues);

  const stepIds = new Set(definition.steps.map((step) => step.id));
  const questionIndex = new Map<string, number>();
  definition.questions.forEach((question, index) => {
    if (!questionIndex.has(question.id)) questionIndex.set(question.id, index);
  });
  const uniqueQuestions = issues.every((issue) => !issue.startsWith("Duplicate question id"));

  for (const question of definition.questions) {
    if (!stepIds.has(question.stepId)) {
      issues.push(`Question "${question.id}" uses unknown step "${question.stepId}"`);
    }

    const optionValues = new Set<string>();
    for (const option of question.options ?? []) {
      if (optionValues.has(option.value)) {
        issues.push(`Duplicate option "${option.value}" on question "${question.id}"`);
      }
      optionValues.add(option.value);
    }
    if (choiceTypes.has(question.type) && optionValues.size === 0) {
      issues.push(`Question "${question.id}" needs options`);
    }
    for (const value of question.exclusive ?? []) {
      if (!optionValues.has(value)) {
        issues.push(`Question "${question.id}" exclusive value "${value}" is not an option`);
      }
    }
  }

  if (!uniqueQuestions) return issues;

  const cycle = circularRule(definition.questions);
  if (cycle) issues.push(`Circular rule among ${cycle.join(", ")}`);

  definition.questions.forEach((question, index) => {
    for (const field of conditionFields(question.visibleWhen)) {
      const earlier = questionIndex.get(field);
      if (earlier === undefined) {
        issues.push(`Question "${question.id}" visibility depends on unknown question "${field}"`);
      } else if (earlier >= index) {
        issues.push(
          `Question "${question.id}" visibility depends on "${field}", which is not an earlier question`,
        );
      }
    }
    for (const field of conditionFields(question.notice?.when ?? { op: "always" })) {
      const earlier = questionIndex.get(field);
      if (earlier === undefined) {
        issues.push(`Question "${question.id}" notice depends on unknown question "${field}"`);
      } else if (earlier > index) {
        issues.push(
          `Question "${question.id}" notice depends on "${field}", which is not an earlier question`,
        );
      }
    }
  });

  return issues;
}

export function validateDefinition(input: unknown): Definition {
  const parsed = definitionSchema.safeParse(input);
  if (!parsed.success) {
    throw new PublishError(parsed.error.issues.flatMap(formatIssue));
  }
  const issues = structuralIssues(parsed.data);
  if (issues.length > 0) throw new PublishError(issues);
  return parsed.data;
}
