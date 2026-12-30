export type Locale = "en" | "ar";

export type Flow = string;

export type StepFlow = "first" | "last" | (string & {});

export type Localized = {
  en: string;
  ar: string;
};

export type QuestionType =
  | "single_choice_cards"
  | "single_choice"
  | "multi_choice"
  | "country_multi"
  | "short_text"
  | "long_text"
  | "url"
  | "url_list"
  | "email"
  | "phone";

export type Condition =
  | { op: "always" }
  | { op: "eq"; field: string; value: string }
  | { op: "in"; field: string; values: string[] }
  | { op: "has"; field: string; value: string }
  | { op: "any"; field: string; values: string[] }
  | { op: "and"; rules: Condition[] }
  | { op: "or"; rules: Condition[] };

export type Option = {
  value: string;
  label: Localized;
  description?: Localized;
};

export type Notice = {
  when: Condition;
  text: Localized;
};

export type Question = {
  id: string;
  stepId: string;
  type: QuestionType;
  required: boolean;
  visibleWhen: Condition;
  label: Localized;
  help?: Localized;
  options?: Option[];
  exclusive?: string[];
  maxNormal?: number;
  notice?: Notice;
  requiresEstimateReview?: boolean;
  eligibleForEstimateRules?: boolean;
  active?: boolean;
};

export type Step = {
  id: string;
  title: Localized;
  flow: StepFlow;
};

export type Definition = {
  id: string;
  steps: Step[];
  questions: Question[];
};

export type Answers = Record<string, unknown>;

export const LIMITS = {
  shortText: 250,
  longText: 5000,
  url: 2048,
  email: 254,
  phone: 50,
  urlSlots: 3,
} as const;
