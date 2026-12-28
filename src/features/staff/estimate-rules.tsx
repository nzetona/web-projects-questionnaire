"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowRight, Check, ChevronDown, Info, Plus, Search, X } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { catalogPriceSummary } from "@/features/estimates/catalog-display";
import { formatAed, type BillingFrequency, type BillingParty, type PricingMethod } from "@/features/estimates/money";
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
import { useConfirmDialog } from "./confirm-dialog";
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
  const { ask, confirm } = useConfirmDialog();
  const [catalog, setCatalog] = useState<CatalogSnapshot[]>([]);
  const [hourlyRate, setHourlyRate] = useState<string | null>(null);
  const [draft, setDraft] = useState<EstimateRule | null>(null);
  const [initialDraftSnapshot, setInitialDraftSnapshot] = useState<string | null>(null);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickCreateKey, setQuickCreateKey] = useState(0);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState(serviceFilter ?? "all");
  const allRules = estimateRulesOf(definition);
  const rules = filter === "all" ? allRules : allRules.filter((rule) => rule.serviceId === filter);
  const groupedRules = useMemo(() => {
    const groups: {
      key: string;
      serviceId: string;
      questionId: string;
      rules: EstimateRule[];
    }[] = [];
    const byKey = new Map<string, (typeof groups)[number]>();
    for (const rule of rules) {
      const key = filter === "all" ? `${rule.serviceId}:${rule.questionId}` : rule.questionId;
      const existing = byKey.get(key);
      if (existing) {
        existing.rules.push(rule);
      } else {
        const entry = { key, serviceId: rule.serviceId, questionId: rule.questionId, rules: [rule] };
        byKey.set(key, entry);
        groups.push(entry);
      }
    }
    return groups;
  }, [rules, filter]);
  const unpricedChoiceCount = useMemo(() => {
    const isChoice = (type: QuestionDefinition["type"]) =>
      type === "single_choice" || type === "single_choice_cards" || type === "multi_choice";
    const serviceIds = filter === "all" ? definition.services.map((s) => s.id) : [filter];
    let count = 0;
    for (const sid of serviceIds) {
      const { allQuestions } = getEligibleQuestionsGrouped(definition, sid, locale);
      const pricedIds = new Set(allRules.filter((r) => r.serviceId === sid).map((r) => r.questionId));
      for (const entry of allQuestions) {
        if (isChoice(entry.question.type) && !pricedIds.has(entry.question.id)) {
          count += 1;
        }
      }
    }
    return count;
  }, [allRules, definition, filter, locale]);
  const isDraftDirty =
    draft !== null &&
    initialDraftSnapshot !== null &&
    JSON.stringify(draft) !== initialDraftSnapshot;

  useEffect(() => {
    let ignore = false;
    void fetch("/api/staff/pricing")
      .then(async (response) => (response.ok ? response.json() : null))
      .then((body: { hourlyRate?: string | null; items?: CatalogSnapshot[] } | null) => {
        if (!ignore && body) {
          if (body.items) setCatalog(body.items);
          setHourlyRate(body.hourlyRate ?? null);
        }
      });
    return () => {
      ignore = true;
    };
  }, []);

  function openQuickCreate() {
    setQuickCreateKey((current) => current + 1);
    setQuickCreateOpen(true);
  }

  function handleQuickCreated(item: CatalogSnapshot) {
    setCatalog((current) => {
      const merged = current.some((entry) => entry.id === item.id)
        ? current.map((entry) => (entry.id === item.id ? item : entry))
        : [...current, item];
      return [...merged].sort((left, right) => left.internalName.localeCompare(right.internalName));
    });
    setDraft((current) => (current ? { ...current, catalogItemId: item.id } : current));
    setValidationErrors((prev) => {
      if (!prev.catalogItemId) return prev;
      const next = { ...prev };
      delete next.catalogItemId;
      return next;
    });
    setQuickCreateOpen(false);
  }

  function save(next: EstimateRule[]) {
    onChange({ ...definition, estimateRules: next });
  }

  function openNew() {
    const serviceId = (filter !== "all" ? filter : undefined) || serviceFilter || definition.services[0]?.id || "";
    const next: EstimateRule = {
      id: crypto.randomUUID(),
      serviceId,
      questionId: "",
      operator: "option_eq",
      optionIds: [],
      value: null,
      catalogItemId: "",
      enabled: true,
    };
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setValidationErrors({});
  }

  function editRule(rule: EstimateRule) {
    const next = { ...rule };
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setValidationErrors({});
  }

  function cancel() {
    setDraft(null);
    setInitialDraftSnapshot(null);
    setValidationErrors({});
  }

  function requestCancel() {
    if (!isDraftDirty) {
      cancel();
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: cancel,
    });
  }

  function confirmRemoveRule(rule: EstimateRule) {
    ask({
      title: t("removeRuleTitle"),
      message: t("removeRuleConfirm"),
      confirmLabel: t("removeLine"),
      cancelLabel: t("cancel"),
      destructive: true,
      onConfirm: () => save(allRules.filter((item) => item.id !== rule.id)),
    });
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
    setInitialDraftSnapshot(null);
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
          <Button type="button" size="sm" variant="outline" onClick={openNew}>
            {t("addRule")}
          </Button>
        </div>
      </div>
      {unpricedChoiceCount > 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          <Info className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t("unpricedChoiceQuestions", { count: unpricedChoiceCount })}</span>
        </p>
      ) : null}
      {rules.length === 0 ? <p className="text-sm text-muted-foreground">{t("noRules")}</p> : null}
      {groupedRules.length > 0 ? (
        <div className="grid gap-3">
          {groupedRules.map((group) => {
            const question = definition.questions.find((item) => item.id === group.questionId);
            const service = definition.services.find((s) => s.id === group.serviceId);
            const optionsMap = new Map<string, string>();
            if (question?.id === definition.systemBindings.serviceQuestionId) {
              definition.services.forEach((s) => optionsMap.set(s.id, copy(s.label, locale)));
            } else {
              question?.options?.forEach((o) => optionsMap.set(o.value, copy(o.label, locale)));
            }
            return (
              <div key={group.key} className="overflow-hidden rounded-xl border bg-card">
                <div className="flex flex-wrap items-center gap-2 border-b bg-muted/30 px-3 py-2 text-sm">
                  {service && filter === "all" ? (
                    <Badge variant="outline" className="font-normal">
                      {copy(service.label, locale)}
                    </Badge>
                  ) : null}
                  <span className="font-medium">
                    {question ? copy(question.label, locale) : group.questionId}
                  </span>
                </div>
                <ul className="divide-y">
                  {group.rules.map((rule) => {
                    const item = catalog.find((entry) => entry.id === rule.catalogItemId);
                    let conditionDetail = "";
                    if (rule.operator === "option_eq" || rule.operator === "option_has") {
                      conditionDetail = rule.optionIds.map((id) => optionsMap.get(id) ?? id).join(", ");
                    } else if (rule.value) {
                      conditionDetail = rule.value;
                    }
                    const priceLabel = item ? formatCatalogPrice(item, hourlyRate, t) : null;
                    return (
                      <li
                        key={rule.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm"
                      >
                        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-muted-foreground">
                            {t(`operator_${rule.operator}`)}
                            {conditionDetail ? `: ${conditionDetail}` : ""}
                          </span>
                          <ArrowRight className="inline size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                          <span className="font-medium text-foreground">{item?.internalName ?? rule.catalogItemId}</span>
                          {priceLabel ? (
                            <span className="text-xs text-muted-foreground tabular-nums">{priceLabel}</span>
                          ) : null}
                          {!rule.enabled ? (
                            <Badge variant="muted">{t("inactive")}</Badge>
                          ) : null}
                        </div>
                        <span className="flex shrink-0 gap-1">
                          <Button type="button" size="sm" variant="ghost" onClick={() => editRule(rule)}>
                            {t("edit")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive-outline"
                            onClick={() => confirmRemoveRule(rule)}
                          >
                            {t("removeLine")}
                          </Button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      ) : null}
      <Dialog
        open={draft !== null}
        onOpenChange={(open) => {
          if (!open) requestCancel();
        }}
      >
        <DialogContent className="sm:max-w-xl" persistent onEscapeKeyDown={() => requestCancel()}>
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
              hourlyRate={hourlyRate}
              validationErrors={validationErrors}
              setValidationErrors={setValidationErrors}
              onChange={setDraft}
              onQuickCreate={openQuickCreate}
            />
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={requestCancel}>
              {t("cancel")}
            </Button>
            <Button type="button" onClick={commit}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <QuickCatalogItemDialog
        key={quickCreateKey}
        open={quickCreateOpen}
        hourlyRate={hourlyRate}
        onOpenChange={setQuickCreateOpen}
        onCreated={handleQuickCreated}
      />
      {confirm}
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
  ariaDescribedBy,
  id,
}: {
  definition: QuestionnaireV2;
  serviceId: string;
  value: string;
  locale: "en" | "ar";
  onChange: (questionId: string) => void;
  error?: string;
  ariaDescribedBy?: string;
  id?: string;
}) {
  const t = useTranslations("staff");
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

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

  const flatVisible = filteredGroups.flatMap((group) => group.questions);
  const effectiveActiveIndex =
    flatVisible.length === 0
      ? -1
      : activeIndex >= 0 && activeIndex < flatVisible.length
        ? activeIndex
        : 0;

  function selectQuestion(questionId: string) {
    onChange(questionId);
    setOpen(false);
    setSearch("");
    setActiveIndex(-1);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (flatVisible.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (effectiveActiveIndex + 1) % flatVisible.length;
      setActiveIndex(next);
      optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (effectiveActiveIndex - 1 + flatVisible.length) % flatVisible.length;
      setActiveIndex(next);
      optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = flatVisible[effectiveActiveIndex];
      if (target) selectQuestion(target.question.id);
    }
  }

  let runningIndex = 0;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          const selectedIdx = flatVisible.findIndex((item) => item.question.id === value);
          setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
        } else {
          setActiveIndex(-1);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={ariaDescribedBy}
          data-invalid={Boolean(error) || undefined}
          className={cn(
            "flex w-full items-center justify-between rounded-lg border border-input bg-transparent px-3 py-2 text-start text-sm transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            error && "border-destructive text-destructive focus-visible:ring-destructive/20",
            !selected && "text-muted-foreground",
          )}
        >
          <span className="truncate">{selected ? selected.displayLabel : t("selectQuestion")}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground ms-2 pointer-events-none" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[calc(var(--radix-popover-trigger-width))] min-w-[320px] max-w-[calc(100vw-2rem)] p-2"
      >
        <div className="relative mb-2">
          <Search className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            aria-controls={listboxId}
            aria-activedescendant={effectiveActiveIndex >= 0 ? `${listboxId}-opt-${effectiveActiveIndex}` : undefined}
            placeholder={t("searchQuestions")}
            className="h-8 ps-8 pe-8 text-sm"
            autoFocus
          />
          {search ? (
            <button
              type="button"
              aria-label={t("clearSearch")}
              onClick={() => {
                setSearch("");
                setActiveIndex(0);
              }}
              className="absolute end-2 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground hover:text-foreground p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div id={listboxId} role="listbox" aria-label={t("ruleQuestion")} className="max-h-60 overflow-y-auto space-y-2">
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
                    const optIndex = runningIndex++;
                    const isActive = optIndex === effectiveActiveIndex;
                    return (
                      <button
                        key={q.question.id}
                        ref={(el) => { optionRefs.current[optIndex] = el; }}
                        id={`${listboxId}-opt-${optIndex}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-active={isActive || undefined}
                        className={cn(
                          "w-full text-start px-2 py-1.5 rounded-md text-sm flex items-center justify-between transition-colors",
                          isSelected ? "bg-accent text-accent-foreground font-medium" : isActive ? "bg-muted" : "hover:bg-muted/70",
                        )}
                        onMouseEnter={() => setActiveIndex(optIndex)}
                        onClick={() => selectQuestion(q.question.id)}
                      >
                        <span className="truncate">{q.displayLabel}</span>
                        {isSelected ? <Check className="size-4 shrink-0 text-primary ms-2" aria-hidden="true" /> : null}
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

function formatCatalogPrice(
  item: CatalogSnapshot,
  hourlyRate: string | null,
  t: ReturnType<typeof useTranslations>,
): string {
  const price = catalogPriceSummary(item, hourlyRate);
  const freq = t(
    item.billingFrequency === "once"
      ? "frequencyOnce"
      : item.billingFrequency === "monthly"
        ? "frequencyMonthly"
        : "frequencyYearly",
  );
  if (price.kind === "missing") return t("needsPricing");
  if (price.kind === "fixed") return `${price.amount} · ${freq}`;
  return `${price.amount} (${price.hours} × ${price.rate}) · ${freq}`;
}

function SearchableCatalogPicker({
  id,
  items,
  value,
  locale,
  hourlyRate,
  onChange,
  onQuickCreate,
  error,
  ariaDescribedBy,
}: {
  id?: string;
  items: CatalogSnapshot[];
  value: string;
  locale: "en" | "ar";
  hourlyRate: string | null;
  onChange: (catalogItemId: string) => void;
  onQuickCreate: () => void;
  error?: string;
  ariaDescribedBy?: string;
}) {
  const t = useTranslations("staff");
  const listboxId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);

  const selected = items.find((item) => item.id === value);
  const query = search.trim().toLowerCase();
  const filtered = query
    ? items.filter((item) => {
        const hay = `${item.internalName} ${item.description.en} ${item.description.ar}`.toLowerCase();
        return hay.includes(query);
      })
    : items;

  const effectiveActiveIndex =
    filtered.length === 0
      ? -1
      : activeIndex >= 0 && activeIndex < filtered.length
        ? activeIndex
        : 0;

  function selectItem(itemId: string) {
    onChange(itemId);
    setOpen(false);
    setSearch("");
    setActiveIndex(-1);
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (filtered.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (effectiveActiveIndex + 1) % filtered.length;
      setActiveIndex(next);
      optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = (effectiveActiveIndex - 1 + filtered.length) % filtered.length;
      setActiveIndex(next);
      optionRefs.current[next]?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = filtered[effectiveActiveIndex];
      if (target) selectItem(target.id);
    }
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          const selectedIdx = filtered.findIndex((item) => item.id === value);
          setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);
        } else {
          setActiveIndex(-1);
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          id={id}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={ariaDescribedBy}
          data-invalid={Boolean(error) || undefined}
          className={cn(
            "flex w-full items-center justify-between rounded-lg border border-input bg-transparent px-3 py-2 text-start text-sm transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
            error && "border-destructive text-destructive focus-visible:ring-destructive/20",
            !selected && "text-muted-foreground",
          )}
        >
          <span className="truncate">{selected ? selected.internalName : t("selectCatalogItem")}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground ms-2 pointer-events-none" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[calc(var(--radix-popover-trigger-width))] min-w-[320px] max-w-[calc(100vw-2rem)] p-2"
      >
        <div className="relative mb-2">
          <Search className="absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground pointer-events-none" aria-hidden="true" />
          <Input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            aria-controls={listboxId}
            aria-activedescendant={effectiveActiveIndex >= 0 ? `${listboxId}-opt-${effectiveActiveIndex}` : undefined}
            placeholder={t("searchCatalogItems")}
            className="h-8 ps-8 pe-8 text-sm"
            autoFocus
          />
          {search ? (
            <button
              type="button"
              aria-label={t("clearSearch")}
              onClick={() => {
                setSearch("");
                setActiveIndex(0);
              }}
              className="absolute end-2 top-1/2 -translate-y-1/2 rounded-sm text-muted-foreground hover:text-foreground p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div id={listboxId} role="listbox" aria-label={t("catalogItem")} className="max-h-60 overflow-y-auto space-y-1">
          {items.length === 0 ? (
            <p className="p-3 text-xs text-center text-muted-foreground">{t("noCatalogItems")}</p>
          ) : filtered.length === 0 ? (
            <p className="p-3 text-xs text-center text-muted-foreground">{t("catalogEmpty")}</p>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = item.id === value;
              const isActive = idx === effectiveActiveIndex;
              return (
                <button
                  key={item.id}
                  ref={(el) => { optionRefs.current[idx] = el; }}
                  id={`${listboxId}-opt-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-active={isActive || undefined}
                  className={cn(
                    "w-full text-start px-2 py-1.5 rounded-md text-sm flex items-start justify-between gap-2 transition-colors",
                    isSelected ? "bg-accent text-accent-foreground" : isActive ? "bg-muted" : "hover:bg-muted/70",
                  )}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => selectItem(item.id)}
                >
                  <div className="min-w-0 flex-1 grid gap-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-medium">{item.internalName}</span>
                      {!item.active ? (
                        <Badge variant="secondary" className="text-[11px]">
                          {t("inactive")}
                        </Badge>
                      ) : null}
                      {item.archived ? (
                        <Badge variant="outline" className="text-[11px]">
                          {t("statusArchived")}
                        </Badge>
                      ) : null}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{copy(item.description, locale)}</p>
                    <p className="text-xs text-muted-foreground">{formatCatalogPrice(item, hourlyRate, t)}</p>
                  </div>
                  {isSelected ? <Check className="size-4 shrink-0 text-primary mt-0.5" aria-hidden="true" /> : null}
                </button>
              );
            })
          )}
        </div>
        <div className="mt-2 border-t pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start"
            onClick={() => {
              setOpen(false);
              onQuickCreate();
            }}
          >
            <Plus className="size-3.5" data-icon="inline-start" />
            {t("newCatalogItem")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function QuickCatalogItemDialog({
  open,
  hourlyRate,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  hourlyRate: string | null;
  onOpenChange: (open: boolean) => void;
  onCreated: (item: CatalogSnapshot) => void;
}) {
  const t = useTranslations("staff");
  const { ask, confirm } = useConfirmDialog();
  const idPrefix = useId();
  const [internalName, setInternalName] = useState("");
  const [descriptionEn, setDescriptionEn] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [pricingMethod, setPricingMethod] = useState<PricingMethod>("fixed");
  const [fixedAmount, setFixedAmount] = useState("");
  const [defaultHours, setDefaultHours] = useState("");
  const [hourlyRateOverride, setHourlyRateOverride] = useState<string | null>(null);
  const [billingFrequency, setBillingFrequency] = useState<BillingFrequency>("once");
  const [billingParty, setBillingParty] = useState<BillingParty>("effective");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<"internalName" | "descriptionEn" | "descriptionAr" | "hourlyRateOverride", string>>>({});

  const isDirty =
    internalName !== "" ||
    descriptionEn !== "" ||
    descriptionAr !== "" ||
    pricingMethod !== "fixed" ||
    fixedAmount !== "" ||
    defaultHours !== "" ||
    hourlyRateOverride !== null ||
    billingFrequency !== "once" ||
    billingParty !== "effective";

  function requestClose() {
    if (pending) return;
    if (!isDirty) {
      onOpenChange(false);
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: () => onOpenChange(false),
    });
  }

  const errorIdFor = (field: string) => `${idPrefix}-${field}-error`;

  const previewSummary = catalogPriceSummary(
    {
      pricingMethod,
      defaultHours: pricingMethod === "hourly" ? defaultHours : null,
      hourlyRateOverride: pricingMethod === "hourly" ? hourlyRateOverride : null,
      fixedAmount: pricingMethod === "fixed" ? fixedAmount : null,
    },
    hourlyRate,
  );

  async function saveQuickItem() {
    const nextFieldErrors: Partial<Record<"internalName" | "descriptionEn" | "descriptionAr" | "hourlyRateOverride", string>> = {};
    if (!internalName.trim()) nextFieldErrors.internalName = t("catalogRequired");
    if (!descriptionEn.trim()) nextFieldErrors.descriptionEn = t("catalogRequired");
    if (!descriptionAr.trim()) nextFieldErrors.descriptionAr = t("catalogRequired");
    if (nextFieldErrors.internalName || nextFieldErrors.descriptionEn || nextFieldErrors.descriptionAr) {
      setFieldErrors(nextFieldErrors);
      setError(t("catalogRequired"));
      return;
    }
    if (pricingMethod === "hourly" && hourlyRateOverride !== null && !hourlyRateOverride.trim()) {
      setFieldErrors({ hourlyRateOverride: t("catalogCustomRateRequired") });
      setError(t("catalogCustomRateRequired"));
      return;
    }

    setPending(true);
    setError("");
    setFieldErrors({});
    try {
      const response = await fetch("/api/staff/pricing", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          internalName: internalName.trim(),
          descriptionEn: descriptionEn.trim(),
          descriptionAr: descriptionAr.trim(),
          serviceIds: [],
          active: true,
          showOnProposal: true,
          pricingMethod,
          billingFrequency,
          billingParty,
          defaultHours: pricingMethod === "hourly" && defaultHours.trim() ? defaultHours.trim() : null,
          hourlyRateOverride:
            pricingMethod === "hourly" && hourlyRateOverride !== null && hourlyRateOverride.trim()
              ? hourlyRateOverride.trim()
              : null,
          fixedAmount: pricingMethod === "fixed" && fixedAmount.trim() ? fixedAmount.trim() : null,
          internalNotes: null,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error === "forbidden" ? t("deniedBody") : t("saveFailed"));
        return;
      }
      const body = (await response.json().catch(() => null)) as { id?: string; item?: CatalogSnapshot | null } | null;
      if (body?.item) {
        onCreated(body.item);
        return;
      }
      if (body?.id) {
        const refreshed = await fetch("/api/staff/pricing").then(async (res) => (res.ok ? res.json() : null)) as {
          items?: CatalogSnapshot[];
        } | null;
        const found = refreshed?.items?.find((entry) => entry.id === body.id);
        if (found) {
          onCreated(found);
          return;
        }
      }
      setError(t("saveFailed"));
    } catch {
      setError(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) requestClose(); }}>
      <DialogContent className="sm:max-w-lg" persistent onEscapeKeyDown={() => requestClose()}>
        <DialogHeader>
          <DialogTitle>{t("quickCreateCatalogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="grid max-h-[60vh] gap-3 overflow-y-auto pe-1">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              {t("internalName")}
              <span className="text-destructive"> *</span>
            </span>
            <Input
              value={internalName}
              aria-invalid={Boolean(fieldErrors.internalName) || undefined}
              aria-describedby={fieldErrors.internalName ? errorIdFor("internalName") : undefined}
              onChange={(event) => {
                setInternalName(event.target.value);
                setFieldErrors((prev) => ({ ...prev, internalName: undefined }));
              }}
            />
            {fieldErrors.internalName ? (
              <span id={errorIdFor("internalName")} role="alert" className="text-xs text-destructive">
                {fieldErrors.internalName}
              </span>
            ) : null}
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              {t("descriptionEnglish")}
              <span className="text-destructive"> *</span>
            </span>
            <Textarea
              dir="ltr"
              rows={2}
              value={descriptionEn}
              aria-invalid={Boolean(fieldErrors.descriptionEn) || undefined}
              aria-describedby={fieldErrors.descriptionEn ? errorIdFor("descriptionEn") : undefined}
              onChange={(event) => {
                setDescriptionEn(event.target.value);
                setFieldErrors((prev) => ({ ...prev, descriptionEn: undefined }));
              }}
            />
            {fieldErrors.descriptionEn ? (
              <span id={errorIdFor("descriptionEn")} role="alert" className="text-xs text-destructive">
                {fieldErrors.descriptionEn}
              </span>
            ) : null}
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">
              {t("descriptionArabic")}
              <span className="text-destructive"> *</span>
            </span>
            <Textarea
              dir="rtl"
              rows={2}
              value={descriptionAr}
              aria-invalid={Boolean(fieldErrors.descriptionAr) || undefined}
              aria-describedby={fieldErrors.descriptionAr ? errorIdFor("descriptionAr") : undefined}
              onChange={(event) => {
                setDescriptionAr(event.target.value);
                setFieldErrors((prev) => ({ ...prev, descriptionAr: undefined }));
              }}
            />
            {fieldErrors.descriptionAr ? (
              <span id={errorIdFor("descriptionAr")} role="alert" className="text-xs text-destructive">
                {fieldErrors.descriptionAr}
              </span>
            ) : null}
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">{t("pricingMethod")}</span>
              <OptionSelect
                label={t("pricingMethod")}
                value={pricingMethod}
                onValueChange={(value) => {
                  setPricingMethod(value as PricingMethod);
                  setHourlyRateOverride(null);
                }}
                options={[
                  { value: "fixed", label: t("pricingFixed") },
                  { value: "hourly", label: t("pricingHourly") },
                ]}
              />
            </label>
            {pricingMethod === "fixed" ? (
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">{t("amountAed")}</span>
                <Input value={fixedAmount} inputMode="decimal" onChange={(event) => setFixedAmount(event.target.value)} />
              </label>
            ) : (
              <label className="grid gap-1.5 text-sm">
                <span className="font-medium">{t("estimatedHours")}</span>
                <Input value={defaultHours} inputMode="decimal" onChange={(event) => setDefaultHours(event.target.value)} />
              </label>
            )}
          </div>
          {pricingMethod === "hourly" ? (
            <div className="grid gap-2">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4"
                  checked={hourlyRateOverride === null}
                  onChange={(event) => setHourlyRateOverride(event.target.checked ? null : "")}
                />
                <span>{t("useDefaultRate")}</span>
              </label>
              {hourlyRateOverride === null ? (
                <p className="text-xs text-muted-foreground">
                  {hourlyRate ? t("currentDefaultRate", { rate: formatAed(hourlyRate) }) : t("rateMissing")}
                </p>
              ) : (
                <label className="grid gap-1.5 text-sm">
                  <span className="font-medium">{t("customHourlyRate")}</span>
                  <Input
                    value={hourlyRateOverride}
                    inputMode="decimal"
                    aria-invalid={Boolean(fieldErrors.hourlyRateOverride) || undefined}
                    aria-describedby={fieldErrors.hourlyRateOverride ? errorIdFor("hourlyRateOverride") : undefined}
                    onChange={(event) => {
                      setHourlyRateOverride(event.target.value);
                      setFieldErrors((prev) => ({ ...prev, hourlyRateOverride: undefined }));
                    }}
                  />
                  {fieldErrors.hourlyRateOverride ? (
                    <span id={errorIdFor("hourlyRateOverride")} role="alert" className="text-xs text-destructive">
                      {fieldErrors.hourlyRateOverride}
                    </span>
                  ) : null}
                </label>
              )}
            </div>
          ) : null}
          <div className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{t("calculatedPrice")}: </span>
            {previewSummary.kind === "missing"
              ? t(
                  previewSummary.reason === "missing_hours"
                    ? "missingHoursHelp"
                    : previewSummary.reason === "missing_rate"
                      ? "missingRateHelp"
                      : "missingAmountHelp",
                )
              : previewSummary.kind === "fixed"
                ? previewSummary.amount
                : t("hourlySummary", {
                    hours: previewSummary.hours,
                    rate: previewSummary.rate,
                    amount: previewSummary.amount,
                  })}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">{t("billingFrequency")}</span>
              <OptionSelect
                label={t("billingFrequency")}
                value={billingFrequency}
                onValueChange={(value) => setBillingFrequency(value as BillingFrequency)}
                options={[
                  { value: "once", label: t("frequencyOnce") },
                  { value: "monthly", label: t("frequencyMonthly") },
                  { value: "yearly", label: t("frequencyYearly") },
                ]}
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">{t("billingParty")}</span>
              <OptionSelect
                label={t("billingParty")}
                value={billingParty}
                onValueChange={(value) => setBillingParty(value as BillingParty)}
                options={[
                  { value: "effective", label: t("partyEffective") },
                  { value: "provider", label: t("partyProvider") },
                ]}
              />
            </label>
          </div>
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={requestClose}>
            {t("cancel")}
          </Button>
          <Button type="button" disabled={pending} onClick={() => void saveQuickItem()}>
            {t("addCatalogItem")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {confirm}
    </>
  );
}

function RuleFields({
  definition,
  locale,
  draft,
  catalog,
  hourlyRate,
  validationErrors,
  setValidationErrors,
  onChange,
  onQuickCreate,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  draft: EstimateRule;
  catalog: CatalogSnapshot[];
  hourlyRate: string | null;
  validationErrors: Record<string, string>;
  setValidationErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onChange: (rule: EstimateRule) => void;
  onQuickCreate: () => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const questionPickerId = useId();
  const operatorSelectId = useId();
  const catalogPickerId = useId();
  const errorIdFor = (field: string) => `${idPrefix}-${field}-error`;

  const question = definition.questions.find((item) => item.id === draft.questionId);
  const operators = question ? operatorsForQuestion(question.type) : [];

  const options =
    question?.id === definition.systemBindings.serviceQuestionId
      ? definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))
      : question?.options?.map((option) => ({ value: option.value, label: copy(option.label, locale) })) ?? [];

  const availableCatalog = catalog.filter(
    (item) => !item.archived || item.id === draft.catalogItemId,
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
          ariaDescribedBy={validationErrors.serviceId ? errorIdFor("serviceId") : undefined}
        />
        {validationErrors.serviceId ? (
          <p id={errorIdFor("serviceId")} role="alert" className="text-sm text-destructive">{validationErrors.serviceId}</p>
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
          ariaDescribedBy={validationErrors.questionId ? errorIdFor("questionId") : undefined}
        />
        {validationErrors.questionId ? (
          <p id={errorIdFor("questionId")} role="alert" className="text-sm text-destructive">{validationErrors.questionId}</p>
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
            ariaDescribedBy={validationErrors.operator ? errorIdFor("operator") : undefined}
          />
          {validationErrors.operator ? (
            <p id={errorIdFor("operator")} role="alert" className="text-sm text-destructive">{validationErrors.operator}</p>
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
            aria-describedby={validationErrors.value ? errorIdFor("value") : undefined}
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
            <p id={errorIdFor("value")} role="alert" className="text-sm text-destructive">{validationErrors.value}</p>
          ) : null}
        </label>
      ) : draft.operator === "option_has" ? (
        <fieldset
          className="grid gap-1.5 text-sm"
          aria-invalid={Boolean(validationErrors.options) || undefined}
          aria-describedby={validationErrors.options ? errorIdFor("options") : undefined}
        >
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
            <p id={errorIdFor("options")} role="alert" className="text-sm text-destructive">{validationErrors.options}</p>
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
            ariaDescribedBy={validationErrors.options ? errorIdFor("options") : undefined}
          />
          {validationErrors.options ? (
            <p id={errorIdFor("options")} role="alert" className="text-sm text-destructive">{validationErrors.options}</p>
          ) : null}
        </label>
      ) : null}

      {/* 5. Catalog Item Picker */}
      <div className="grid gap-1.5 text-sm">
        <label htmlFor={catalogPickerId} className="text-muted-foreground">
          {t("catalogItem")}
        </label>
        <SearchableCatalogPicker
          id={catalogPickerId}
          items={availableCatalog}
          value={draft.catalogItemId || ""}
          locale={locale}
          hourlyRate={hourlyRate}
          onQuickCreate={onQuickCreate}
          onChange={(catalogItemId) => {
            onChange({ ...draft, catalogItemId });
            if (validationErrors.catalogItemId) {
              setValidationErrors((prev) => {
                const copy = { ...prev };
                delete copy.catalogItemId;
                return copy;
              });
            }
          }}
          error={validationErrors.catalogItemId}
          ariaDescribedBy={validationErrors.catalogItemId ? errorIdFor("catalogItemId") : undefined}
        />
        {validationErrors.catalogItemId ? (
          <p id={errorIdFor("catalogItemId")} role="alert" className="text-sm text-destructive">{validationErrors.catalogItemId}</p>
        ) : null}
      </div>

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
