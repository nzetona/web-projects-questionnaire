"use client";

import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlertTriangle, ArrowRight, ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { useConfirmDialog } from "@/features/staff/confirm-dialog";
import { OptionSelect } from "@/features/staff/option-select";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { countryLabel, isValidCountryCode } from "@/features/questionnaire/countries";
import { CountryMultiPicker } from "@/features/questionnaire/country-picker";
import { LIMITS, type Condition, type QuestionType } from "@/features/questionnaire/types";
import {
  createOptionId,
  earlierQuestionsInStep,
  findVisibilityConditionIssues,
  isQuestionEligibleForRules,
  rulesReferencingQuestion,
  type QuestionnaireV2,
  type QuestionDefinition,
} from "@/features/questionnaire/v2";
import {
  choiceType,
  earlierQuestionIds,
  operatorsFor,
  readBuilder,
  referencingQuestions,
  writeBuilder,
  type ConditionBuilder,
  type ConditionRule,
  type PlacementDraft,
} from "./questionnaire-edit";

type DialogTab = "content" | "answer" | "placement" | "conditions";
type Issue = { tab: DialogTab; field: string; message: string };

const fieldClass = "grid gap-1.5";

function copy(value: { en: string; ar: string }, locale: "en" | "ar") {
  return value[locale] || value.en;
}

function Field({
  label,
  required,
  error,
  errorId,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  errorId?: string;
  children: ReactNode;
}) {
  return (
    <label className={fieldClass}>
      <span className="text-sm font-medium">
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </span>
      {children}
      {error ? (
        <span id={errorId} className="text-sm text-destructive" role="alert">
          {error}
        </span>
      ) : null}
    </label>
  );
}

function answerTypeName(type: QuestionType, t: ReturnType<typeof useTranslations>) {
  switch (type) {
    case "short_text":
      return t("answerShortText");
    case "long_text":
      return t("answerLongText");
    case "single_choice":
      return t("answerSingleChoice");
    case "single_choice_cards":
      return t("answerChoiceCards");
    case "multi_choice":
      return t("answerMultipleChoice");
    case "country_multi":
      return t("answerCountryMulti");
    case "url":
      return t("answerUrl");
    case "url_list":
      return t("answerUrlList");
    case "email":
      return t("answerEmail");
    case "phone":
      return t("answerPhone");
  }
}

function limitNote(type: QuestionType, t: ReturnType<typeof useTranslations>) {
  if (type === "short_text") return t("limitShort", { count: LIMITS.shortText });
  if (type === "long_text") return t("limitLong", { count: LIMITS.longText });
  if (type === "url") return t("limitUrl", { count: LIMITS.url });
  if (type === "url_list") return t("limitLinks", { count: LIMITS.urlSlots });
  if (type === "email") return t("limitEmail", { count: LIMITS.email });
  if (type === "phone") return t("limitPhone", { count: LIMITS.phone });
  return "";
}

