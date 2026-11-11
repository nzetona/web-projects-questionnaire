"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { operatorsForQuestion, type CatalogSnapshot, type EstimateRule, type RuleOperator } from "@/features/estimates/suggest";
import { estimateRulesOf, resolvedPlacements, type QuestionnaireV2 } from "@/features/questionnaire/v2";
import { OptionSelect } from "./option-select";

function copy(value: { en: string; ar: string }, locale: "en" | "ar") {
  return value[locale] || value.en;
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
      catalogItemId: catalog[0]?.id ?? "",
      enabled: true,
    });
  }

  const questionsFor = (serviceId: string) => {
    const ids = new Set(resolvedPlacements(definition, serviceId).map((item) => item.questionId));
    return definition.questions.filter((question) => ids.has(question.id) && operatorsForQuestion(question.type).length > 0);
  };

  function commit() {
    if (!draft || !draft.questionId || !draft.catalogItemId) return;
    const next = allRules.some((rule) => rule.id === draft.id)
      ? allRules.map((rule) => (rule.id === draft.id ? draft : rule))
      : [...allRules, draft];
    save(next);
    setDraft(null);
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
          return (
            <li key={rule.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span>
                {question ? copy(question.label, locale) : rule.questionId} · {item?.internalName ?? rule.catalogItemId}
                {rule.enabled ? "" : ` · ${t("inactive")}`}
              </span>
              <span className="flex gap-1">
                <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(rule)}>
                  {t("edit")}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => save(allRules.filter((item) => item.id !== rule.id))}>
                  {t("removeLine")}
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) setDraft(null); }}>
        <DialogContent className="sm:max-w-xl" persistent>
          <DialogHeader>
            <DialogTitle>{t("addRule")}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <RuleFields definition={definition} locale={locale} draft={draft} catalog={catalog} questions={questionsFor(draft.serviceId)} onChange={setDraft} />
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDraft(null)}>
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

function RuleFields({
  definition,
  locale,
  draft,
  catalog,
  questions,
  onChange,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  draft: EstimateRule;
  catalog: CatalogSnapshot[];
  questions: QuestionnaireV2["questions"];
  onChange: (rule: EstimateRule) => void;
}) {
  const t = useTranslations("staff");
  const question = questions.find((item) => item.id === draft.questionId) ?? definition.questions.find((item) => item.id === draft.questionId);
  const operators = question ? operatorsForQuestion(question.type) : [];
  const options = question?.id === definition.systemBindings.serviceQuestionId
    ? definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))
    : question?.options?.map((option) => ({ value: option.value, label: copy(option.label, locale) })) ?? [];

  return (
    <div className="grid max-h-[65vh] gap-3 overflow-y-auto pe-1">
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{t("selectedService")}</span>
        <OptionSelect
          label={t("selectedService")}
          value={draft.serviceId}
          onValueChange={(serviceId) => onChange({ ...draft, serviceId, questionId: "", optionIds: [] })}
          options={definition.services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))}
        />
      </label>
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{t("ruleQuestion")}</span>
        <OptionSelect
          label={t("ruleQuestion")}
          value={draft.questionId || "none"}
          onValueChange={(questionId) => {
            if (questionId === "none") {
              onChange({ ...draft, questionId: "", optionIds: [], value: null });
              return;
            }
            const next = questions.find((item) => item.id === questionId);
            onChange({ ...draft, questionId, operator: next ? operatorsForQuestion(next.type)[0] ?? "option_eq" : draft.operator, optionIds: [], value: null });
          }}
          options={[{ value: "none", label: t("customLine") }, ...questions.map((item) => ({ value: item.id, label: copy(item.label, locale) }))]}
        />
      </label>
      {operators.length > 0 ? (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleOperator")}</span>
          <OptionSelect
            label={t("ruleOperator")}
            value={draft.operator}
            onValueChange={(operator) => onChange({ ...draft, operator: operator as RuleOperator })}
            options={operators.map((operator) => ({ value: operator, label: t(`operator_${operator}`) }))}
          />
        </label>
      ) : null}
      {draft.operator.startsWith("number_") ? (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleValue")}</span>
          <Input value={draft.value ?? ""} onChange={(event) => onChange({ ...draft, value: event.target.value })} />
        </label>
      ) : draft.operator === "option_has" ? (
        <fieldset className="grid gap-1.5 text-sm">
          <legend className="text-muted-foreground">{t("ruleOptions")}</legend>
          {options.map((option) => (
            <label key={option.value} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.optionIds.includes(option.value)}
                onChange={(event) =>
                  onChange({
                    ...draft,
                    optionIds: event.target.checked
                      ? [...draft.optionIds, option.value]
                      : draft.optionIds.filter((id) => id !== option.value),
                  })
                }
              />
              {option.label}
            </label>
          ))}
        </fieldset>
      ) : (
        <label className="grid gap-1.5 text-sm">
          <span className="text-muted-foreground">{t("ruleOptions")}</span>
          <OptionSelect
            label={t("ruleOptions")}
            value={draft.optionIds[0] || "none"}
            onValueChange={(optionId) => onChange({ ...draft, optionIds: optionId === "none" ? [] : [optionId] })}
            options={[{ value: "none", label: t("customLine") }, ...options]}
          />
        </label>
      )}
      <label className="grid gap-1.5 text-sm">
        <span className="text-muted-foreground">{t("catalogItem")}</span>
        <OptionSelect
          label={t("catalogItem")}
          value={draft.catalogItemId || "none"}
          onValueChange={(catalogItemId) => onChange({ ...draft, catalogItemId: catalogItemId === "none" ? "" : catalogItemId })}
          options={[{ value: "none", label: t("customLine") }, ...catalog.map((item) => ({ value: item.id, label: item.internalName }))]}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={draft.enabled} onChange={(event) => onChange({ ...draft, enabled: event.target.checked })} />
        {t("ruleEnabled")}
      </label>
    </div>
  );
}
