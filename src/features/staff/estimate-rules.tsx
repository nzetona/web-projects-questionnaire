"use client";

import { useEffect, useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  operatorsForQuestion,
  type CatalogSnapshot,
  type EstimateRule,
  type RuleOperator,
} from "@/features/estimates/suggest";
import {
  estimateRulesOf,
  isQuestionEligibleForRules,
  type QuestionnaireV2,
  type QuestionDefinition,
} from "@/features/questionnaire/v2";
import { OptionSelect } from "./option-select";

function copy(value: { en: string; ar: string }, locale: "en" | "ar") {
  return value[locale] || value.en;
}

type GroupedQuestion = {
  question: QuestionDefinition;
  stepTitle: string;
  stepId: string;
  displayLabel: string;
};

type StepGroup = {
  stepId: string;
  stepTitle: string;
  questions: GroupedQuestion[];
};

function getEligibleQuestionsGrouped(
  definition: QuestionnaireV2,
  serviceId: string,
  locale: "en" | "ar",
  includeQuestionId?: string,
): { groups: StepGroup[]; allQuestions: GroupedQuestion[] } {
  const flow = definition.flows.find((f) => f.serviceId === serviceId);
  const stepPlacements = [
    ...definition.sharedLayout.initial,
    ...(flow?.steps ?? []),
    ...definition.sharedLayout.terminal,
  ];

  const allQuestions: GroupedQuestion[] = [];
  const groups: StepGroup[] = [];

  for (const stepPlacement of stepPlacements) {
    const stepDef = definition.steps.find((s) => s.id === stepPlacement.stepId);
    const stepTitle = stepDef ? copy(stepDef.title, locale) : stepPlacement.stepId;
    const stepQuestions: GroupedQuestion[] = [];

    for (const qPlacement of stepPlacement.questions) {
      const q = definition.questions.find((item) => item.id === qPlacement.questionId);
      if (!q) continue;

      const isEligible = isQuestionEligibleForRules(q, definition);
      const isCurrent = Boolean(includeQuestionId && q.id === includeQuestionId);
      const hasOperators = operatorsForQuestion(q.type).length > 0;

      if ((isEligible || isCurrent) && hasOperators) {
        const item: GroupedQuestion = {
          question: q,
          stepTitle,
          stepId: stepPlacement.stepId,
          displayLabel: copy(q.label, locale),
        };
        stepQuestions.push(item);
        allQuestions.push(item);
      }
    }

    if (stepQuestions.length > 0) {
      groups.push({
        stepId: stepPlacement.stepId,
        stepTitle,
        questions: stepQuestions,
      });
    }
  }

  // Count question labels to detect repeated labels like "Please specify"
  const labelCounts = new Map<string, number>();
  for (const item of allQuestions) {
    const text = item.displayLabel.trim().toLowerCase();
    labelCounts.set(text, (labelCounts.get(text) ?? 0) + 1);
  }

  // Enrich displayLabel for repeated labels or generic specify labels
  for (const item of allQuestions) {
    const text = item.displayLabel.trim().toLowerCase();
    const isRepeated = (labelCounts.get(text) ?? 0) > 1;
    const isSpecify =
      text.includes("please specify") ||
      text.includes("يرجى التحديد") ||
      text.includes("يرجى تحديد") ||
      text.includes("specify");
    if (isRepeated || isSpecify) {
      item.displayLabel = `${copy(item.question.label, locale)} (${item.stepTitle})`;
    }
  }

  return { groups, allQuestions };
}