export function questionIssues(
  definition: QuestionnaireV2,
  question: QuestionDefinition,
  placements: PlacementDraft[],
  t: ReturnType<typeof useTranslations>,
): Issue[] {
  const issues: Issue[] = [];
  const selector = question.id === definition.systemBindings.serviceQuestionId;
  const contact = question.id === definition.systemBindings.contactNameQuestionId || question.id === definition.systemBindings.contactEmailQuestionId;
  if (!question.label.en.trim()) issues.push({ tab: "content", field: "en", message: t("questionTextRequired") });
  if (!question.label.ar.trim()) issues.push({ tab: "content", field: "ar", message: t("questionTextRequired") });
  if ((question.help?.en.trim() && !question.help.ar.trim()) || (question.help?.ar.trim() && !question.help.en.trim())) {
    issues.push({ tab: "content", field: "help", message: t("helpBothLanguages") });
  }
  if (selector && (question.type !== "single_choice_cards" || !question.required)) {
    issues.push({ tab: "answer", field: "type", message: t("protectedAnswer") });
  }
  if (contact && !question.required) issues.push({ tab: "answer", field: "required", message: t("protectedAnswer") });
  if (question.eligibleForEstimateRules === false && rulesReferencingQuestion(definition, question.id).length > 0) {
    issues.push({ tab: "answer", field: "eligibleForEstimateRules", message: t("cannotDisableEligibleRules") });
  }
  if (question.type === "multi_choice") {
    const count = question.options?.length ?? 0;
    if (question.maxNormal !== undefined && (!Number.isInteger(question.maxNormal) || question.maxNormal < 1 || question.maxNormal > count)) {
      issues.push({ tab: "answer", field: "limit", message: t("selectionLimitInvalid", { count }) });
    }
  }
  if (choiceType(question.type) && !selector) {
    question.options?.forEach((option, index) => {
      if (!option.label.en.trim() || !option.label.ar.trim()) issues.push({ tab: "answer", field: `option-${index}`, message: t("optionLabelRequired") });
    });
    if ((question.options?.length ?? 0) === 0) issues.push({ tab: "answer", field: "options", message: t("optionLabelRequired") });
  }
  const currentPlacement = placements[0];
  const hasValidPlacement =
    placements.length === 1 &&
    Boolean(currentPlacement?.scope) &&
    Boolean(currentPlacement?.stepId) &&
    (currentPlacement.scope === "initial"
      ? definition.sharedLayout.initial.some((step) => step.stepId === currentPlacement.stepId)
      : currentPlacement.scope === "terminal"
        ? definition.sharedLayout.terminal.some((step) => step.stepId === currentPlacement.stepId)
        : definition.services.some((s) => s.id === currentPlacement.scope) &&
          Boolean(
            definition.flows
              .find((flow) => flow.serviceId === currentPlacement.scope)
              ?.steps.some((step) => step.stepId === currentPlacement.stepId),
          ));

  if (!hasValidPlacement) {
    issues.push({ tab: "placement", field: "placement", message: t("placementRequired") });
  }
  if (placements.length > 1) issues.push({ tab: "placement", field: "placement", message: t("placementOnce") });
  const shared = placements.some((place) => place.scope === "initial" || place.scope === "terminal");
  if (shared && placements.some((place) => place.scope !== "initial" && place.scope !== "terminal")) {
    issues.push({ tab: "placement", field: "placement", message: t("placementOnce") });
  }
  if (selector && (placements.length !== 1 || placements[0]?.stepId !== definition.steps.find((step) => step.system === "service")?.id)) {
    issues.push({ tab: "placement", field: "placement", message: t("protectedPlacement") });
  }
  if (contact && (placements.length !== 1 || placements[0]?.stepId !== definition.steps.find((step) => step.system === "contact")?.id)) {
    issues.push({ tab: "placement", field: "placement", message: t("protectedPlacement") });
  }
  for (const place of placements) {
    if (!place.scope || !place.stepId) continue;
    const earlier = earlierQuestionIds(definition, place.scope, place.stepId, question.id);
    const builder = readBuilder(place.visibleWhen);
    if ((selector || contact) && place.visibleWhen.op !== "always") issues.push({ tab: "conditions", field: place.scope, message: t("protectedAlways") });
    if (builder.mode === "always") continue;
    for (const rule of builder.rules) {
      if (!rule.field || rule.field === question.id || !earlier.has(rule.field)) {
        issues.push({ tab: "conditions", field: place.scope, message: t("conditionSourceInvalid") });
      }
      const source = definition.questions.find((item) => item.id === rule.field);
      if (source && !operatorsFor(source.type).includes(rule.op)) issues.push({ tab: "conditions", field: place.scope, message: t("conditionOperatorInvalid") });
      const values = rule.op === "eq" || rule.op === "has" ? [rule.value] : rule.values;
      if (values.length === 0 || values.some((value) => !value.trim())) issues.push({ tab: "conditions", field: place.scope, message: t("conditionValueRequired") });
      if (source?.type === "country_multi") {
        if (values.some((value) => value && !isValidCountryCode(value))) issues.push({ tab: "conditions", field: place.scope, message: t("conditionOptionMissing") });
      } else if (source && (choiceType(source.type) || source.id === definition.systemBindings.serviceQuestionId)) {
        const allowed = new Set(
          source.id === definition.systemBindings.serviceQuestionId
            ? definition.services.map((type) => type.id)
            : source.options?.map((option) => option.value) ?? [],
        );
        if (values.some((value) => value && !allowed.has(value))) issues.push({ tab: "conditions", field: place.scope, message: t("conditionOptionMissing") });
      }
    }
  }
  if (question.notice) {
    if (!question.notice.text.en.trim() || !question.notice.text.ar.trim()) {
      issues.push({ tab: "conditions", field: "notice", message: t("questionTextRequired") });
    }
    const noticeLeaves: Extract<Condition, { op: "eq" | "in" | "has" | "any" }>[] = [];
    const collectNoticeLeaves = (node: Condition) => {
      if (node.op === "always") return;
      if (node.op === "and" || node.op === "or") {
        node.rules.forEach(collectNoticeLeaves);
        return;
      }
      noticeLeaves.push(node);
    };
    collectNoticeLeaves(question.notice.when);

    const allowedSourcesByPlacement = placements
      .filter((place) => Boolean(place.scope && place.stepId))
      .map((place) =>
        new Set([question.id, ...earlierQuestionIds(definition, place.scope, place.stepId, question.id)]),
      );
    for (const rule of noticeLeaves) {
      const source = rule.field === question.id
        ? question
        : definition.questions.find((item) => item.id === rule.field);
      const validInAllPlacements =
        allowedSourcesByPlacement.length === 0
          ? Boolean(source && rule.field === question.id)
          : allowedSourcesByPlacement.every((allowedSet) => allowedSet.has(rule.field));
      if (!rule.field || !source || !validInAllPlacements) {
        issues.push({ tab: "conditions", field: "notice", message: t("noticeSourceInvalid") });
      }
      if (source && !operatorsFor(source.type).includes(rule.op)) {
        issues.push({ tab: "conditions", field: "notice", message: t("conditionOperatorInvalid") });
      }
      const values = "value" in rule ? [rule.value] : rule.values;
      if (values.length === 0 || values.some((value) => !value.trim())) {
        issues.push({ tab: "conditions", field: "notice", message: t("conditionValueRequired") });
      }
      if (source?.type === "country_multi") {
        if (values.some((value) => value && !isValidCountryCode(value))) {
          issues.push({ tab: "conditions", field: "notice", message: t("conditionOptionMissing") });
        }
      } else if (source && (choiceType(source.type) || source.id === definition.systemBindings.serviceQuestionId)) {
        const allowed = new Set(
          source.id === definition.systemBindings.serviceQuestionId
            ? definition.services.map((type) => type.id)
            : source.options?.map((option) => option.value) ?? [],
        );
        if (values.some((value) => value && !allowed.has(value))) {
          issues.push({ tab: "conditions", field: "notice", message: t("conditionOptionMissing") });
        }
      }
    }
  }
  return issues;
}

