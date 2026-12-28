"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import {
  formatAed,
  priceEstimateLine,
  type BillingFrequency,
  type BillingParty,
  type EstimateLineView,
  type PartyTotals,
  type PricingMethod,
} from "@/features/estimates/money";
import {
  prepareEstimateLine,
  type EstimateLineField,
} from "@/features/estimates/validation";
import type { CatalogSnapshot } from "@/features/estimates/suggest";
import type { BriefAnswer } from "./brief";
import { useConfirmDialog } from "./confirm-dialog";
import { OptionSelect } from "./option-select";

const frequencyMessage = {
  once: "frequencyOnce",
  monthly: "frequencyMonthly",
  yearly: "frequencyYearly",
} as const;

const partyMessage = {
  effective: "partyEffective",
  provider: "partyProvider",
} as const;

type Draft = {
  description: string;
  pricingMethod: PricingMethod;
  hours: string;
  hourlyRate: string;
  amount: string;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes: string;
  questionId: string;
  catalogItemId: string;
};

type FieldErrors = Partial<Record<EstimateLineField, string>>;

function blankDraft(): Draft {
  return {
    description: "",
    pricingMethod: "fixed",
    hours: "",
    hourlyRate: "",
    amount: "",
    billingFrequency: "once",
    billingParty: "effective",
    showOnProposal: true,
    internalNotes: "",
    questionId: "custom",
    catalogItemId: "custom",
  };
}

function draftFromLine(line: EstimateLineView): Draft {
  return {
    description: line.description,
    pricingMethod: line.pricingMethod,
    hours: line.hours ?? "",
    hourlyRate: line.hourlyRate ?? "",
    amount: line.amount,
    billingFrequency: line.billingFrequency,
    billingParty: line.billingParty,
    showOnProposal: line.showOnProposal,
    internalNotes: line.internalNotes ?? "",
    questionId: line.questionId ?? "custom",
    catalogItemId: line.catalogItemId ?? "custom",
  };
}