export function EstimateRules({
  definition,
  locale,
  onChange,
  serviceFilter,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  onChange: (definition: QuestionnaireV2) => void;
  serviceFilter?: string;
}) {
  const t = useTranslations("staff");
  const [catalog, setCatalog] = useState<CatalogSnapshot[]>([]);
  const [draft, setDraft] = useState<EstimateRule | null>(null);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState(serviceFilter ?? "all");
  const allRules = estimateRulesOf(definition);
  const rules = filter === "all" ? allRules : allRules.filter((rule) => rule.serviceId === filter);

  useEffect(() => {
    let ignore = false;
    void fetch("/api/staff/pricing")
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body: { items?: CatalogSnapshot[] } | null) => {
        if (!ignore && body?.items) setCatalog(body.items);
      });
    return () => {
      ignore = true;
    };
  }, []);

  function save(next: EstimateRule[]) {
    onChange({ ...definition, estimateRules: next });
  }

  function openNew() {
    const serviceId = (filter !== "all" ? filter : undefined) || serviceFilter || definition.services[0]?.id || "";
    setDraft({
      id: crypto.randomUUID(),
      serviceId,
      questionId: "",
      operator: "option_eq",
      optionIds: [],
      value: null,
      catalogItemId: "",
      enabled: true,
    });
    setValidationErrors({});
  }

  function editRule(rule: EstimateRule) {
    setDraft({ ...rule });
    setValidationErrors({});
  }

  function cancel() {
    setDraft(null);
    setValidationErrors({});
  }

  function commit() {
    if (!draft) return;

    const errors: Record<string, string> = {};

    if (!draft.serviceId) {
      errors.serviceId = t("serviceRequired");
    }

    if (!draft.questionId) {
      errors.questionId = t("questionRequired");
    } else {
      const q = definition.questions.find((item) => item.id === draft.questionId);
      if (!q) {
        errors.questionId = t("questionRequired");
      } else if (!isQuestionEligibleForRules(q, definition)) {
        errors.questionId = t("questionNotEligible");
      }
    }

    if (!draft.operator) {
      errors.operator = t("operatorRequired");
    }

    if (draft.operator === "option_eq") {
      if (draft.optionIds.length !== 1 || !draft.optionIds[0]) {
        errors.options = t("optionRequired");
      }
    } else if (draft.operator === "option_has") {
      if (draft.optionIds.length === 0) {
        errors.options = t("atLeastOneOptionRequired");
      }
    } else if (draft.operator.startsWith("number_")) {
      if (draft.value === null || draft.value.trim() === "") {
        errors.value = t("valueRequired");
      } else if (!/^\d+(\.\d+)?$/.test(draft.value.trim())) {
        errors.value = t("validNumberRequired");
      }
    }

    if (!draft.catalogItemId) {
      errors.catalogItemId = t("catalogItemRequired");
    }

    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      return;
    }

    const normalizedRule: EstimateRule = {
      ...draft,
      value: draft.operator.startsWith("number_") ? draft.value!.trim() : null,
      optionIds: draft.operator.startsWith("number_") ? [] : draft.optionIds,
    };

    const isExisting = allRules.some((rule) => rule.id === draft.id);
    const next = isExisting
      ? allRules.map((rule) => (rule.id === draft.id ? normalizedRule : rule))
      : [...allRules, normalizedRule];

    save(next);
    setDraft(null);
    setValidationErrors({});
  }

  return (
    <section className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">{t("rulesTab")}</h2>
          <p className="text-sm text-muted-foreground">{t("rulesHelp")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!serviceFilter ? (
            <OptionSelect
              label={t("selectedService")}
              value={filter}
              onValueChange={setFilter}
              options={[
                { value: "all", label: t("allTypes") },
                ...definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) })),
              ]}
            />
          ) : null}
          <Button type="button" size="sm" onClick={openNew}>
            {t("addRule")}
          </Button>
        </div>
      </div>
      {rules.length === 0 ? <p className="text-sm text-muted-foreground">{t("noRules")}</p> : null}
      <ul className="grid gap-2">
        {rules.map((rule) => {
          const question = definition.questions.find((item) => item.id === rule.questionId);
          const item = catalog.find((entry) => entry.id === rule.catalogItemId);
          const service = definition.services.find((s) => s.id === rule.serviceId);

          let conditionDetail = "";
          if (rule.operator === "option_eq" || rule.operator === "option_has") {
            const optionsMap = new Map<string, string>();
            if (question?.id === definition.systemBindings.serviceQuestionId) {
              definition.services.forEach((s) => optionsMap.set(s.id, copy(s.label, locale)));
            } else {
              question?.options?.forEach((o) => optionsMap.set(o.value, copy(o.label, locale)));
            }
            conditionDetail = rule.optionIds.map((id) => optionsMap.get(id) ?? id).join(", ");
          } else if (rule.value) {
            conditionDetail = rule.value;
          }

          return (
            <li
              key={rule.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
            >
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">
                  {service && filter === "all" ? `${copy(service.label, locale)}: ` : ""}
                  {question ? copy(question.label, locale) : rule.questionId}
                  {rule.enabled ? "" : ` · ${t("inactive")}`}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(`operator_${rule.operator}`)}
                  {conditionDetail ? `: ${conditionDetail}` : ""}
                  {" → "}
                  <span className="text-foreground">{item?.internalName ?? rule.catalogItemId}</span>
                </span>
              </div>
              <span className="flex gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => editRule(rule)}>
                  {t("edit")}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => save(allRules.filter((item) => item.id !== rule.id))}
                >
                  {t("removeLine")}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) cancel();
        }}
      >
        <DialogContent className="sm:max-w-xl" persistent>
          <DialogHeader>
            <DialogTitle>
              {draft && allRules.some((r) => r.id === draft.id) ? t("editRule") : t("addRule")}
            </DialogTitle>
          </DialogHeader>
          {draft ? (
            <RuleFields
              definition={definition}
              locale={locale}
              draft={draft}
              catalog={catalog}
              validationErrors={validationErrors}
              setValidationErrors={setValidationErrors}
              onChange={setDraft}
            />
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancel}>
              {t("cancel")}
            </Button>
            <Button type="button" onClick={commit}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function SearchableQuestionPicker({
  definition,
  serviceId,
  value,
  locale,
  onChange,
  error,
  id,
}: {
  definition: QuestionnaireV2;
  serviceId: string;
  value: string;
  locale: "en" | "ar";
  onChange: (questionId: string) => void;
  error?: string;
  id?: string;
}) {
  const t = useTranslations("staff");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const { groups, allQuestions } = getEligibleQuestionsGrouped(definition, serviceId, locale, value);
  const selected = allQuestions.find((item) => item.question.id === value);

  const query = search.trim().toLowerCase();
  const filteredGroups = query
    ? groups
        .map((group) => ({
          ...group,
          questions: group.questions.filter((q) => {
            const en = q.question.label.en.toLowerCase();
            const ar = q.question.label.ar.toLowerCase();
            const stepEn = q.stepTitle.toLowerCase();
            const idMatch = q.question.id.toLowerCase();
            return en.includes(query) || ar.includes(query) || stepEn.includes(query) || idMatch.includes(query);
          }),
        }))
        .filter((group) => group.questions.length > 0)
    : groups;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          aria-haspopup="listbox"
          aria-expanded={open}
          data-invalid={Boolean(error) || undefined}
          className={cn(
            "flex w-full items-center justify-between rounded-lg border border-input bg-transparent px-3 py-2 text-start text-sm transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            error && "border-destructive text-destructive focus-visible:ring-destructive/20",
            !selected && "text-muted-foreground",
          )}
        >
          <span className="truncate">{selected ? selected.displayLabel : t("selectQuestion")}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground ms-2 pointer-events-none" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[calc(var(--radix-popover-trigger-width))] min-w-[320px] max-w-full p-2"
      >
        <div className="relative mb-2">
          <Search className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("searchQuestions")}
            className="h-8 ps-8 pe-8 text-sm"
            autoFocus
          />
          {search ? (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute end-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <div className="max-h-60 overflow-y-auto space-y-2">
          {groups.length === 0 ? (
            <p className="p-3 text-xs text-center text-muted-foreground">{t("noEligibleQuestions")}</p>
          ) : filteredGroups.length === 0 ? (
            <p className="p-3 text-xs text-center text-muted-foreground">{t("noSearchResults", { query: search })}</p>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.stepId} className="space-y-1">
                <div className="px-2 py-1 text-xs font-semibold uppercase text-muted-foreground bg-muted/50 rounded">
                  {group.stepTitle}
                </div>
                <div className="space-y-0.5">
                  {group.questions.map((q) => {
                    const isSelected = q.question.id === value;
                    return (
                      <button
                        key={q.question.id}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        className={cn(
                          "w-full text-start px-2 py-1.5 rounded-md text-sm flex items-center justify-between transition-colors",
                          isSelected ? "bg-accent text-accent-foreground font-medium" : "hover:bg-muted/70",
                        )}
                        onClick={() => {
                          onChange(q.question.id);
                          setOpen(false);
                          setSearch("");
                        }}
                      >
                        <span className="truncate">{q.displayLabel}</span>
                        {isSelected ? <Check className="size-4 shrink-0 text-primary ms-2" /> : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function RuleFields({
  definition,
  locale,
  draft,
  catalog,
  validationErrors,
  setValidationErrors,
  onChange,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  draft: EstimateRule;
  catalog: CatalogSnapshot[];
  validationErrors: Record<string, string>;
  setValidationErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onChange: (rule: EstimateRule) => void;
}) {
  const t = useTranslations("staff");
  const questionPickerId = useId();
  const operatorSelectId = useId();

  const question = definition.questions.find((item) => item.id === draft.questionId);
  const operators = question ? operatorsForQuestion(question.type) : [];

  const options =
    question?.id === definition.systemBindings.serviceQuestionId
      ? definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))
      : question?.options?.map((option) => ({ value: option.value, label: copy(option.label, locale) })) ?? [];

  // Filter catalog items to those that match draft.serviceId
  const filteredCatalog = catalog.filter(
    (item) =>
      !item.archived &&
      (item.serviceIds.length === 0 ||
        item.serviceIds.includes(draft.serviceId) ||
        item.id === draft.catalogItemId),
  );

  function handleServiceChange(serviceId: string) {
    onChange({
      ...draft,
      serviceId,
      questionId: "",
      operator: "option_eq",
      optionIds: [],
      value: null,
    });
    setValidationErrors({});
  }

  function handleQuestionChange(questionId: string) {
    const nextQuestion = definition.questions.find((item) => item.id === questionId);
    if (!nextQuestion) {
      onChange({ ...draft, questionId: "", optionIds: [], value: null });
      return;
    }

    const supportedOps = operatorsForQuestion(nextQuestion.type);
    const nextOp = supportedOps.includes(draft.operator)
      ? draft.operator
      : supportedOps[0] ?? "option_eq";

    const validOptionIds =
      nextQuestion.id === definition.systemBindings.serviceQuestionId
        ? definition.services.map((s) => s.id)
        : nextQuestion.options?.map((o) => o.value) ?? [];

    let nextOptionIds = draft.optionIds.filter((id) => validOptionIds.includes(id));
    if (nextOp === "option_eq" && nextOptionIds.length > 1) {
      nextOptionIds = nextOptionIds.slice(0, 1);
    }
    if (nextOp.startsWith("number_")) {
      nextOptionIds = [];
    }

    const nextValue = nextOp.startsWith("number_") ? draft.value : null;

    onChange({
      ...draft,
      questionId,
      operator: nextOp,
      optionIds: nextOptionIds,
      value: nextValue,
    });

    if (validationErrors.questionId || validationErrors.operator || validationErrors.options || validationErrors.value) {
      setValidationErrors((prev) => {
        const copy = { ...prev };
        delete copy.questionId;
        delete copy.operator;
        delete copy.options;
        delete copy.value;
        return copy;
      });
    }
  }

  function handleOperatorChange(operator: RuleOperator) {
    let nextOptionIds = draft.optionIds;
    let nextValue = draft.value;

    if (operator === "option_eq" && nextOptionIds.length > 1) {
      nextOptionIds = nextOptionIds.slice(0, 1);
    }
    if (operator.startsWith("number_")) {
      nextOptionIds = [];
    } else {
      nextValue = null;
    }

    onChange({
      ...draft,
      operator,
      optionIds: nextOptionIds,
      value: nextValue,
    });

    if (validationErrors.operator || validationErrors.options || validationErrors.value) {
      setValidationErrors((prev) => {
        const copy = { ...prev };
        delete copy.operator;
        delete copy.options;
        delete copy.value;
        return copy;
      });
    }
  }

  return (
    <div className="grid max-h-[65vh] gap-3 overflow-y-auto pe-1">
      {/* 1. Service Selection First */}
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{t("selectedService")}</span>
        <OptionSelect
          label={t("selectedService")}
          value={draft.serviceId}
          onValueChange={handleServiceChange}
          options={definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))}
          ariaInvalid={Boolean(validationErrors.serviceId)}
        />
        {validationErrors.serviceId ? (
          <p className="text-sm text-destructive">{validationErrors.serviceId}</p>
        ) : null}
      </label>

      {/* 2. Searchable Question Picker grouped by step */}
      <div className="grid gap-1.5 text-sm">
        <label htmlFor={questionPickerId} className="text-muted-foreground">
          {t("ruleQuestion")}
        </label>
        <SearchableQuestionPicker
          id={questionPickerId}
          definition={definition}
          serviceId={draft.serviceId}
          value={draft.questionId}
          locale={locale}
          onChange={handleQuestionChange}
          error={validationErrors.questionId}
        />
        {validationErrors.questionId ? (
          <p className="text-sm text-destructive">{validationErrors.questionId}</p>
        ) : null}
      </div>

      {/* 3. Operator (labeled "Answer condition") */}
      {operators.length > 0 ? (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleOperator")}</span>
          <OptionSelect
            id={operatorSelectId}
            label={t("ruleOperator")}
            value={draft.operator}
            onValueChange={(op) => handleOperatorChange(op as RuleOperator)}
            options={operators.map((operator) => ({ value: operator, label: t(`operator_${operator}`) }))}
            ariaInvalid={Boolean(validationErrors.operator)}
          />
          {validationErrors.operator ? (
            <p className="text-sm text-destructive">{validationErrors.operator}</p>
          ) : null}
        </label>
      ) : null}

      {/* 4. Value Control based on Operator & Question Type */}
      {draft.operator.startsWith("number_") ? (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleValue")}</span>
          <Input
            value={draft.value ?? ""}
            placeholder={t("enterComparisonValue")}
            aria-invalid={Boolean(validationErrors.value) || undefined}
            onChange={(event) => {
              onChange({ ...draft, value: event.target.value });
              if (validationErrors.value) {
                setValidationErrors((prev) => {
                  const copy = { ...prev };
                  delete copy.value;
                  return copy;
                });
              }
            }}
          />
          {validationErrors.value ? (
            <p className="text-sm text-destructive">{validationErrors.value}</p>
          ) : null}
        </label>
      ) : draft.operator === "option_has" ? (
        <fieldset className="grid gap-1.5 text-sm">
          <legend className="text-muted-foreground">{t("ruleOptions")}</legend>
          <div
            className={cn(
              "grid gap-2 rounded-lg border p-3",
              validationErrors.options && "border-destructive",
            )}
          >
            {options.map((option) => (
              <label key={option.value} className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.optionIds.includes(option.value)}
                  onChange={(event) => {
                    const next = event.target.checked
                      ? [...draft.optionIds, option.value]
                      : draft.optionIds.filter((id) => id !== option.value);
                    onChange({ ...draft, optionIds: next });
                    if (validationErrors.options) {
                      setValidationErrors((prev) => {
                        const copy = { ...prev };
                        delete copy.options;
                        return copy;
                      });
                    }
                  }}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          {validationErrors.options ? (
            <p className="text-sm text-destructive">{validationErrors.options}</p>
          ) : null}
        </fieldset>
      ) : draft.questionId ? (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleOptions")}</span>
          <OptionSelect
            label={t("ruleOptions")}
            value={draft.optionIds[0] || ""}
            placeholder={t("selectOption")}
            onValueChange={(optionId) => {
              onChange({ ...draft, optionIds: optionId ? [optionId] : [] });
              if (validationErrors.options) {
                setValidationErrors((prev) => {
                  const copy = { ...prev };
                  delete copy.options;
                  return copy;
                });
              }
            }}
            options={options}
            ariaInvalid={Boolean(validationErrors.options)}
          />
          {validationErrors.options ? (
            <p className="text-sm text-destructive">{validationErrors.options}</p>
          ) : null}
        </label>
      ) : null}

      {/* 5. Catalog Item Picker */}
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{t("catalogItem")}</span>
        <OptionSelect
          label={t("catalogItem")}
          value={draft.catalogItemId || ""}
          placeholder={t("selectCatalogItem")}
          onValueChange={(catalogItemId) => {
            onChange({ ...draft, catalogItemId });
            if (validationErrors.catalogItemId) {
              setValidationErrors((prev) => {
                const copy = { ...prev };
                delete copy.catalogItemId;
                return copy;
              });
            }
          }}
          options={filteredCatalog.map((item) => ({ value: item.id, label: item.internalName }))}
          ariaInvalid={Boolean(validationErrors.catalogItemId)}
        />
        {validationErrors.catalogItemId ? (
          <p className="text-sm text-destructive">{validationErrors.catalogItemId}</p>
        ) : null}
      </label>

      {/* 6. Enabled Toggle */}
      <label className="flex items-center gap-2 text-sm cursor-pointer">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
        />
        <span>{t("ruleEnabled")}</span>
      </label>
    </div>
  );
}