export function QuestionDialog({
  definition,
  locale,
  question,
  placements,
  dialogTab,
  title,
  onTab,
  onQuestion,
  onPlacements,
  onApply,
  onCancel,
  onManageTypes,
  onOpenService,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  question: QuestionDefinition;
  placements: PlacementDraft[];
  dialogTab: DialogTab;
  title: string;
  onTab: (tab: DialogTab) => void;
  onQuestion: (question: QuestionDefinition) => void;
  onPlacements: (placements: PlacementDraft[]) => void;
  onApply: () => void;
  onCancel: () => void;
  onManageTypes: () => void;
  onOpenService?: (serviceId: string) => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const { ask, confirm } = useConfirmDialog();
  const [issues, setIssues] = useState<Issue[]>([]);
  const selector = question.id === definition.systemBindings.serviceQuestionId;
  const locked = question.id === definition.systemBindings.serviceQuestionId || question.id === definition.systemBindings.contactNameQuestionId || question.id === definition.systemBindings.contactEmailQuestionId;
  const tabs: DialogTab[] = ["content", "answer", "placement", "conditions"];
  const error = (field: string) => issues.find((issue) => issue.tab === dialogTab && issue.field === field)?.message;
  const errorId = (field: string) => `${idPrefix}-err-${field}`;
  const effectiveDefinition: QuestionnaireV2 = {
    ...definition,
    questions: definition.questions.some((item) => item.id === question.id)
      ? definition.questions.map((item) => (item.id === question.id ? question : item))
      : [...definition.questions, question],
  };

  function handleOpenService(serviceId: string) {
    const hasEnteredContent =
      Boolean(question.label.en.trim()) ||
      Boolean(question.label.ar.trim()) ||
      Boolean(question.help?.en?.trim()) ||
      Boolean(question.help?.ar?.trim()) ||
      (question.options?.length ?? 0) > 0;

    if (hasEnteredContent) {
      ask({
        title: t("discardTitle"),
        message: t("unsavedWarning"),
        confirmLabel: t("discardAction"),
        cancelLabel: t("keepEditing"),
        destructive: true,
        onConfirm: () => {
          onOpenService?.(serviceId);
        },
      });
      return;
    }
    onOpenService?.(serviceId);
  }

  function apply() {
    const next = questionIssues(effectiveDefinition, question, placements, t);
    setIssues(next);
    if (next.length > 0) {
      onTab(next[0]?.tab ?? "content");
      return;
    }
    onApply();
  }

  function changeType(type: QuestionType) {
    if (type === question.type) return;
    const losesChoices = choiceType(question.type) && !choiceType(type) && (question.options?.length ?? 0) > 0;
    const losesLimits = question.type === "multi_choice" && type !== "multi_choice" && (question.maxNormal !== undefined || (question.exclusive?.length ?? 0) > 0);
    const referenced = referencingQuestions(effectiveDefinition, question.id).length > 0 && choiceType(question.type) && !choiceType(type);
    if (losesChoices || losesLimits || referenced) {
      ask({
        title: t("changeAnswerTitle"),
        message: t("answerTypeWarning"),
        confirmLabel: t("continueAction"),
        cancelLabel: t("cancel"),
        onConfirm: () => applyType(type),
      });
      return;
    }
    applyType(type);
  }

  function applyType(type: QuestionType) {
    const next = { ...question, type };
    if (choiceType(type) && !next.options?.length) next.options = [{ value: createOptionId(), label: { en: "", ar: "" } }];
    if (!choiceType(type)) {
      delete next.options;
      delete next.exclusive;
      delete next.maxNormal;
    }
    if (type !== "multi_choice") {
      delete next.exclusive;
      delete next.maxNormal;
    }
    onQuestion(next);
  }

  return (
    <>
    <DialogContent persistent onEscapeKeyDown={() => onCancel()} className="flex max-h-[85vh] w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
      <DialogHeader className="border-b px-6 py-4 pe-12">
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <div className="border-b px-6 py-3">
        <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/60 p-1">
          {tabs.map((item) => {
            const active = dialogTab === item;
            return (
              <Button
                key={item}
                type="button"
                size="sm"
                variant="ghost"
                className={cn(
                  "border transition-colors",
                  active
                    ? "border-border/70 bg-card text-foreground shadow-xs hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-secondary dark:hover:bg-secondary"
                    : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-card/50",
                )}
                onClick={() => onTab(item)}
              >
                {t(item === "content" ? "contentTab" : item === "answer" ? "answerTab" : item === "placement" ? "placementTab" : "conditionsTab")}
                {issues.some((issue) => issue.tab === item) ? (
                  <>
                    <span aria-hidden="true"> •</span>
                    <span className="sr-only"> ({t("tabHasErrors")})</span>
                  </>
                ) : null}
              </Button>
            );
          })}
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-6 pt-4 pb-6">
        {dialogTab === "content" ? (
          <div className="grid gap-4">
            <Field label={t("questionTextEnglish")} required error={error("en")} errorId={errorId("en")}>
              <Textarea
                value={question.label.en}
                aria-invalid={Boolean(error("en")) || undefined}
                aria-describedby={error("en") ? errorId("en") : undefined}
                onChange={(event) => onQuestion({ ...question, label: { ...question.label, en: event.target.value } })}
              />
            </Field>
            <Field label={t("questionTextArabic")} required error={error("ar")} errorId={errorId("ar")}>
              <Textarea
                dir="rtl"
                value={question.label.ar}
                aria-invalid={Boolean(error("ar")) || undefined}
                aria-describedby={error("ar") ? errorId("ar") : undefined}
                onChange={(event) => onQuestion({ ...question, label: { ...question.label, ar: event.target.value } })}
              />
            </Field>
            <Field label={t("helpTextEnglish")} error={error("help")} errorId={errorId("help")}>
              <Textarea
                value={question.help?.en ?? ""}
                aria-invalid={Boolean(error("help")) || undefined}
                aria-describedby={error("help") ? errorId("help") : undefined}
                onChange={(event) => onQuestion({ ...question, help: { en: event.target.value, ar: question.help?.ar ?? "" } })}
              />
            </Field>
            <Field label={t("helpTextArabic")}>
              <Textarea
                dir="rtl"
                value={question.help?.ar ?? ""}
                aria-invalid={Boolean(error("help")) || undefined}
                aria-describedby={error("help") ? errorId("help") : undefined}
                onChange={(event) => onQuestion({ ...question, help: { en: question.help?.en ?? "", ar: event.target.value } })}
              />
            </Field>
          </div>
        ) : null}
        {dialogTab === "answer" ? (
          <AnswerSettings definition={effectiveDefinition} locale={locale} question={question} selector={selector} error={error} onQuestion={onQuestion} onType={changeType} onManageTypes={onManageTypes} />
        ) : null}
        {dialogTab === "placement" ? (
          <PlacementSettings
            definition={effectiveDefinition}
            locale={locale}
            placements={placements}
            locked={locked}
            error={error("placement")}
            onChange={onPlacements}
            onOpenService={onOpenService ? handleOpenService : undefined}
          />
        ) : null}
        {dialogTab === "conditions" ? (
          <ConditionSettings definition={effectiveDefinition} locale={locale} question={question} placements={placements} locked={locked} error={error} onChange={onPlacements} onQuestion={onQuestion} />
        ) : null}
      </div>
      <DialogFooter className="m-0 border-t bg-transparent px-6 py-4 sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{t("applyChangesNote")}</p>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onCancel}>{t("cancel")}</Button>
          <Button type="button" onClick={apply}>{t("applyChanges")}</Button>
        </div>
      </DialogFooter>
    </DialogContent>
    {confirm}
    </>
  );
}

function AnswerSettings({
  definition,
  locale,
  question,
  selector,
  error,
  onQuestion,
  onType,
  onManageTypes,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  question: QuestionDefinition;
  selector: boolean;
  error: (field: string) => string | undefined;
  onQuestion: (question: QuestionDefinition) => void;
  onType: (type: QuestionType) => void;
  onManageTypes: () => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const errorId = (field: string) => `${idPrefix}-${field}-error`;
  const concept = copy(definition.serviceLabel, locale);
  const types: QuestionType[] = ["single_choice_cards", "single_choice", "multi_choice", "country_multi", "short_text", "long_text", "url", "url_list", "email", "phone"];
  const isEligible = isQuestionEligibleForRules(question, definition);
  const referencingRules = rulesReferencingQuestion(definition, question.id);
  const [showBlocked, setShowBlocked] = useState(false);
  return (
    <div className="grid gap-4">
      <Field label={t("answerType")} error={error("type")} errorId={errorId("type")}>
        <OptionSelect
          label={t("answerType")}
          className="w-full"
          value={question.type}
          ariaInvalid={Boolean(error("type"))}
          ariaDescribedBy={error("type") ? errorId("type") : undefined}
          onValueChange={(value) => onType(value as QuestionType)}
          options={types.map((type) => ({ value: type, label: answerTypeName(type, t) }))}
        />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={question.required}
          aria-invalid={Boolean(error("required")) || undefined}
          aria-describedby={error("required") ? errorId("required") : undefined}
          onChange={(event) => onQuestion({ ...question, required: event.target.checked })}
        />
        {t("requiredField")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={question.requiresEstimateReview === true}
          onChange={(event) => onQuestion({ ...question, requiresEstimateReview: event.target.checked || undefined })}
        />
        {t("requiresEstimateReview")}
      </label>
      <div className="grid gap-1">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={isEligible}
            aria-invalid={Boolean(error("eligibleForEstimateRules")) || undefined}
            aria-describedby={(showBlocked || error("eligibleForEstimateRules")) && referencingRules.length > 0 ? errorId("eligible") : undefined}
            onChange={(event) => {
              if (!event.target.checked) {
                if (referencingRules.length > 0) {
                  setShowBlocked(true);
                  return;
                }
                setShowBlocked(false);
                onQuestion({ ...question, eligibleForEstimateRules: false });
              } else {
                setShowBlocked(false);
                onQuestion({ ...question, eligibleForEstimateRules: true });
              }
            }}
          />
          {t("useInEstimateRules")}
        </label>
        <p className="text-xs text-muted-foreground ms-6">{t("useInEstimateRulesHelp")}</p>
        {(showBlocked || error("eligibleForEstimateRules")) && referencingRules.length > 0 ? (
          <div id={errorId("eligible")} role="alert" className="ms-6 mt-1 rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
            <p className="font-medium">{t("cannotDisableEligibleRules")}</p>
            <p className="mt-1 font-semibold">{t("referencingRulesTitle")}</p>
            <ul className="mt-1 list-disc list-inside space-y-0.5">
              {referencingRules.map((rule) => {
                const service = definition.services.find((s) => s.id === rule.serviceId);
                const serviceName = service ? copy(service.label, locale) : rule.serviceId;
                return (
                  <li key={rule.id}>
                    {serviceName} · {t(`operator_${rule.operator}`)} · {rule.catalogItemId}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
      {error("required") ? <p id={errorId("required")} role="alert" className="text-sm text-destructive">{error("required")}</p> : null}
      {limitNote(question.type, t) ? <p className="text-sm text-muted-foreground">{limitNote(question.type, t)}</p> : null}
      {selector ? (
        <div className="grid gap-2 rounded-lg border p-3">
          <p className="text-sm">{t("websiteTypeOptions", { label: concept })}</p>
          <ul className="grid gap-1 text-sm">
            {[...definition.services].sort((left, right) => left.order - right.order).map((type) => (
              <li key={type.id}>{copy(type.label, "en")} · {copy(type.label, "ar")} · {type.active ? t("active") : t("inactive")}</li>
            ))}
          </ul>
          <Button type="button" variant="outline" className="w-fit" onClick={onManageTypes}>{t("manageWebsiteTypes", { label: concept })}</Button>
        </div>
      ) : null}
      {question.type === "multi_choice" ? (
        <Field label={t("selectionLimit")} error={error("limit")} errorId={errorId("limit")}>
          <Input
            type="number"
            min={1}
            value={question.maxNormal ?? ""}
            aria-invalid={Boolean(error("limit")) || undefined}
            aria-describedby={error("limit") ? errorId("limit") : undefined}
            onChange={(event) => onQuestion({ ...question, maxNormal: event.target.value === "" ? undefined : Number(event.target.value) })}
          />
        </Field>
      ) : null}
      {choiceType(question.type) && !selector ? <ChoiceEditor definition={definition} question={question} error={error} onChange={onQuestion} /> : null}
    </div>
  );
}

function ChoiceEditor({
  definition,
  question,
  error,
  onChange,
}: {
  definition: QuestionnaireV2;
  question: QuestionDefinition;
  error: (field: string) => string | undefined;
  onChange: (question: QuestionDefinition) => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const options = question.options ?? [];
  function update(next: typeof options) {
    onChange({ ...question, options: next });
  }
  return (
    <div className="grid gap-3">
      {error("options") ? <p role="alert" className="text-sm text-destructive">{error("options")}</p> : null}
      {options.map((option, index) => {
        const references = referencingQuestions(definition, question.id, option.value);
        const optionError = error(`option-${index}`);
        const optionErrorId = `${idPrefix}-option-${index}-error`;
        return (
          <div key={option.value} className="grid gap-3 rounded-lg border p-3">
            <Field label={t("optionId")}>
              <Input dir="ltr" className="text-start" value={option.value} readOnly />
            </Field>
            <Field label={t("optionEnglish")} required error={optionError} errorId={optionErrorId}>
              <Input
                value={option.label.en}
                aria-invalid={Boolean(optionError) || undefined}
                aria-describedby={optionError ? optionErrorId : undefined}
                onChange={(event) => update(options.map((item, itemIndex) => itemIndex === index ? { ...item, label: { ...item.label, en: event.target.value } } : item))}
              />
            </Field>
            <Field label={t("optionArabic")} required>
              <Input
                dir="rtl"
                value={option.label.ar}
                aria-invalid={Boolean(optionError) || undefined}
                aria-describedby={optionError ? optionErrorId : undefined}
                onChange={(event) => update(options.map((item, itemIndex) => itemIndex === index ? { ...item, label: { ...item.label, ar: event.target.value } } : item))}
              />
            </Field>
            {question.type === "multi_choice" ? (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={question.exclusive?.includes(option.value) ?? false}
                  onChange={(event) => {
                    const exclusive = new Set(question.exclusive ?? []);
                    if (event.target.checked) exclusive.add(option.value);
                    else exclusive.delete(option.value);
                    onChange({ ...question, exclusive: [...exclusive] });
                  }}
                />
                {t("exclusiveChoices")}
              </label>
            ) : null}
            <div className="flex gap-2">
              <Button type="button" size="icon-sm" variant="ghost" aria-label={t("moveUp")} disabled={index === 0} onClick={() => { const next = [...options]; const [item] = next.splice(index, 1); if (item) next.splice(index - 1, 0, item); update(next); }}><ChevronUp /></Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={t("moveDown")} disabled={index === options.length - 1} onClick={() => { const next = [...options]; const [item] = next.splice(index, 1); if (item) next.splice(index + 1, 0, item); update(next); }}><ChevronDown /></Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={references.length > 0}
                title={references.length > 0 ? t("optionInUse") : undefined}
                onClick={() => {
                  const exclusive = (question.exclusive ?? []).filter((value) => value !== option.value);
                  onChange({ ...question, options: options.filter((_, itemIndex) => itemIndex !== index), exclusive });
                }}
              >
                {t("removeOption")}
              </Button>
              {references.length > 0 ? <p className="text-sm text-muted-foreground">{t("optionInUse")}</p> : null}
            </div>
          </div>
        );
      })}
      <Button type="button" variant="outline" className="w-fit" onClick={() => update([...options, { value: createOptionId(), label: { en: "", ar: "" } }])}>{t("addOption")}</Button>
    </div>
  );
}

function PlacementSettings({
  definition,
  locale,
  placements,
  locked,
  error,
  onChange,
  onOpenService,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  placements: PlacementDraft[];
  locked: boolean;
  error?: string;
  onChange: (placements: PlacementDraft[]) => void;
  onOpenService?: (serviceId: string) => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const placementErrorId = `${idPrefix}-placement-error`;
  const concept = copy(definition.serviceLabel, locale);
  const current = placements[0];
  const shared = current ? current.scope === "initial" || current.scope === "terminal" : false;
  const sharedSteps = [...definition.sharedLayout.initial, ...definition.sharedLayout.terminal];
  function stepsFor(typeId: string) {
    return definition.flows.find((flow) => flow.serviceId === typeId)?.steps ?? [];
  }
  const serviceId = shared ? "" : current?.scope ?? "";
  const service = definition.services.find((item) => item.id === serviceId);
  const step = definition.steps.find((item) => item.id === current?.stepId);
  const availableSteps = serviceId ? stepsFor(serviceId) : [];

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("ownedPlacementHelp", { label: concept })}</p>
      {error ? <p id={placementErrorId} role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!shared && service && step ? (
        <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
          {copy(service.label, locale)}
          {` · ${copy(step.title, locale)}`}
        </p>
      ) : null}
      {shared ? (
        <Field label={t("step")} required>
          <OptionSelect
            label={t("step")}
            className="w-full"
            disabled={locked}
            value={current?.stepId ?? ""}
            ariaInvalid={Boolean(error)}
            ariaDescribedBy={error ? placementErrorId : undefined}
            onValueChange={(stepId) => {
              const scope = definition.sharedLayout.initial.some((entry) => entry.stepId === stepId) ? "initial" : "terminal";
              onChange([{ scope, stepId, visibleWhen: current?.visibleWhen ?? { op: "always" } }]);
            }}
            options={sharedSteps.map((entry) => ({
              value: entry.stepId,
              label: copy(definition.steps.find((item) => item.id === entry.stepId)?.title ?? { en: entry.stepId, ar: entry.stepId }, locale),
            }))}
          />
        </Field>
      ) : (
        <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
          <Field label={concept} required>
            <OptionSelect
              label={concept}
              className="w-full"
              disabled={locked}
              value={serviceId || "none"}
              ariaInvalid={Boolean(error)}
              ariaDescribedBy={error ? placementErrorId : undefined}
              onValueChange={(nextValue) => {
                const nextServiceId = nextValue === "none" ? "" : nextValue;
                if (!nextServiceId) {
                  onChange([]);
                  return;
                }
                const steps = stepsFor(nextServiceId);
                const isCompatible = steps.some((item) => item.stepId === current?.stepId);
                const nextStepId = isCompatible ? (current?.stepId ?? "") : "";
                onChange([
                  {
                    scope: nextServiceId,
                    stepId: nextStepId,
                    visibleWhen: current?.visibleWhen ?? { op: "always" },
                  },
                ]);
              }}
              options={[
                { value: "none", label: t("selectService") },
                ...definition.services.map((type) => ({ value: type.id, label: copy(type.label, locale) })),
              ]}
            />
          </Field>
          <Field label={t("step")} required>
            <OptionSelect
              label={t("step")}
              className="w-full"
              disabled={locked || !serviceId || availableSteps.length === 0}
              value={current?.stepId || "none"}
              ariaInvalid={Boolean(error)}
              ariaDescribedBy={error ? placementErrorId : undefined}
              onValueChange={(nextValue) => {
                const nextStepId = nextValue === "none" ? "" : nextValue;
                onChange([
                  {
                    scope: serviceId,
                    stepId: nextStepId,
                    visibleWhen: current?.visibleWhen ?? { op: "always" },
                  },
                ]);
              }}
              options={[
                { value: "none", label: t("selectStep") },
                ...availableSteps.map((entry) => ({
                  value: entry.stepId,
                  label: copy(
                    definition.steps.find((item) => item.id === entry.stepId)?.title ?? {
                      en: entry.stepId,
                      ar: entry.stepId,
                    },
                    locale,
                  ),
                })),
              ]}
            />
          </Field>
          {serviceId && availableSteps.length === 0 ? (
            <div className="grid gap-2 rounded-lg border border-dashed p-3 sm:col-span-2">
              <p className="text-sm text-muted-foreground">{t("addStepInServiceFirst")}</p>
              {onOpenService ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => onOpenService(serviceId)}
                >
                  {t("openServiceEditor")}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      <p className="text-sm text-muted-foreground">{t("copyInsteadOfShare")}</p>
    </div>
  );
}

function ConditionSettings({
  definition,
  locale,
  question,
  placements,
  locked,
  error,
  onChange,
  onQuestion,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  question: QuestionDefinition;
  placements: PlacementDraft[];
  locked: boolean;
  error: (field: string) => string | undefined;
  onChange: (placements: PlacementDraft[]) => void;
  onQuestion: (question: QuestionDefinition) => void;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  function title(scope: string, stepId: string) {
    const step = definition.steps.find((item) => item.id === stepId);
    const type = definition.services.find((item) => item.id === scope);
    const stepName = step ? copy(step.title, locale) : stepId;
    if (scope === "initial" || scope === "terminal") return stepName;
    return `${type ? copy(type.label, locale) : scope} · ${stepName}`;
  }
  function update(index: number, visibleWhen: Condition) {
    const next = [...placements];
    const current = next[index];
    if (!current) return;
    next[index] = { ...current, visibleWhen };
    onChange(next);
  }
  const sharedEarlierIds = placements.length === 0
    ? []
    : placements.reduce<string[]>((acc, place, index) => {
        const set = earlierQuestionIds(definition, place.scope, place.stepId, question.id);
        return index === 0 ? [...set] : acc.filter((id) => set.has(id));
      }, []);
  const noticeSources: QuestionDefinition[] = [
    question,
    ...sharedEarlierIds.flatMap((id) => {
      const found = definition.questions.find((item) => item.id === id);
      return found ? [found] : [];
    }),
  ];
  const noticeBuilder = question.notice ? readBuilder(question.notice.when) : null;

  if (placements.length === 0) return <p className="text-sm text-muted-foreground">{t("placementRequired")}</p>;
  return (
    <div className="grid gap-4">
      {placements.map((place, index) => {
        const builder = readBuilder(place.visibleWhen);
        const earlier = earlierQuestionsInStep(definition, place.scope, place.stepId, question.id);
        const conditionIssues = findVisibilityConditionIssues(definition, locale).filter(
          (issue) => issue.questionId === question.id && issue.scope === place.scope && issue.stepId === place.stepId,
        );
        return (
          <div key={`${place.scope}-${place.stepId}`} className="grid gap-3 rounded-lg border p-3">
            <p className="text-sm font-medium">{title(place.scope, place.stepId)}</p>
            {conditionIssues.map((issue, idx) => (
              <div key={idx} className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="size-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                <div className="grid gap-1">
                  <p className="font-semibold">{t("conditionLegacyWarningTitle")}</p>
                  <p>{issue.message}</p>
                  <p className="text-muted-foreground">{t("conditionLegacyAction")}</p>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant={builder.mode === "always" ? "default" : "outline"} disabled={locked} onClick={() => update(index, { op: "always" })}>{t("showAlways")}</Button>
              <Button type="button" size="sm" variant={builder.mode === "always" ? "outline" : "default"} disabled={locked || earlier.length === 0} onClick={() => update(index, writeBuilder({ mode: "all", rules: [{ field: earlier[0]?.id ?? "", op: operatorsFor(earlier[0]?.type ?? "short_text")[0] ?? "eq", value: "", values: [] }] }))}>{t("showWhen")}</Button>
            </div>
            {builder.mode === "always" ? <p className="text-sm text-muted-foreground">{locked ? t("protectedAlways") : t("showAlways")}</p> : (
              <RuleList definition={definition} locale={locale} builder={builder} sources={earlier} onChange={(next) => update(index, writeBuilder(next))} />
            )}
            {error(place.scope) ? <p id={`${idPrefix}-cond-${place.scope}-error`} role="alert" className="text-sm text-destructive">{error(place.scope)}</p> : null}
          </div>
        );
      })}
      {question.notice && noticeBuilder ? (
        <div className="grid gap-3 rounded-lg border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid gap-0.5">
              <p className="text-sm font-medium">{t("noticeConditionLabel")}</p>
              <p className="text-xs text-muted-foreground">{t("noticeConditionSelfAllowed")}</p>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const updated = { ...question };
                delete updated.notice;
                onQuestion(updated);
              }}
            >
              {t("noticeConditionClear")}
            </Button>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label={t("englishDescription")}>
              <Input
                value={question.notice.text.en}
                aria-invalid={Boolean(error("notice")) || undefined}
                aria-describedby={error("notice") ? `${idPrefix}-notice-error` : undefined}
                onChange={(event) =>
                  onQuestion({
                    ...question,
                    notice: { ...question.notice!, text: { ...question.notice!.text, en: event.target.value } },
                  })
                }
              />
            </Field>
            <Field label={t("arabicDescription")}>
              <Input
                dir="rtl"
                value={question.notice.text.ar}
                aria-invalid={Boolean(error("notice")) || undefined}
                aria-describedby={error("notice") ? `${idPrefix}-notice-error` : undefined}
                onChange={(event) =>
                  onQuestion({
                    ...question,
                    notice: { ...question.notice!, text: { ...question.notice!.text, ar: event.target.value } },
                  })
                }
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant={noticeBuilder.mode === "always" ? "default" : "outline"}
              onClick={() =>
                onQuestion({
                  ...question,
                  notice: { ...question.notice!, when: { op: "always" } },
                })
              }
            >
              {t("showAlways")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={noticeBuilder.mode === "always" ? "outline" : "default"}
              disabled={noticeSources.length === 0}
              onClick={() =>
                onQuestion({
                  ...question,
                  notice: {
                    ...question.notice!,
                    when: writeBuilder({
                      mode: "all",
                      rules: [
                        {
                          field: noticeSources[0]?.id ?? question.id,
                          op: operatorsFor(noticeSources[0]?.type ?? question.type)[0] ?? "eq",
                          value: "",
                          values: [],
                        },
                      ],
                    }),
                  },
                })
              }
            >
              {t("showWhen")}
            </Button>
          </div>
          {noticeBuilder.mode === "always" ? (
            <p className="text-sm text-muted-foreground">{t("showAlways")}</p>
          ) : (
            <RuleList
              isNotice
              definition={definition}
              locale={locale}
              builder={noticeBuilder}
              sources={noticeSources}
              onChange={(next) =>
                onQuestion({
                  ...question,
                  notice: { ...question.notice!, when: writeBuilder(next) },
                })
              }
            />
          )}
          {error("notice") ? <p id={`${idPrefix}-notice-error`} role="alert" className="text-sm text-destructive">{error("notice")}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function RuleList({
  definition,
  locale,
  builder,
  sources,
  onChange,
  isNotice = false,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  builder: Extract<ConditionBuilder, { mode: "all" | "any" }>;
  sources: QuestionDefinition[];
  onChange: (builder: ConditionBuilder) => void;
  isNotice?: boolean;
}) {
  const t = useTranslations("staff");
  const operatorLabel = (op: ConditionRule["op"]) =>
    t(op === "eq" ? "operatorIs" : op === "in" ? "operatorIsOneOf" : op === "has" ? "operatorIncludes" : "operatorIncludesAny");

  function setRule(index: number, rule: ConditionRule) {
    onChange({ ...builder, rules: builder.rules.map((item, itemIndex) => itemIndex === index ? rule : item) });
  }

  const activeParentId = !isNotice ? (builder.rules[0]?.field || sources[0]?.id || "") : "";
  const parentSource = !isNotice
    ? (sources.find((item) => item.id === activeParentId) ?? definition.questions.find((item) => item.id === activeParentId))
    : null;

  return (
    <div className="grid gap-3">
      <p className="text-sm">{t("showThisQuestionWhen")}</p>

      {!isNotice && sources.length > 0 ? (
        <div className="grid gap-1">
          <OptionSelect
            label={t("conditionSource")}
            className="w-full"
            value={activeParentId}
            onValueChange={(field) => {
              const nextSource = sources.find((item) => item.id === field);
              const op = operatorsFor(nextSource?.type ?? "short_text")[0] ?? "eq";
              onChange({
                ...builder,
                rules: builder.rules.length > 0
                  ? builder.rules.map((r) => ({ ...r, field, op, value: "", values: [] }))
                  : [{ field, op, value: "", values: [] }],
              });
            }}
            options={sources.map((item) => ({ value: item.id, label: copy(item.label, locale) }))}
          />
        </div>
      ) : null}

      {builder.rules.length > 1 ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={builder.mode === "all" ? "default" : "outline"} onClick={() => onChange({ ...builder, mode: "all" })}>{t("matchAll")}</Button>
          <Button type="button" size="sm" variant={builder.mode === "any" ? "default" : "outline"} onClick={() => onChange({ ...builder, mode: "any" })}>{t("matchAny")}</Button>
        </div>
      ) : null}
      {builder.rules.map((rule, index) => {
        const source = isNotice
          ? (sources.find((item) => item.id === rule.field) ?? definition.questions.find((item) => item.id === rule.field))
          : (parentSource ?? sources.find((item) => item.id === rule.field) ?? definition.questions.find((item) => item.id === rule.field));
        const operators = operatorsFor(source?.type ?? "short_text");
        const multiple = rule.op === "in" || rule.op === "any";
        const options = source?.id === definition.systemBindings.serviceQuestionId
          ? [...definition.services].sort((left, right) => left.order - right.order).map((type) => ({ value: type.id, label: type.label }))
          : source?.options ?? [];
        return (
          <div key={`${rule.field}-${index}`} className="grid gap-2 rounded-md border border-muted p-2.5">
            {isNotice ? (
              <OptionSelect
                label={t("conditionSource")}
                className="w-full"
                value={rule.field}
                onValueChange={(field) => {
                  const nextSource = sources.find((item) => item.id === field);
                  const op = operatorsFor(nextSource?.type ?? "short_text")[0] ?? "eq";
                  setRule(index, { field, op, value: "", values: [] });
                }}
                options={sources.map((item) => ({ value: item.id, label: copy(item.label, locale) }))}
              />
            ) : null}
            <OptionSelect
              label={t("conditionOperator")}
              className="w-full"
              value={rule.op}
              onValueChange={(op) => setRule(index, { ...rule, op: op as ConditionRule["op"], value: "", values: [] })}
              options={operators.map((op) => ({ value: op, label: operatorLabel(op) }))}
            />
            {source?.type === "country_multi" ? (
              <CountryMultiPicker
                id={`${rule.field || "rule"}-${index}-country`}
                locale={locale}
                multiple={multiple}
                theme="staff"
                value={multiple ? rule.values : rule.value ? [rule.value] : []}
                onChange={(next) => {
                  if (multiple) setRule(index, { ...rule, value: "", values: next });
                  else setRule(index, { ...rule, value: next[0] ?? "", values: [] });
                }}
                placeholder={t("selectCountries")}
                searchPlaceholder={t("searchCountries")}
                emptyLabel={t("noCountriesFound")}
                removeLabel={(countryName) => t("removeCountry", { country: countryName })}
              />
            ) : choiceType(source?.type ?? "short_text") ? (
              <div className="grid gap-1">
                {options.map((option) => {
                  const checked = multiple ? rule.values.includes(option.value) : rule.value === option.value;
                  return (
                    <label key={option.value} className="flex items-center gap-2 text-sm">
                      <input
                        type={multiple ? "checkbox" : "radio"}
                        checked={checked}
                        onChange={() => {
                          if (!multiple) setRule(index, { ...rule, value: option.value, values: [] });
                          else setRule(index, { ...rule, values: checked ? rule.values.filter((value) => value !== option.value) : [...rule.values, option.value] });
                        }}
                      />
                      {copy(option.label, locale)}
                    </label>
                  );
                })}
              </div>
            ) : (
              <Input value={rule.value} aria-label={t("conditionValue")} onChange={(event) => setRule(index, { ...rule, value: event.target.value })} />
            )}
            <p className="text-sm text-muted-foreground">
              {source ? (
                <>
                  {`“${copy(source.label, locale)}” `}
                  <ArrowRight className="inline size-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
                  {` “${operatorLabel(rule.op)}” `}
                  <ArrowRight className="inline size-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />
                  {` “${
                    source.type === "country_multi"
                      ? multiple
                        ? rule.values.map((value) => countryLabel(value, locale)).join(", ")
                        : rule.value
                          ? countryLabel(rule.value, locale)
                          : ""
                      : multiple
                        ? rule.values.map((value) => copy(options.find((option) => option.value === value)?.label ?? { en: value, ar: value }, locale)).join(", ")
                        : copy(options.find((option) => option.value === rule.value)?.label ?? { en: rule.value, ar: rule.value }, locale)
                  }”`}
                </>
              ) : null}
            </p>
            {builder.rules.length > 1 ? (
              <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => onChange({ ...builder, rules: builder.rules.filter((_, itemIndex) => itemIndex !== index) })}>{t("removeCondition")}</Button>
            ) : null}
          </div>
        );
      })}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-fit"
        onClick={() => {
          const targetField = isNotice ? (sources[0]?.id ?? "") : (activeParentId || sources[0]?.id || "");
          const targetSource = sources.find((s) => s.id === targetField) ?? definition.questions.find((q) => q.id === targetField);
          const op = operatorsFor(targetSource?.type ?? "short_text")[0] ?? "eq";
          onChange({
            ...builder,
            rules: [...builder.rules, { field: targetField, op, value: "", values: [] }],
          });
        }}
      >
        {t("addCondition")}
      </Button>
    </div>
  );
}