export function EstimateLines({
  projectId,
  lines,
  totals,
  differsFromApproved,
  requirements,
  catalog,
}: {
  projectId: string;
  lines: EstimateLineView[];
  totals: PartyTotals;
  differsFromApproved: boolean;
  requirements: BriefAnswer[];
  catalog: CatalogSnapshot[];
}) {
  const t = useTranslations("staff");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const router = useRouter();
  const idPrefix = useId();
  const formId = `${idPrefix}-form`;
  const { ask, confirm } = useConfirmDialog();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [initialDraftSnapshot, setInitialDraftSnapshot] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [autoDescription, setAutoDescription] = useState("");
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState("");
  const descriptionRef = useRef<HTMLInputElement>(null);
  const hoursRef = useRef<HTMLInputElement>(null);
  const hourlyRateRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const priced = draft
    ? priceEstimateLine({
        pricingMethod: draft.pricingMethod,
        hours: draft.hours,
        hourlyRate: draft.hourlyRate,
        amount: draft.amount,
      })
    : null;

  function reasonMessage(reason: string): string {
    switch (reason) {
      case "description_required":
        return t("estimateDescriptionRequired");
      case "description_too_long":
        return t("estimateDescriptionTooLong");
      case "hours_invalid":
        return t("estimateHoursRequired");
      case "hourly_rate_invalid":
        return t("estimateHourlyRateRequired");
      case "amount_invalid":
        return t("estimateAmountRequired");
      case "amount_too_large":
        return t("estimateAmountTooLarge");
      case "notes_too_long":
        return t("estimateNotesTooLong");
      case "catalog_invalid":
        return t("estimateCatalogInvalid");
      case "question_invalid":
        return t("questionNotEligible");
      case "duplicate_catalog_item":
        return t("estimateCatalogDuplicate");
      default:
        return t("saveFailed");
    }
  }

  function fieldForReason(reason: string): EstimateLineField | null {
    switch (reason) {
      case "description_required":
      case "description_too_long":
        return "description";
      case "hours_invalid":
        return "hours";
      case "hourly_rate_invalid":
        return "hourlyRate";
      case "amount_invalid":
        return "amount";
      case "amount_too_large":
        return draft?.pricingMethod === "hourly" ? "pricing" : "amount";
      case "notes_too_long":
        return "internalNotes";
      case "catalog_invalid":
      case "duplicate_catalog_item":
        return "catalogItemId";
      case "question_invalid":
        return "questionId";
      default:
        return null;
    }
  }

  function focusField(field: EstimateLineField) {
    requestAnimationFrame(() => {
      if (field === "description") descriptionRef.current?.focus();
      else if (field === "hours") hoursRef.current?.focus();
      else if (field === "hourlyRate") hourlyRateRef.current?.focus();
      else if (field === "amount") amountRef.current?.focus();
      else if (field === "internalNotes") notesRef.current?.focus();
    });
  }

  function clearFieldError(field: EstimateLineField) {
    setFieldErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
    setFormError("");
  }

  const isDraftDirty =
    draft !== null &&
    initialDraftSnapshot !== null &&
    JSON.stringify(draft) !== initialDraftSnapshot;

  function closeDialog() {
    if (pending) return;
    setDraft(null);
    setInitialDraftSnapshot(null);
    setEditingId(null);
    setAutoDescription("");
    setFieldErrors({});
    setFormError("");
  }

  function requestCloseDialog() {
    if (pending) return;
    if (!isDraftDirty) {
      closeDialog();
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: closeDialog,
    });
  }

  function openAdd() {
    const next = blankDraft();
    setEditingId(null);
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setAutoDescription("");
    setFieldErrors({});
    setFormError("");
  }

  function openEdit(line: EstimateLineView) {
    const next = draftFromLine(line);
    setEditingId(line.id);
    setDraft(next);
    setInitialDraftSnapshot(JSON.stringify(next));
    setAutoDescription("");
    setFieldErrors({});
    setFormError("");
  }

  function chooseRequirement(value: string) {
    setDraft((current) => (current ? { ...current, questionId: value } : current));
    clearFieldError("questionId");
  }

  function chooseCatalog(value: string) {
    if (!draft) return;
    const item = catalog.find((entry) => entry.id === value);
    const shouldReplaceDescription = draft.description.trim() === "" || (autoDescription !== "" && draft.description === autoDescription);
    let nextDescription = draft.description;
    let nextAuto = "";
    if (item) {
      const itemDesc = item.description[locale] || item.description.en;
      if (shouldReplaceDescription) {
        nextDescription = itemDesc;
        nextAuto = itemDesc;
      }
    } else if (value === "custom" && autoDescription !== "" && draft.description === autoDescription) {
      nextDescription = "";
    }
    setAutoDescription(nextAuto);
    setDraft({ ...draft, catalogItemId: value, description: nextDescription });
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.catalogItemId;
      if (nextDescription.trim() !== "") delete next.description;
      return next;
    });
    setFormError("");
  }

  function choosePricingMethod(value: string) {
    if (!draft) return;
    setDraft({ ...draft, pricingMethod: value as PricingMethod });
    setFieldErrors((current) => {
      const next = { ...current };
      delete next.hours;
      delete next.hourlyRate;
      delete next.amount;
      delete next.pricing;
      return next;
    });
    setFormError("");
  }

  async function saveLine() {
    if (!draft || pending) return;
    const payload = {
      description: draft.description,
      pricingMethod: draft.pricingMethod,
      hours: draft.pricingMethod === "hourly" ? draft.hours : null,
      hourlyRate: draft.pricingMethod === "hourly" ? draft.hourlyRate : null,
      amount: draft.pricingMethod === "fixed" ? draft.amount : null,
      billingFrequency: draft.billingFrequency,
      billingParty: draft.billingParty,
      showOnProposal: draft.showOnProposal,
      internalNotes: draft.internalNotes,
      questionId: draft.questionId === "custom" ? null : draft.questionId,
      catalogItemId: draft.catalogItemId === "custom" ? null : draft.catalogItemId,
    };

    const prepared = prepareEstimateLine(payload);
    if (!prepared.ok) {
      const nextErrors: FieldErrors = {};
      for (const issue of prepared.issues) {
        if (!nextErrors[issue.field]) nextErrors[issue.field] = reasonMessage(issue.reason);
      }
      setFieldErrors(nextErrors);
      setFormError(prepared.reason === "pricing_invalid" ? reasonMessage(prepared.reason) : "");
      focusField(prepared.field);
      return;
    }

    setPending(true);
    setFieldErrors({});
    setFormError("");
    try {
      const response = await fetch(
        editingId
          ? `/api/staff/submissions/${projectId}/estimates/${editingId}`
          : `/api/staff/submissions/${projectId}/estimates`,
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        const errorBody = (await response.json().catch(() => null)) as { error?: string; reason?: string } | null;
        if (response.status === 404) {
          setFormError(t("estimateLineNotFound"));
          return;
        }
        const reason = errorBody?.reason ?? (response.status === 409 ? "duplicate_catalog_item" : "");
        const field = reason ? fieldForReason(reason) : null;
        if (field) {
          setFieldErrors({ [field]: reasonMessage(reason) });
          focusField(field);
          return;
        }
        setFormError(reason === "amount_too_large" ? reasonMessage(reason) : t("saveFailed"));
        return;
      }
      setDraft(null);
      setInitialDraftSnapshot(null);
      setEditingId(null);
      setAutoDescription("");
      setFieldErrors({});
      setFormError("");
      router.refresh();
    } catch {
      setFormError(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  async function removeLine(lineId: string) {
    if (pending) return;
    setPending(true);
    setFormError("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/estimates/${lineId}`, { method: "DELETE" });
      if (!response.ok) {
        setFormError(response.status === 404 ? t("estimateLineNotFound") : t("saveFailed"));
        return;
      }
      router.refresh();
    } catch {
      setFormError(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  function confirmRemoveLine(line: EstimateLineView) {
    ask({
      title: t("removeLineTitle"),
      message: t("removeLineConfirm", { label: line.description }),
      confirmLabel: t("removeLine"),
      cancelLabel: t("cancel"),
      destructive: true,
      onConfirm: () => {
        void removeLine(line.id);
      },
    });
  }

  const requirementLabel = (questionId: string | null) =>
    questionId ? (requirements.find((item) => item.questionId === questionId)?.label ?? questionId) : t("customLine");

  const catalogOptions = (() => {
    const filtered = catalog
      .filter((item) => item.active && !item.archived)
      .map((item) => ({ value: item.id, label: item.internalName }));
    if (draft && draft.catalogItemId !== "custom" && !filtered.some((option) => option.value === draft.catalogItemId)) {
      const existingItem = catalog.find((item) => item.id === draft.catalogItemId);
      filtered.unshift({
        value: draft.catalogItemId,
        label: existingItem ? (existingItem.archived ? `${existingItem.internalName} (${t("catalogArchivedBadge")})` : existingItem.internalName) : draft.catalogItemId,
      });
    }
    return [{ value: "custom", label: t("customLine") }, ...filtered];
  })();

  const requirementOptions = (() => {
    const mapped = requirements
      .filter((item) => item.billable)
      .map((item) => ({ value: item.questionId, label: item.label }));
    if (draft && draft.questionId !== "custom" && !mapped.some((option) => option.value === draft.questionId)) {
      mapped.unshift({ value: draft.questionId, label: requirementLabel(draft.questionId) });
    }
    return [{ value: "custom", label: t("customLine") }, ...mapped];
  })();

  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{t("estimate")}</h2>
        {lines.length > 0 ? (
          <Button type="button" size="sm" onClick={openAdd}>
            {t("addLine")}
          </Button>
        ) : null}
      </div>
      {differsFromApproved ? <p className="text-sm text-muted-foreground">{t("estimateChanged")}</p> : null}
      {lines.length === 0 ? (
        <div className="grid justify-items-start gap-3 rounded-xl border bg-card p-4 text-sm text-muted-foreground">
          <p>{t("estimateEmpty")}</p>
          <Button type="button" size="sm" onClick={openAdd}>
            {t("addLine")}
          </Button>
        </div>
      ) : (
        <div className="w-full min-w-0 overflow-x-auto rounded-xl border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("lineDescription")}</TableHead>
                <TableHead>{t("colPricing")}</TableHead>
                <TableHead>{t("lineAmount")}</TableHead>
                <TableHead>{t("colBilling")}</TableHead>
                <TableHead className="w-px"><span className="sr-only">{t("actions")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line) => {
                const linkedCatalogItem = line.catalogItemId ? catalog.find((c) => c.id === line.catalogItemId) : null;
                return (
                <TableRow key={line.id}>
                  <TableCell className="min-w-0 whitespace-normal">
                    <div className="grid min-w-0 gap-1">
                      <span className="flex flex-wrap items-center gap-2">
                        {line.description}
                        {line.origin === "generated" ? <Badge variant="secondary">{t("generatedLine")}</Badge> : null}
                        {line.origin === "manual_override" ? <Badge variant="outline">{t("manualOverride")}</Badge> : null}
                        {linkedCatalogItem?.archived ? (
                          <Badge variant="warning">
                            {t("catalogArchivedBadge")}
                          </Badge>
                        ) : null}
                      </span>
                      <span className="text-xs text-muted-foreground">{requirementLabel(line.questionId)}</span>
                      {line.sources.map((source) => (
                        <span key={`${source.ruleId}-${source.questionId}`} className="text-xs text-muted-foreground">
                          {requirements.find((item) => item.questionId === source.questionId)?.label ?? source.questionId}
                          {source.answer ? ` · ${source.answer}` : ""}
                        </span>
                      ))}
                      {line.internalNotes ? (
                        <span className="text-xs text-muted-foreground">{line.internalNotes}</span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="grid gap-0.5">
                      <span>{line.pricingMethod === "hourly" ? t("pricingHourly") : t("pricingFixed")}</span>
                      {line.hours || line.hourlyRate ? (
                        <span className="text-xs tabular-nums text-muted-foreground" dir="ltr">
                          {line.hours ?? "—"} × {line.hourlyRate ? formatAed(line.hourlyRate) : "—"}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="grid gap-0.5">
                      <span className="whitespace-nowrap font-medium tabular-nums">{formatAed(line.amount)}</span>
                      <span className="text-xs text-muted-foreground">{t(frequencyMessage[line.billingFrequency])}</span>
                    </div>
                  </TableCell>
                  <TableCell className="align-top">
                    <div className="grid gap-0.5">
                      <span>{t(partyMessage[line.billingParty])}</span>
                      <span className="text-xs text-muted-foreground">
                        {line.showOnProposal ? t("visibleOnProposal") : t("hiddenFromProposal")}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="w-px whitespace-nowrap align-top">
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        aria-label={`${t("editLine")}: ${line.description}`}
                        onClick={() => openEdit(line)}
                      >
                        {t("edit")}
                      </Button>
                      <Button type="button" variant="destructive-outline" size="sm" disabled={pending} onClick={() => confirmRemoveLine(line)}>
                        {t("removeLine")}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
            </TableBody>
          </Table>
        </div>
      )}
      <div className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2">
        <TotalGroup title={t("totalsEffective")} amounts={totals.effective} labelFor={(frequency) => t(frequencyMessage[frequency])} />
        <TotalGroup title={t("totalsProvider")} amounts={totals.provider} labelFor={(frequency) => t(frequencyMessage[frequency])} />
      </div>
      {formError && !draft ? (
        <p className="text-sm text-destructive" role="alert">
          {formError}
        </p>
      ) : null}
      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) requestCloseDialog(); }}>
        <DialogContent className="sm:max-w-xl" persistent onEscapeKeyDown={() => requestCloseDialog()}>
          <DialogHeader>
            <DialogTitle>{editingId ? t("editLine") : t("addLine")}</DialogTitle>
          </DialogHeader>
          {draft ? (
            <form
              id={formId}
              noValidate
              className="grid max-h-[70vh] gap-3 overflow-y-auto pe-1"
              onSubmit={(event) => {
                event.preventDefault();
                void saveLine();
              }}
            >
              <div className="grid gap-1.5 text-sm">
                <label htmlFor={`${idPrefix}-catalog`} className="text-muted-foreground">
                  {t("catalogItem")}
                </label>
                <OptionSelect
                  id={`${idPrefix}-catalog`}
                  label={t("catalogItem")}
                  value={draft.catalogItemId}
                  onValueChange={chooseCatalog}
                  disabled={Boolean(editingId) || pending}
                  ariaInvalid={Boolean(fieldErrors.catalogItemId)}
                  ariaDescribedBy={fieldErrors.catalogItemId ? `${idPrefix}-catalog-error` : undefined}
                  options={catalogOptions}
                />
                {fieldErrors.catalogItemId ? (
                  <p id={`${idPrefix}-catalog-error`} className="text-xs text-destructive" role="alert">
                    {fieldErrors.catalogItemId}
                  </p>
                ) : null}
              </div>
              <div className="grid gap-1.5 text-sm">
                <label htmlFor={`${idPrefix}-requirement`} className="text-muted-foreground">
                  {t("lineRequirement")}
                </label>
                <OptionSelect
                  id={`${idPrefix}-requirement`}
                  label={t("lineRequirement")}
                  value={draft.questionId}
                  onValueChange={chooseRequirement}
                  disabled={pending}
                  ariaInvalid={Boolean(fieldErrors.questionId)}
                  ariaDescribedBy={fieldErrors.questionId ? `${idPrefix}-requirement-error` : undefined}
                  options={requirementOptions}
                />
                {fieldErrors.questionId ? (
                  <p id={`${idPrefix}-requirement-error`} className="text-xs text-destructive" role="alert">
                    {fieldErrors.questionId}
                  </p>
                ) : null}
              </div>
              <div className="grid gap-1.5 text-sm">
                <label htmlFor={`${idPrefix}-description`} className="text-muted-foreground">
                  {t("lineDescription")}
                  <span className="text-destructive" aria-hidden="true"> *</span>
                </label>
                <Input
                  ref={descriptionRef}
                  id={`${idPrefix}-description`}
                  required
                  value={draft.description}
                  placeholder={draft.catalogItemId === "custom" ? t("lineDescriptionPlaceholder") : undefined}
                  aria-invalid={Boolean(fieldErrors.description) || undefined}
                  aria-describedby={fieldErrors.description ? `${idPrefix}-description-error` : undefined}
                  onChange={(event) => {
                    setDraft({ ...draft, description: event.target.value });
                    clearFieldError("description");
                  }}
                />
                {fieldErrors.description ? (
                  <p id={`${idPrefix}-description-error`} className="text-xs text-destructive" role="alert">
                    {fieldErrors.description}
                  </p>
                ) : null}
              </div>
              <div className="grid gap-1.5 text-sm">
                <label htmlFor={`${idPrefix}-pricing-method`} className="text-muted-foreground">
                  {t("pricingMethod")}
                </label>
                <OptionSelect
                  id={`${idPrefix}-pricing-method`}
                  label={t("pricingMethod")}
                  value={draft.pricingMethod}
                  onValueChange={choosePricingMethod}
                  disabled={pending}
                  options={[
                    { value: "hourly", label: t("pricingHourly") },
                    { value: "fixed", label: t("pricingFixed") },
                  ]}
                />
              </div>
              {draft.pricingMethod === "hourly" ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5 text-sm">
                    <label htmlFor={`${idPrefix}-hours`} className="text-muted-foreground">
                      {t("estimatedHours")}
                      <span className="text-destructive" aria-hidden="true"> *</span>
                    </label>
                    <Input
                      ref={hoursRef}
                      id={`${idPrefix}-hours`}
                      required
                      value={draft.hours}
                      inputMode="decimal"
                      aria-invalid={Boolean(fieldErrors.hours) || undefined}
                      aria-describedby={fieldErrors.hours ? `${idPrefix}-hours-error` : undefined}
                      onChange={(event) => {
                        setDraft({ ...draft, hours: event.target.value });
                        clearFieldError("hours");
                        clearFieldError("pricing");
                      }}
                    />
                    {fieldErrors.hours ? (
                      <p id={`${idPrefix}-hours-error`} className="text-xs text-destructive" role="alert">
                        {fieldErrors.hours}
                      </p>
                    ) : null}
                  </div>
                  <div className="grid gap-1.5 text-sm">
                    <label htmlFor={`${idPrefix}-hourly-rate`} className="text-muted-foreground">
                      {t("hourlyRate")}
                      <span className="text-destructive" aria-hidden="true"> *</span>
                    </label>
                    <Input
                      ref={hourlyRateRef}
                      id={`${idPrefix}-hourly-rate`}
                      required
                      value={draft.hourlyRate}
                      inputMode="decimal"
                      aria-invalid={Boolean(fieldErrors.hourlyRate) || undefined}
                      aria-describedby={fieldErrors.hourlyRate ? `${idPrefix}-hourly-rate-error` : undefined}
                      onChange={(event) => {
                        setDraft({ ...draft, hourlyRate: event.target.value });
                        clearFieldError("hourlyRate");
                        clearFieldError("pricing");
                      }}
                    />
                    {fieldErrors.hourlyRate ? (
                      <p id={`${idPrefix}-hourly-rate-error`} className="text-xs text-destructive" role="alert">
                        {fieldErrors.hourlyRate}
                      </p>
                    ) : null}
                  </div>
                  <p className="text-sm sm:col-span-2">
                    <span className="text-muted-foreground">{t("calculatedPrice")}</span>{" "}
                    <span className="tabular-nums">{priced ? formatAed(priced.amount) : "—"}</span>
                  </p>
                  {fieldErrors.pricing ? (
                    <p className="text-xs text-destructive sm:col-span-2" role="alert">
                      {fieldErrors.pricing}
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="grid gap-1.5 text-sm">
                  <label htmlFor={`${idPrefix}-amount`} className="text-muted-foreground">
                    {t("lineAmount")}
                    <span className="text-destructive" aria-hidden="true"> *</span>
                  </label>
                  <Input
                    ref={amountRef}
                    id={`${idPrefix}-amount`}
                    required
                    value={draft.amount}
                    inputMode="decimal"
                    aria-invalid={Boolean(fieldErrors.amount) || undefined}
                    aria-describedby={fieldErrors.amount ? `${idPrefix}-amount-error` : undefined}
                    onChange={(event) => {
                      setDraft({ ...draft, amount: event.target.value });
                      clearFieldError("amount");
                    }}
                  />
                  {fieldErrors.amount ? (
                    <p id={`${idPrefix}-amount-error`} className="text-xs text-destructive" role="alert">
                      {fieldErrors.amount}
                    </p>
                  ) : null}
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5 text-sm">
                  <label htmlFor={`${idPrefix}-frequency`} className="text-muted-foreground">
                    {t("billingFrequency")}
                  </label>
                  <OptionSelect
                    id={`${idPrefix}-frequency`}
                    label={t("billingFrequency")}
                    value={draft.billingFrequency}
                    onValueChange={(value) => setDraft({ ...draft, billingFrequency: value as BillingFrequency })}
                    disabled={pending}
                    options={[
                      { value: "once", label: t("frequencyOnce") },
                      { value: "monthly", label: t("frequencyMonthly") },
                      { value: "yearly", label: t("frequencyYearly") },
                    ]}
                  />
                </div>
                <div className="grid gap-1.5 text-sm">
                  <label htmlFor={`${idPrefix}-party`} className="text-muted-foreground">
                    {t("billingParty")}
                  </label>
                  <OptionSelect
                    id={`${idPrefix}-party`}
                    label={t("billingParty")}
                    value={draft.billingParty}
                    onValueChange={(value) => setDraft({ ...draft, billingParty: value as BillingParty })}
                    disabled={pending}
                    options={[
                      { value: "effective", label: t("partyEffective") },
                      { value: "provider", label: t("partyProvider") },
                    ]}
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.showOnProposal}
                  onChange={(event) => setDraft({ ...draft, showOnProposal: event.target.checked })}
                />
                {t("showOnProposal")}
              </label>
              <div className="grid gap-1.5 text-sm">
                <label htmlFor={`${idPrefix}-notes`} className="text-muted-foreground">
                  {t("internalNotes")}
                </label>
                <Textarea
                  ref={notesRef}
                  id={`${idPrefix}-notes`}
                  value={draft.internalNotes}
                  aria-invalid={Boolean(fieldErrors.internalNotes) || undefined}
                  aria-describedby={fieldErrors.internalNotes ? `${idPrefix}-notes-error` : undefined}
                  onChange={(event) => {
                    setDraft({ ...draft, internalNotes: event.target.value });
                    clearFieldError("internalNotes");
                  }}
                />
                {fieldErrors.internalNotes ? (
                  <p id={`${idPrefix}-notes-error`} className="text-xs text-destructive" role="alert">
                    {fieldErrors.internalNotes}
                  </p>
                ) : null}
              </div>
              {formError ? (
                <p className="text-sm text-destructive" role="alert">
                  {formError}
                </p>
              ) : null}
            </form>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={requestCloseDialog}>
              {t("cancel")}
            </Button>
            <Button type="submit" form={formId} disabled={pending || !draft}>
              {t("save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirm}
    </section>
  );
}

function TotalGroup({
  title,
  amounts,
  labelFor,
}: {
  title: string;
  amounts: PartyTotals["effective"];
  labelFor: (frequency: BillingFrequency) => string;
}) {
  return (
    <div className="grid min-w-0 content-start gap-2 rounded-xl border bg-card p-4 shadow-sm">
      <h3 className="border-b pb-2 text-sm font-semibold">{title}</h3>
      {(["once", "monthly", "yearly"] as const).map((frequency) => (
        <p key={frequency} className="flex items-baseline justify-between gap-4 text-sm">
          <span className="text-muted-foreground">{labelFor(frequency)}</span>
          <span
            className={`text-base tabular-nums ${Number(amounts[frequency]) > 0 ? "font-semibold" : "text-muted-foreground"}`}
          >
            {formatAed(amounts[frequency])}
          </span>
        </p>
      ))}
    </div>
  );
}
