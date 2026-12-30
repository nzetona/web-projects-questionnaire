"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Eye,
  GitBranch,
  GripVertical,
  Link2,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  X,
} from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useConfirmDialog } from "@/features/staff/confirm-dialog";
import { EstimateRules } from "@/features/staff/estimate-rules";
import { catalogPriceSummary } from "@/features/estimates/catalog-display";
import type { CatalogSnapshot } from "@/features/estimates/suggest";
import {
  slugifyServiceName,
  type PublishedLinksSummary,
  type ServiceSlugRecord,
} from "@/features/questionnaire/slugs";
import type { Condition, Localized, QuestionType } from "@/features/questionnaire/types";
import {
  addOwnedStep,
  deactivateQuestionInDraft,
  duplicateService,
  questionDeactivationImpact,
  questionOwner,
  questionReactivationImpact,
  reactivateQuestionInDraft,
  removalImpact,
  removeQuestionFromDraft,
  removeServiceFromDraft,
  removeStepFromDraft,
  serviceCompleteness,
  serviceRemovalImpact,
  stepRemovalImpact,
  tryCopyQuestionsToStep,
  tryDuplicateStep,
  type CopyDependencyIssue,
  type CopyResolution,
} from "@/features/questionnaire/ownership";
import {
  cloneService,
  estimateRulesOf,
  findDependencyOrderViolation,
  findVisibilityConditionIssues,
  questionDependencies,
  type QuestionnaireV2,
  type QuestionDefinition,
  type QuestionPlacement,
  type ServiceDefinition,
} from "@/features/questionnaire/v2";
import {
  conditionLabel,
  conditionRuleCount,
  moveStep,
  moveService,
  questionsInOrder,
  readPlacements,
} from "./questionnaire-edit";
import {
  applyServiceDetailsToDefinition,
  isServiceDetailsDirty,
  validateServiceSlugInput,
  type ServiceDetailsCommitResult,
  type ServiceDetailsValidationField,
} from "./service-details";
import { pageSlice, RecordTable } from "./questionnaire-table";

type WizardStage = "details" | "steps" | "pricing" | "review";
type DialogTab = "content" | "answer" | "placement" | "conditions";

const fieldLabelClass = "grid w-full gap-1.5";
const rowClass = "group h-14";
const cellClass = "py-2";

function copy(value: Localized, locale: "en" | "ar") {
  return value[locale] || value.en;
}

function answerTypeLabel(type: QuestionType, t: ReturnType<typeof useTranslations>) {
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

function MoveButtons({
  showUp,
  showDown,
  onUp,
  onDown,
}: {
  showUp: boolean;
  showDown: boolean;
  onUp: () => void;
  onDown: () => void;
}) {
  const t = useTranslations("staff");
  if (!showUp && !showDown) return null;
  return (
    <>
      {showUp ? (
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("moveUp")} onClick={onUp}>
          <ChevronUp />
        </Button>
      ) : null}
      {showDown ? (
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("moveDown")} onClick={onDown}>
          <ChevronDown />
        </Button>
      ) : null}
    </>
  );
}

function ActiveToggle({
  checked,
  ariaLabel,
  onCheckedChange,
}: {
  checked: boolean;
  ariaLabel: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  const t = useTranslations("staff");
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
          checked ? "bg-primary" : "bg-input",
        )}
      >
        <span
          className={cn(
            "pointer-events-none block size-4 rounded-full shadow-sm transition-transform",
            checked
              ? "translate-x-4 bg-background dark:bg-primary-foreground rtl:-translate-x-4"
              : "translate-x-0 bg-background dark:bg-foreground",
          )}
        />
      </button>
      <label
        htmlFor={id}
        className="inline-block w-16 cursor-pointer whitespace-nowrap text-sm text-muted-foreground"
      >
        {checked ? t("active") : t("inactive")}
      </label>
    </div>
  );
}

function RowMenu({ children }: { children: ReactNode }) {
  const t = useTranslations("staff");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("rowActions")}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ServiceWorkspace({
  definition,
  locale,
  onChange,
  onEditQuestion,
  onPreview,
  onSaveDraft,
  initialServiceId,
  onEditingChange,
  dirty,
  saveState,
  errorMessage,
  conflict,
  onReloadDraft,
  serverSyncSeq,
  onDetailsDirtyChange,
  onClose,
  onRemovedService,
  slugRecords,
  publishedLinks,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  onChange: (definition: QuestionnaireV2) => void;
  onEditQuestion: (
    question: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) => void;
  onPreview: (overrideDefinition?: QuestionnaireV2) => void;
  onSaveDraft: (overrideDefinition?: QuestionnaireV2) => Promise<boolean>;
  initialServiceId?: string | null;
  onEditingChange?: (isEditing: boolean) => void;
  dirty?: boolean;
  saveState?: "idle" | "saving" | "saved" | "failed";
  errorMessage?: string;
  conflict?: boolean;
  onReloadDraft?: () => Promise<void>;
  serverSyncSeq?: number;
  onDetailsDirtyChange?: (dirty: boolean) => void;
  onClose?: () => void;
  onRemovedService?: (serviceId: string) => void;
  slugRecords: ServiceSlugRecord[];
  publishedLinks: PublishedLinksSummary | null;
}) {
  const t = useTranslations("staff");
  const concept = copy(definition.serviceLabel, locale);
  const [serviceId, setServiceId] = useState<string | null>(initialServiceId ?? null);
  const [creating, setCreating] = useState(false);
  const [stage, setStage] = useState<WizardStage>("details");

  const reservedSlugs = useMemo(() => {
    const taken = new Set<string>(slugRecords.map((record) => record.slug));
    for (const item of definition.services) {
      if (item.slug) taken.add(item.slug);
    }
    return taken;
  }, [slugRecords, definition.services]);

  const rows = [...definition.services].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const editing = serviceId ? definition.services.find((service) => service.id === serviceId) ?? null : null;
  const isEditing = Boolean(creating || editing);

  useEffect(() => {
    onEditingChange?.(isEditing);
    if (!isEditing) onDetailsDirtyChange?.(false);
  }, [isEditing, onEditingChange, onDetailsDirtyChange]);

  useEffect(() => {
    return () => {
      onEditingChange?.(false);
      onDetailsDirtyChange?.(false);
    };
  }, [onEditingChange, onDetailsDirtyChange]);

  const [prevInitialId, setPrevInitialId] = useState(initialServiceId);
  if (initialServiceId !== prevInitialId) {
    setPrevInitialId(initialServiceId);
    if (initialServiceId) {
      setServiceId(initialServiceId);
      setCreating(false);
      setStage("details");
    }
  }

  function startCreate() {
    setCreating(true);
    setServiceId(null);
    setStage("details");
  }

  function openService(id: string) {
    setCreating(false);
    setServiceId(id);
    setStage("details");
  }

  function closeWorkspace() {
    setCreating(false);
    setServiceId(null);
    setStage("details");
    onDetailsDirtyChange?.(false);
    onClose?.();
  }

  if (creating || editing) {
    return (
      <ServiceEditor
        key={creating ? "creating" : (editing?.id ?? "none")}
        definition={definition}
        locale={locale}
        concept={concept}
        serviceId={editing?.id ?? null}
        creating={creating}
        stage={stage}
        onStage={setStage}
        onChange={onChange}
        onEditQuestion={onEditQuestion}
        onPreview={onPreview}
        onSaveDraft={onSaveDraft}
        onCreated={(id) => {
          setCreating(false);
          setServiceId(id);
          setStage("steps");
        }}
        onClose={closeWorkspace}
        dirty={dirty}
        saveState={saveState}
        errorMessage={errorMessage}
        conflict={conflict}
        onReloadDraft={onReloadDraft}
        syncSeq={serverSyncSeq}
        onDetailsDirtyChange={onDetailsDirtyChange}
        slugRecords={slugRecords}
        publishedLinks={publishedLinks}
        reservedSlugs={reservedSlugs}
      />
    );
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
        <Label className={fieldLabelClass}>
          <span>
            {t("englishName")}
            <span className="text-destructive"> *</span>
          </span>
          <Input
            value={definition.serviceLabel.en}
            onChange={(event) => {
              const serviceLabel = { ...definition.serviceLabel, en: event.target.value };
              onChange({
                ...definition,
                serviceLabel,
                steps: definition.steps.map((step) => (step.system === "service" ? { ...step, title: serviceLabel } : step)),
              });
            }}
          />
        </Label>
        <Label className={fieldLabelClass}>
          <span>
            {t("arabicName")}
            <span className="text-destructive"> *</span>
          </span>
          <Input
            dir="rtl"
            value={definition.serviceLabel.ar}
            onChange={(event) => {
              const serviceLabel = { ...definition.serviceLabel, ar: event.target.value };
              onChange({
                ...definition,
                serviceLabel,
                steps: definition.steps.map((step) => (step.system === "service" ? { ...step, title: serviceLabel } : step)),
              });
            }}
          />
        </Label>
      </div>
      <p className="text-sm text-muted-foreground">{t("servicesHelp", { label: concept })}</p>
      <ServicesList
        definition={definition}
        locale={locale}
        concept={concept}
        rows={rows}
        onOpen={openService}
        onCreate={startCreate}
        onChange={onChange}
        onRemovedService={onRemovedService}
        publishedLinks={publishedLinks}
        reservedSlugs={reservedSlugs}
        dirty={dirty}
      />
    </div>
  );
}

function ServicesList({
  definition,
  locale,
  concept,
  rows,
  onOpen,
  onCreate,
  onChange,
  onRemovedService,
  publishedLinks,
  reservedSlugs,
  dirty,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  concept: string;
  rows: ServiceDefinition[];
  onOpen: (id: string) => void;
  onCreate: () => void;
  onChange: (definition: QuestionnaireV2) => void;
  onRemovedService?: (serviceId: string) => void;
  publishedLinks: PublishedLinksSummary | null;
  reservedSlugs: ReadonlySet<string>;
  dirty?: boolean;
}) {
  const t = useTranslations("staff");
  const { ask, confirm } = useConfirmDialog();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const visible = pageSlice(rows, page, pageSize);

  async function copyLiveLink(serviceId: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(serviceId);
      window.setTimeout(() => {
        setCopiedId((current) => (current === serviceId ? null : current));
      }, 2000);
    } catch {
      // Ignore clipboard write restrictions outside focused contexts.
    }
  }

  return (
    <>
      <RecordTable
        page={page}
        pageSize={pageSize}
        total={rows.length}
        onPage={setPage}
        onPageSize={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        action={<Button variant="outline" onClick={onCreate}>{t("addService", { label: concept })}</Button>}
      >
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableHead className="w-[22%]">{t("nameColumn")}</TableHead>
              <TableHead className="w-36">{t("activeStatus")}</TableHead>
              <TableHead>{t("stepCount")}</TableHead>
              <TableHead>{t("questionCount")}</TableHead>
              <TableHead>{t("completeness")}</TableHead>
              <TableHead className="sticky end-0 w-px whitespace-nowrap bg-muted">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((type) => {
              const stats = serviceCompleteness(definition, type.id);
              const position = rows.findIndex((item) => item.id === type.id);
              const publishedService = publishedLinks?.services.find((item) => item.serviceId === type.id) ?? null;
              const liveUrl = publishedService?.active && publishedService.url ? publishedService.url : null;
              const differsFromLive =
                Boolean(liveUrl) &&
                Boolean(
                  publishedService &&
                    (publishedService.slug !== (type.slug ?? "") ||
                      !type.active ||
                      publishedService.label.en !== type.label.en ||
                      publishedService.label.ar !== type.label.ar ||
                      dirty),
                );
              const isCopied = copiedId === type.id;
              return (
                <TableRow key={type.id} className={rowClass}>
                  <TableCell className={`whitespace-normal font-medium ${cellClass}`}>
                    <div className="grid gap-0.5">
                      <span>{copy(type.label, locale)}</span>
                      {type.slug ? (
                        <span className="font-mono text-xs font-normal text-muted-foreground" dir="ltr">
                          /s/{type.slug}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className={`w-36 ${cellClass}`}>
                    <ActiveToggle
                      checked={type.active}
                      ariaLabel={`${copy(type.label, locale)} — ${type.active ? t("active") : t("inactive")}`}
                      onCheckedChange={(nextActive) =>
                        onChange({
                          ...definition,
                          services: definition.services.map((item) =>
                            item.id === type.id ? { ...item, active: nextActive } : item,
                          ),
                        })
                      }
                    />
                  </TableCell>
                  <TableCell className={`tabular-nums ${cellClass}`}>{stats.steps}</TableCell>
                  <TableCell className={`tabular-nums ${cellClass}`}>{stats.questions}</TableCell>
                  <TableCell className={`whitespace-normal ${cellClass}`}>
                    {stats.issues.length === 0 ? (
                      <Badge variant="success">{t("completeStatus")}</Badge>
                    ) : (
                      <span className="text-sm text-muted-foreground">{stats.issues.join(" · ")}</span>
                    )}
                  </TableCell>
                  <TableCell className={`sticky end-0 w-px whitespace-nowrap bg-card group-hover:bg-muted ${cellClass}`}>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={!liveUrl}
                        title={
                          !liveUrl
                            ? t("liveLinkUnavailable")
                            : differsFromLive
                              ? t("liveLinkDiffersNotice", { url: liveUrl })
                              : liveUrl
                        }
                        onClick={() => {
                          if (liveUrl) void copyLiveLink(type.id, liveUrl);
                        }}
                      >
                        {isCopied ? (
                          <>
                            <Check className="size-3.5" data-icon="inline-start" />
                            {t("liveLinkCopied")}
                          </>
                        ) : (
                          <>
                            <Link2 className="size-3.5" data-icon="inline-start" />
                            {t("copyLiveLink")}
                          </>
                        )}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => onOpen(type.id)}>
                        {t("openService")}
                      </Button>
                      <MoveButtons
                        showUp={position > 0}
                        showDown={position < rows.length - 1}
                        onUp={() => onChange(moveService(definition, type.id, -1))}
                        onDown={() => onChange(moveService(definition, type.id, 1))}
                      />
                      <RowMenu>
                        <DropdownMenuItem
                          onSelect={() => {
                            const next =
                              duplicateService(definition, type.id, { reservedSlugs }) ??
                              cloneService(definition, type.id);
                            onChange(next);
                            const created = next.services.find((service) => !definition.services.some((item) => item.id === service.id));
                            if (created) onOpen(created.id);
                          }}
                        >
                          {t("duplicateService")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() =>
                            onChange({
                              ...definition,
                              services: definition.services.map((item) => (item.id === type.id ? { ...item, active: !item.active } : item)),
                            })
                          }
                        >
                          {type.active ? t("deactivate") : t("activate")}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => {
                            const impact = serviceRemovalImpact(definition, type.id);
                            if (impact.blockedReasons.length > 0) {
                              const fields = impact.protectedQuestionIds
                                .map((id) => {
                                  const q = definition.questions.find((item) => item.id === id);
                                  return q ? copy(q.label, locale) : id;
                                })
                                .join(", ");
                              ask({
                                title: t("blockedRemovalTitle"),
                                message: t("blockedServiceRemoval", { fields }),
                                confirmLabel: t("ok"),
                              });
                              return;
                            }
                            const hasExternal =
                              impact.externalConditions.length > 0 ||
                              impact.externalRules.length > 0 ||
                              impact.externalCompanyBindings.length > 0;
                            ask({
                              title: t("removeFromDraft"),
                              message: hasExternal
                                ? t("removeServiceDependencies", {
                                    label: copy(type.label, locale),
                                    steps: String(impact.ownedStepIds.length),
                                    questions: String(impact.ownedQuestionIds.length),
                                    rules: String(impact.ownRules.length),
                                    extConditions: String(impact.externalConditions.length),
                                    details: impact.externalConditions.map((c) => c.label).join(", ") || "—",
                                    extRules: String(impact.externalRules.length),
                                  })
                                : t("removeServiceSummary", {
                                    label: copy(type.label, locale),
                                    steps: String(impact.ownedStepIds.length),
                                    questions: String(impact.ownedQuestionIds.length),
                                    rules: String(impact.ownRules.length),
                                  }),
                              confirmLabel: t("removeFromDraft"),
                              cancelLabel: t("cancel"),
                              destructive: true,
                              onConfirm: () => {
                                const next = removeServiceFromDraft(definition, type.id, true);
                                if (next) {
                                  onRemovedService?.(type.id);
                                  onChange(next);
                                }
                              },
                            });
                          }}
                        >
                          {t("removeFromDraft")}
                        </DropdownMenuItem>
                      </RowMenu>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </RecordTable>
      {confirm}
    </>
  );
}

function ServiceEditor({
  definition,
  locale,
  concept,
  serviceId,
  creating,
  stage,
  onStage,
  onChange,
  onEditQuestion,
  onPreview,
  onSaveDraft,
  onCreated,
  onClose,
  dirty,
  saveState,
  errorMessage,
  conflict,
  onReloadDraft,
  syncSeq,
  onDetailsDirtyChange,
  slugRecords,
  publishedLinks,
  reservedSlugs,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  concept: string;
  serviceId: string | null;
  creating: boolean;
  stage: WizardStage;
  onStage: (stage: WizardStage) => void;
  onChange: (definition: QuestionnaireV2) => void;
  onEditQuestion: (
    question: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) => void;
  onPreview: (overrideDefinition?: QuestionnaireV2) => void;
  onSaveDraft: (overrideDefinition?: QuestionnaireV2) => Promise<boolean>;
  onCreated: (id: string) => void;
  onClose: () => void;
  dirty?: boolean;
  saveState?: "idle" | "saving" | "saved" | "failed";
  errorMessage?: string;
  conflict?: boolean;
  onReloadDraft?: () => Promise<void>;
  syncSeq?: number;
  onDetailsDirtyChange?: (dirty: boolean) => void;
  slugRecords: ServiceSlugRecord[];
  publishedLinks: PublishedLinksSummary | null;
  reservedSlugs: ReadonlySet<string>;
}) {
  const t = useTranslations("staff");
  const idPrefix = useId();
  const { ask, confirm } = useConfirmDialog();
  const detailsErrorId = `${idPrefix}-details-error`;
  const slugErrorId = `${idPrefix}-slug-error`;
  const service = serviceId ? definition.services.find((item) => item.id === serviceId) : null;
  const [label, setLabel] = useState<Localized>(service?.label ?? { en: "", ar: "" });
  const [description, setDescription] = useState<Localized>(service?.description ?? { en: "", ar: "" });
  const [slug, setSlug] = useState<string>(service?.slug ?? "");
  const [slugTouched, setSlugTouched] = useState<boolean>(!creating);
  const [active, setActive] = useState(service?.active ?? false);
  const [detailsError, setDetailsError] = useState<{ field: ServiceDetailsValidationField; message: string } | null>(null);
  const [copyOpen, setCopyOpen] = useState<{ stepId: string } | null>(null);
  const [copiedLive, setCopiedLive] = useState(false);

  const serviceKey = service
    ? JSON.stringify([
        service.id,
        service.label.en,
        service.label.ar,
        service.description.en,
        service.description.ar,
        service.slug ?? "",
        service.active,
      ])
    : null;
  const [syncedSeq, setSyncedSeq] = useState(syncSeq ?? 0);
  const [syncedServiceKey, setSyncedServiceKey] = useState(serviceKey);
  if ((syncSeq ?? 0) !== syncedSeq || serviceKey !== syncedServiceKey) {
    setSyncedSeq(syncSeq ?? 0);
    setSyncedServiceKey(serviceKey);
    setLabel(service?.label ?? { en: "", ar: "" });
    setDescription(service?.description ?? { en: "", ar: "" });
    setSlug(service?.slug ?? "");
    setSlugTouched(!creating);
    setActive(service?.active ?? false);
    setDetailsError(null);
  }

  const stats = serviceId ? serviceCompleteness(definition, serviceId) : { steps: 0, questions: 0, issues: [] as string[] };

  const publishedService =
    !creating && serviceId
      ? publishedLinks?.services.find((item) => item.serviceId === serviceId) ?? null
      : null;
  const liveUrl = publishedService?.active && publishedService.url ? publishedService.url : null;
  const trimmedSlug = slug.trim();
  const liveSlugErrorCode = useMemo(
    () =>
      validateServiceSlugInput(slug, {
        creating,
        serviceId,
        services: definition.services,
        slugRecords,
      }),
    [slug, creating, serviceId, definition.services, slugRecords],
  );
  const slugValidationError =
    liveSlugErrorCode === "slug_invalid"
      ? t("serviceSlugInvalid")
      : liveSlugErrorCode === "slug_duplicate"
        ? t("serviceSlugDuplicate")
        : liveSlugErrorCode === "slug_reserved"
          ? t("serviceSlugReserved")
          : null;

  const detailsDirty = isServiceDetailsDirty(
    definition,
    { creating, serviceId },
    { label, description, slug, active },
  );

  useEffect(() => {
    onDetailsDirtyChange?.(detailsDirty);
  }, [detailsDirty, onDetailsDirtyChange]);

  useEffect(() => {
    return () => {
      onDetailsDirtyChange?.(false);
    };
  }, [onDetailsDirtyChange]);

  const effectiveDirty = Boolean(dirty || detailsDirty);

  const liveDiffersFromDraft = Boolean(
    liveUrl &&
      publishedService &&
      (publishedService.slug !== (service?.slug ?? "") ||
        publishedService.slug !== trimmedSlug ||
        !active ||
        !service?.active ||
        publishedService.label.en !== label.en ||
        publishedService.label.ar !== label.ar ||
        effectiveDirty),
  );

  async function copyLiveUrl() {
    if (!liveUrl) return;
    try {
      await navigator.clipboard.writeText(liveUrl);
      setCopiedLive(true);
      window.setTimeout(() => setCopiedLive(false), 2000);
    } catch {
      // Ignore clipboard write restrictions outside focused contexts.
    }
  }

  function commitErrorMessage(result: Extract<ServiceDetailsCommitResult, { ok: false }>) {
    if (result.code === "slug_invalid") return t("serviceSlugInvalid");
    if (result.code === "slug_duplicate") return t("serviceSlugDuplicate");
    if (result.code === "slug_reserved") return t("serviceSlugReserved");
    return t("detailsRequiredFields");
  }

  function prepareDetailsCommit():
    | { ok: true; definition: QuestionnaireV2; serviceId: string; changed: boolean; slug: string }
    | { ok: false } {
    if (!creating && !detailsDirty) {
      return { ok: true, definition, serviceId: serviceId!, changed: false, slug: trimmedSlug };
    }
    const result = applyServiceDetailsToDefinition(
      definition,
      { creating, serviceId, slugRecords, reservedSlugs },
      { label, description, slug, active },
    );
    if (!result.ok) {
      setDetailsError({ field: result.field, message: commitErrorMessage(result) });
      onStage("details");
      return { ok: false };
    }
    setDetailsError(null);
    return result;
  }

  function saveDetailsAndStay(nextStage?: WizardStage) {
    const committed = prepareDetailsCommit();
    if (!committed.ok) return;
    setSlug(committed.slug);
    if (creating) {
      onChange(committed.definition);
      onCreated(committed.serviceId);
      if (nextStage && nextStage !== "steps") onStage(nextStage);
      return;
    }
    if (committed.changed) onChange(committed.definition);
    if (nextStage) onStage(nextStage);
  }

  function handleStageChange(nextStage: WizardStage) {
    if (nextStage === stage) return;
    if (stage === "details" || detailsDirty || creating) {
      const committed = prepareDetailsCommit();
      if (!committed.ok) return;
      setSlug(committed.slug);
      if (committed.changed) onChange(committed.definition);
      if (creating) {
        onCreated(committed.serviceId);
        if (nextStage !== "steps") onStage(nextStage);
        return;
      }
    }
    onStage(nextStage);
  }

  async function handleSaveDraftAndExit() {
    const committed = prepareDetailsCommit();
    if (!committed.ok) return;
    setSlug(committed.slug);
    const nextDefinition = committed.definition;
    if (!creating && committed.changed) {
      onChange(nextDefinition);
    }
    const saved = await onSaveDraft(nextDefinition);
    if (saved) {
      onDetailsDirtyChange?.(false);
      onClose();
    }
  }

  function handlePreview() {
    const committed = prepareDetailsCommit();
    if (!committed.ok) return;
    setSlug(committed.slug);
    if (committed.changed) onChange(committed.definition);
    if (creating) onCreated(committed.serviceId);
    onPreview(committed.definition);
  }

  function handleBack() {
    if (!detailsDirty) {
      onClose();
      return;
    }
    const result = applyServiceDetailsToDefinition(
      definition,
      { creating, serviceId, slugRecords, reservedSlugs },
      { label, description, slug, active },
    );
    if (result.ok) {
      if (result.changed) onChange(result.definition);
      onDetailsDirtyChange?.(false);
      onClose();
      return;
    }
    setDetailsError({ field: result.field, message: commitErrorMessage(result) });
    onStage("details");
    ask({
      title: t("discardTitle"),
      message: t("detailsDiscardConfirm"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: () => {
        onDetailsDirtyChange?.(false);
        onClose();
      },
    });
  }

  const stages: { id: WizardStage; label: string }[] = [
    { id: "details", label: t("wizardDetails") },
    { id: "steps", label: t("wizardSteps") },
    { id: "pricing", label: t("wizardPricing") },
    { id: "review", label: t("wizardReview") },
  ];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-fit -ms-2 px-2 text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5"
            onClick={handleBack}
          >
            <ArrowLeft className="size-4 rtl:rotate-180" />
            {t("backToServices")}
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold tracking-tight">
              {creating ? t("addService", { label: concept }) : copy(service?.label ?? { en: "", ar: "" }, locale)}
            </h2>
            {dirty !== undefined || detailsDirty ? (
              <Badge variant={effectiveDirty || saveState === "failed" ? "destructive" : "outline"} className="text-xs">
                {saveState === "saving"
                  ? t("draftSaving")
                  : saveState === "failed"
                    ? t("draftSaveFailed")
                    : effectiveDirty
                      ? t("draftUnsaved")
                      : saveState === "saved"
                        ? t("draftSavedStatus")
                        : t("draftNoChanges")}
              </Badge>
            ) : null}
          </div>
          <p className="text-sm text-muted-foreground">{t("wizardPublishNote")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!creating ? (
            <Button
              type="button"
              variant="outline"
              disabled={!liveUrl}
              title={
                !liveUrl
                  ? t("liveLinkUnavailable")
                  : liveDiffersFromDraft
                    ? t("liveLinkDiffersNotice", { url: liveUrl })
                    : liveUrl
              }
              onClick={() => void copyLiveUrl()}
            >
              {copiedLive ? (
                <>
                  <Check className="size-4" data-icon="inline-start" />
                  {t("liveLinkCopied")}
                </>
              ) : (
                <>
                  <Link2 className="size-4" data-icon="inline-start" />
                  {t("copyLiveLink")}
                </>
              )}
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={saveState === "saving"}
            onClick={() => void handleSaveDraftAndExit()}
          >
            {t("saveDraftAndExit")}
          </Button>
          {!creating || (label.en.trim() && trimmedSlug && stats.steps > 0) ? (
            <Button type="button" variant="outline" onClick={handlePreview}>
              {t("previewDraft")}
            </Button>
          ) : null}
        </div>
      </div>

      {errorMessage ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          <span>{errorMessage}</span>
          {conflict && onReloadDraft ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void onReloadDraft()}>
              {t("loadSavedDraft")}
            </Button>
          ) : null}
        </div>
      ) : null}

      {creating ? (
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1" aria-label={t("wizardProgress")}>
          {stages.map((item, index) => {
            const active = stage === item.id;
            const done = stages.findIndex((entry) => entry.id === stage) > index;
            return (
              <li
                key={item.id}
                aria-current={active ? "step" : undefined}
                className={cn(
                  "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm",
                  active ? "border-primary/50 bg-card font-semibold text-foreground" : "border-transparent text-muted-foreground",
                )}
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-full border text-xs",
                    active ? "border-primary bg-primary text-primary-foreground" : done ? "border-primary text-primary" : "",
                  )}
                  aria-hidden="true"
                >
                  {done ? <Check className="size-3" /> : index + 1}
                </span>
                <span>{item.label}</span>
              </li>
            );
          })}
        </ol>
      ) : (
  <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/60 p-1">
          {stages.map((item) => {
            const active = stage === item.id;
            return (
              <Button
                key={item.id}
                size="sm"
                variant="ghost"
                disabled={creating && item.id !== "details" && !serviceId}
                className={cn(
                  "border transition-colors",
                  active
                    ? "border-border/70 bg-card text-foreground shadow-xs hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-secondary dark:hover:bg-secondary"
                    : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-card/50",
                )}
                onClick={() => handleStageChange(item.id)}
              >
                {item.label}
              </Button>
            );
          })}
        </div>
      )}

      {stage === "details" ? (
        <div className="grid max-w-3xl gap-3 rounded-xl border bg-card p-4">
          {detailsError && detailsError.field !== "slug" ? (
            <p id={detailsErrorId} className="text-sm text-destructive" role="alert">
              {detailsError.message}
            </p>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
          <Label className={fieldLabelClass}>
            <span>
              {t("englishName")}
              <span className="text-destructive"> *</span>
            </span>
            <Input
              value={label.en}
              aria-invalid={detailsError?.field === "label.en" || undefined}
              aria-describedby={detailsError?.field === "label.en" ? detailsErrorId : undefined}
              onChange={(event) => {
                const nextEn = event.target.value;
                setLabel({ ...label, en: nextEn });
                setDetailsError((prev) => (prev?.field === "label.en" ? null : prev));
                if (creating && !slugTouched) {
                  setSlug(nextEn.trim() ? slugifyServiceName(nextEn, reservedSlugs) : "");
                }
              }}
            />
          </Label>
          <Label className={fieldLabelClass}>
            <span>
              {t("arabicName")}
              <span className="text-destructive"> *</span>
            </span>
            <Input
              dir="rtl"
              value={label.ar}
              aria-invalid={detailsError?.field === "label.ar" || undefined}
              aria-describedby={detailsError?.field === "label.ar" ? detailsErrorId : undefined}
              onChange={(event) => {
                setLabel({ ...label, ar: event.target.value });
                setDetailsError((prev) => (prev?.field === "label.ar" ? null : prev));
              }}
            />
          </Label>
          </div>
          <div className="grid gap-1.5">
            <Label className={fieldLabelClass}>
              <span>
                {t("serviceSlug")}
                <span className="text-destructive"> *</span>
              </span>
              <div className="flex" dir="ltr">
                <span
                  className="inline-flex items-center rounded-s-lg border border-e-0 bg-muted px-3 text-sm text-muted-foreground"
                  aria-hidden="true"
                >
                  /s/
                </span>
                <Input
                  dir="ltr"
                  className="rounded-s-none"
                  value={slug}
                  placeholder="ecommerce"
                  aria-invalid={Boolean(slugValidationError || detailsError?.field === "slug") || undefined}
                  aria-describedby={slugValidationError || detailsError?.field === "slug" ? slugErrorId : undefined}
                  onChange={(event) => {
                    setSlugTouched(true);
                    setSlug(event.target.value);
                    setDetailsError((prev) => (prev?.field === "slug" ? null : prev));
                  }}
                />
              </div>
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("serviceSlugHelp", { slug: trimmedSlug || "service" })}
            </p>
            {slugValidationError || detailsError?.field === "slug" ? (
              <p id={slugErrorId} className="text-xs text-destructive" role="alert">
                {slugValidationError ?? detailsError?.message}
              </p>
            ) : null}
          </div>
          {!creating ? (
            <div className="grid gap-2 rounded-lg border bg-muted/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">{t("serviceSlugLiveUrl")}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!liveUrl}
                  title={!liveUrl ? t("liveLinkUnavailable") : liveUrl}
                  onClick={() => void copyLiveUrl()}
                >
                  {copiedLive ? (
                    <>
                      <Check className="size-3.5" data-icon="inline-start" />
                      {t("liveLinkCopied")}
                    </>
                  ) : (
                    <>
                      <Link2 className="size-3.5" data-icon="inline-start" />
                      {t("copyLiveLink")}
                    </>
                  )}
                </Button>
              </div>
              {liveUrl ? (
                <p className="truncate font-mono text-xs" dir="ltr">
                  {liveUrl}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">{t("liveLinkUnavailable")}</p>
              )}
              {liveDiffersFromDraft && liveUrl ? (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  {t("liveLinkDiffersNotice", { url: liveUrl })}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2">
          <Label className={fieldLabelClass}>
            <span>
              {t("englishDescription")}
              <span className="text-destructive"> *</span>
            </span>
            <Textarea
              value={description.en}
              aria-invalid={detailsError?.field === "description.en" || undefined}
              aria-describedby={detailsError?.field === "description.en" ? detailsErrorId : undefined}
              onChange={(event) => {
                setDescription({ ...description, en: event.target.value });
                setDetailsError((prev) => (prev?.field === "description.en" ? null : prev));
              }}
            />
          </Label>
          <Label className={fieldLabelClass}>
            <span>
              {t("arabicDescription")}
              <span className="text-destructive"> *</span>
            </span>
            <Textarea
              dir="rtl"
              value={description.ar}
              aria-invalid={detailsError?.field === "description.ar" || undefined}
              aria-describedby={detailsError?.field === "description.ar" ? detailsErrorId : undefined}
              onChange={(event) => {
                setDescription({ ...description, ar: event.target.value });
                setDetailsError((prev) => (prev?.field === "description.ar" ? null : prev));
              }}
            />
          </Label>
          </div>
          {creating ? (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
              {t("startsInactive", { label: concept })}
            </p>
          ) : (
            <div className="grid gap-1.5">
              <span className="text-sm font-medium">{t("activeStatus")}</span>
              <ActiveToggle
                checked={active}
                ariaLabel={`${t("activeStatus")} — ${active ? t("active") : t("inactive")}`}
                onCheckedChange={setActive}
              />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => saveDetailsAndStay(creating ? "steps" : undefined)}>
              {creating ? (
                <>
                  {t("wizardNext", { label: t("wizardNextSteps") })}
                  <ChevronRight className="size-4 rtl:rotate-180" data-icon="inline-end" aria-hidden="true" />
                </>
              ) : (
                t("saveQuestion")
              )}
            </Button>
            {!creating ? (
              <Button type="button" variant="outline" onClick={() => handleStageChange("steps")}>
                {t("wizardNextSteps")}
                <ChevronRight className="size-4 rtl:rotate-180" data-icon="inline-end" aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      {stage === "steps" && serviceId ? (
        <ServiceOutline
          definition={definition}
          locale={locale}
          serviceId={serviceId}
          onChange={onChange}
          onEditQuestion={onEditQuestion}
          onCopy={(stepId) => setCopyOpen({ stepId })}
        />
      ) : null}
      {creating && stage === "steps" && serviceId ? (
        <WizardNav
          backLabel={t("wizardBack")}
          nextLabel={t("wizardNext", { label: t("wizardPricing") })}
          onBack={() => handleStageChange("details")}
          onNext={() => handleStageChange("pricing")}
        />
      ) : null}

      {stage === "pricing" && serviceId ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">{t("wizardPricingHelp")}</p>
          <EstimateRules definition={definition} locale={locale} onChange={onChange} serviceFilter={serviceId} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => handleStageChange("steps")}>
              <ChevronLeft className="size-4 rtl:rotate-180" data-icon="inline-start" aria-hidden="true" />
              {t("wizardBack")}
            </Button>
            <Button type="button" onClick={() => handleStageChange("review")}>
              {t("wizardNext", { label: t("wizardNextReview") })}
              <ChevronRight className="size-4 rtl:rotate-180" data-icon="inline-end" aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : null}

      {stage === "review" && serviceId ? (
        <ServiceReview
          definition={definition}
          locale={locale}
          serviceId={serviceId}
          stats={stats}
          onStage={handleStageChange}
          onEditQuestion={onEditQuestion}
        />
      ) : null}

      <Dialog open={copyOpen !== null} onOpenChange={(open) => { if (!open) setCopyOpen(null); }}>
        {copyOpen && serviceId ? (
          <CopyQuestionDialog
            definition={definition}
            locale={locale}
            destination={{ serviceId, stepId: copyOpen.stepId }}
            onCancel={() => setCopyOpen(null)}
            onCopy={(next, questions, editQuestion) => {
              onChange(next);
              setCopyOpen(null);
              if (editQuestion) {
                onEditQuestion(editQuestion, { serviceId, stepId: copyOpen.stepId });
              }
            }}
          />
        ) : null}
      </Dialog>
      {confirm}
    </div>
  );
}

function WizardNav({
  backLabel,
  nextLabel,
  onBack,
  onNext,
}: {
  backLabel: string;
  nextLabel?: string;
  onBack: () => void;
  onNext?: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" onClick={onBack}>
        <ChevronLeft className="size-4 rtl:rotate-180" data-icon="inline-start" aria-hidden="true" />
        {backLabel}
      </Button>
      {nextLabel && onNext ? (
        <Button type="button" onClick={onNext}>
          {nextLabel}
          <ChevronRight className="size-4 rtl:rotate-180" data-icon="inline-end" aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

function ServiceOutline({
  definition,
  locale,
  serviceId,
  onChange,
  onEditQuestion,
  onCopy,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  serviceId: string;
  onChange: (definition: QuestionnaireV2) => void;
  onEditQuestion: (
    question: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) => void;
  onCopy: (stepId: string) => void;
}) {
  const t = useTranslations("staff");
  const { ask, confirm } = useConfirmDialog();
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  const conditionIssues = useMemo(() => {
    return findVisibilityConditionIssues(definition, locale);
  }, [definition, locale]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [stepTitle, setStepTitle] = useState<Localized>({ en: "", ar: "" });
  const [initialStepTitle, setInitialStepTitle] = useState<Localized>({ en: "", ar: "" });
  const [addingStep, setAddingStep] = useState(false);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const isStepDirty = stepTitle.en !== initialStepTitle.en || stepTitle.ar !== initialStepTitle.ar;

  function closeStepDialog() {
    setAddingStep(false);
    setEditingStepId(null);
  }

  function requestCloseStepDialog() {
    if (!isStepDirty) {
      closeStepDialog();
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: closeStepDialog,
    });
  }
  const [stepDupPending, setStepDupPending] = useState<{
    stepId: string;
    issues: CopyDependencyIssue[];
  } | null>(null);

  const steps = flow?.steps ?? [];
  const companyQuestionId = definition.systemBindings.companyNameQuestionId[serviceId];
  const [reorderingState, setReorderingState] = useState<{
    serviceId: string;
    stepId: string;
    questionIds: string[];
    error?: string;
  } | null>(null);
  const activeReorder = reorderingState && reorderingState.serviceId === serviceId ? reorderingState : null;
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const outlineUid = useId();
  const [moveState, setMoveState] = useState<{
    questionId: string;
    fromStepId: string;
    targetStepId: string;
    error?: string;
  } | null>(null);

  function stepDomId(stepId: string) {
    return `${outlineUid}-step-${stepId}`;
  }

  function jumpToStep(stepId: string) {
    setExpanded((current) => ({ ...current, [stepId]: true }));
    requestAnimationFrame(() => {
      const el = document.getElementById(stepDomId(stepId));
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById(`${stepDomId(stepId)}-toggle`)?.focus({ preventScroll: true });
    });
  }

  function applyMoveToStep() {
    if (!moveState || !flow) return;
    const { questionId, fromStepId, targetStepId } = moveState;
    if (fromStepId === targetStepId) return;
    const source = flow.steps.find((s) => s.stepId === fromStepId);
    const placementToMove = source?.questions.find((p) => p.questionId === questionId);
    if (!source || !placementToMove) return;
    const proposed = flow.steps.map((s) => {
      if (s.stepId === fromStepId) return { ...s, questions: s.questions.filter((p) => p.questionId !== questionId) };
      if (s.stepId === targetStepId) return { ...s, questions: [...s.questions, placementToMove] };
      return s;
    });
    const violation = findDependencyOrderViolation(
      definition,
      serviceId,
      [...definition.sharedLayout.initial, ...proposed, ...definition.sharedLayout.terminal],
      locale,
    );
    if (violation) {
      setMoveState({ ...moveState, error: violation.message });
      return;
    }
    const next = structuredClone(definition);
    const nextFlow = next.flows.find((f) => f.serviceId === serviceId);
    const nextSource = nextFlow?.steps.find((s) => s.stepId === fromStepId);
    const nextTarget = nextFlow?.steps.find((s) => s.stepId === targetStepId);
    if (!nextSource || !nextTarget) return;
    nextSource.questions = nextSource.questions.filter((p) => p.questionId !== questionId);
    nextTarget.questions.push(structuredClone(placementToMove));
    onChange(next);
    setExpanded((current) => ({ ...current, [targetStepId]: true }));
    setMoveState(null);
  }

  function handleDrop(targetSlot: number) {
    if (draggedIndex === null || !activeReorder) return;
    if (targetSlot === draggedIndex || targetSlot === draggedIndex + 1) {
      setDraggedIndex(null);
      setDropSlot(null);
      return;
    }
    const next = [...activeReorder.questionIds];
    const [moved] = next.splice(draggedIndex, 1);
    if (!moved) return;
    const insertIndex = draggedIndex < targetSlot ? targetSlot - 1 : targetSlot;
    next.splice(insertIndex, 0, moved);
    setReorderingState({
      ...activeReorder,
      questionIds: next,
      error: undefined,
    });
    setDraggedIndex(null);
    setDropSlot(null);
  }

  function applyReordering(stepId: string) {
    if (!activeReorder || activeReorder.stepId !== stepId || !flow) return;

    const targetStep = flow.steps.find((s) => s.stepId === stepId);
    if (!targetStep) return;

    const existingPlacementMap = new Map(targetStep.questions.map((p) => [p.questionId, p]));
    const newQuestions: QuestionPlacement[] = activeReorder.questionIds.map((qid) => {
      return existingPlacementMap.get(qid) ?? { questionId: qid, visibleWhen: { op: "always" } };
    });

    const proposedFlowSteps = flow.steps.map((s) => {
      if (s.stepId === stepId) {
        return { ...s, questions: newQuestions };
      }
      return s;
    });

    const violation = findDependencyOrderViolation(
      definition,
      serviceId,
      [
        ...definition.sharedLayout.initial,
        ...proposedFlowSteps,
        ...definition.sharedLayout.terminal,
      ],
      locale,
    );

    if (violation) {
      setReorderingState({
        ...activeReorder,
        error: violation.message,
      });
      return;
    }

    const next = structuredClone(definition);
    const nextFlow = next.flows.find((f) => f.serviceId === serviceId);
    const nextStep = nextFlow?.steps.find((s) => s.stepId === stepId);
    if (nextStep) {
      nextStep.questions = newQuestions;
    }
    onChange(next);
    setReorderingState(null);
  }

  function resolveDuplicateStep(resolution: CopyResolution) {
    if (!stepDupPending) return;
    const result = tryDuplicateStep(definition, { serviceId, stepId: stepDupPending.stepId }, serviceId, {
      copyRules: true,
      resolution,
    });
    if (result.kind === "ok") {
      setStepDupPending(null);
      onChange(result.definition);
    } else if (result.kind === "unresolved") {
      setStepDupPending({ stepId: stepDupPending.stepId, issues: result.issues });
    }
  }

  function handleDeactivateQuestion(questionId: string) {
    const impact = questionDeactivationImpact(definition, questionId, locale);
    if (impact.blocked) {
      ask({
        title: t("cannotDeactivateQuestion"),
        message: impact.reasons.join("\n\n"),
        confirmLabel: t("ok"),
      });
      return;
    }
    ask({
      title: t("deactivateQuestion"),
      message: t("deactivateQuestionConfirm"),
      confirmLabel: t("deactivate"),
      cancelLabel: t("cancel"),
      destructive: true,
      onConfirm: () => {
        const next = deactivateQuestionInDraft(definition, questionId);
        if (next) onChange(next);
      },
    });
  }

  function handleReactivateQuestion(questionId: string) {
    const impact = questionReactivationImpact(definition, questionId, locale);
    if (impact.blocked) {
      ask({
        title: t("cannotReactivateQuestion"),
        message: impact.reasons.join("\n\n"),
        confirmLabel: t("ok"),
      });
      return;
    }
    const next = reactivateQuestionInDraft(definition, questionId);
    if (next) onChange(next);
  }

  return (
    <div className="grid gap-3">
      {steps.length === 0 ? <p className="text-sm text-muted-foreground">{t("emptyServiceSteps")}</p> : null}
      <div className={cn(steps.length > 1 && "xl:grid xl:grid-cols-[14rem_minmax(0,1fr)] xl:items-start xl:gap-4")}>
      {steps.length > 1 ? (
        <nav
          aria-label={t("stepOutline")}
          className="sticky top-4 hidden max-h-[calc(100vh-2rem)] overflow-y-auto rounded-xl border bg-card p-2 xl:block"
        >
          <p className="px-2 pb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("stepOutline")}</p>
          <ol className="grid gap-0.5">
            {steps.map((placement, index) => {
              const step = definition.steps.find((item) => item.id === placement.stepId);
              const count = questionsInOrder(definition, serviceId, placement.stepId).length;
              return (
                <li key={placement.stepId}>
                  <button
                    type="button"
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => jumpToStep(placement.stepId)}
                  >
                    <span className="tabular-nums text-muted-foreground">{index + 1}.</span>
                    <span className="min-w-0 flex-1 truncate">{step ? copy(step.title, locale) : placement.stepId}</span>
                    <span className="tabular-nums text-xs text-muted-foreground">{count}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <ul className="grid min-w-0 gap-2">
        {steps.map((placement, index) => {
          const step = definition.steps.find((item) => item.id === placement.stepId);
          const open = expanded[placement.stepId] ?? true;
          const questions = questionsInOrder(definition, serviceId, placement.stepId);
          const isReordering = activeReorder?.stepId === placement.stepId;
          return (
            <li key={placement.stepId} id={stepDomId(placement.stepId)} className="scroll-mt-4 rounded-xl border bg-card">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <button
                  type="button"
                  id={`${stepDomId(placement.stepId)}-toggle`}
                  className="flex items-center gap-2 rounded-md text-start font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-expanded={open}
                  aria-controls={`${stepDomId(placement.stepId)}-body`}
                  aria-label={`${open ? t("collapseStep") : t("expandStep")}: ${step ? copy(step.title, locale) : placement.stepId}`}
                  onClick={() => setExpanded((current) => ({ ...current, [placement.stepId]: !open }))}
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-md border bg-muted/40" aria-hidden="true">
                    <ChevronRight className={cn("size-4 transition-transform rtl:rotate-180", open && "rotate-90 rtl:rotate-90")} />
                  </span>
                  <span>
                    {step ? copy(step.title, locale) : placement.stepId} · {questions.length} {t("questionCount").toLowerCase()}
                  </span>
                </button>
                <div className="flex items-center gap-1">
                  <MoveButtons
                    showUp={index > 0}
                    showDown={index < steps.length - 1}
                    onUp={() => onChange(moveStep(definition, serviceId, placement.stepId, -1))}
                    onDown={() => onChange(moveStep(definition, serviceId, placement.stepId, 1))}
                  />
                  <Button size="sm" variant="outline" onClick={() => {
                    const initial = step?.title ?? { en: "", ar: "" };
                    setEditingStepId(placement.stepId);
                    setStepTitle(initial);
                    setInitialStepTitle(initial);
                  }}>
                    {t("edit")}
                  </Button>
                  <RowMenu>
                    {questions.length >= 2 && !isReordering ? (
                      <DropdownMenuItem
                        onSelect={() => {
                          setExpanded((current) => ({ ...current, [placement.stepId]: true }));
                          setReorderingState({
                            serviceId,
                            stepId: placement.stepId,
                            questionIds: questions.map((q) => q.id),
                            error: undefined,
                          });
                        }}
                      >
                        <ArrowUpDown className="size-4" aria-hidden="true" />
                        {t("reorderQuestions")}
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem
                      onSelect={() => {
                        const result = tryDuplicateStep(definition, { serviceId, stepId: placement.stepId }, serviceId, { copyRules: true });
                        if (result.kind === "ok") {
                          onChange(result.definition);
                        } else if (result.kind === "unresolved") {
                          setStepDupPending({ stepId: placement.stepId, issues: result.issues });
                        }
                      }}
                    >
                      {t("duplicateStep")}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() => {
                        const impact = stepRemovalImpact(definition, serviceId, placement.stepId);
                        if (!impact.found) return;
                        if (impact.blockedQuestions.length > 0) {
                          const companyBlocked = impact.blockedQuestions.find((q) => q.reason === "company_binding");
                          ask({
                            title: t("blockedRemovalTitle"),
                            message: companyBlocked
                              ? t("blockedStepCompanyBinding", { question: companyBlocked.label })
                              : t("blockedQuestionSystem"),
                            confirmLabel: t("ok"),
                          });
                          return;
                        }
                        ask({
                          title: t("removeFromDraft"),
                          message:
                            impact.externalConditions.length > 0 || impact.rules.length > 0
                              ? t("removeStepDependencies", {
                                  questions: String(impact.questionIds.length),
                                  conditions: String(impact.externalConditions.length),
                                  details: impact.externalConditions.map((c) => c.label).join(", ") || "—",
                                  rules: String(impact.rules.length),
                                })
                              : t("removeStepConfirm"),
                          confirmLabel: t("removeFromDraft"),
                          cancelLabel: t("cancel"),
                          destructive: true,
                          onConfirm: () => {
                            const next = removeStepFromDraft(definition, serviceId, placement.stepId, {
                              kind: "remove-questions",
                              clearDependencies: true,
                            });
                            if (next) onChange(next);
                          },
                        });
                      }}
                    >
                      {t("removeFromDraft")}
                    </DropdownMenuItem>
                  </RowMenu>
                </div>
              </div>
              {open ? (
                <div id={`${stepDomId(placement.stepId)}-body`} className="grid gap-2 border-t px-3 py-3">
                  {isReordering ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/40 p-2.5">
                        <span className="text-sm font-medium">{t("reorderingQuestions")}</span>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setReorderingState(null)}
                          >
                            {t("cancel")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => applyReordering(placement.stepId)}
                          >
                            {t("applyToDraft")}
                          </Button>
                        </div>
                      </div>
                      {activeReorder.error ? (
                        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm text-destructive font-medium">
                          {activeReorder.error}
                        </div>
                      ) : null}
                      <div
                        className="grid gap-1.5"
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "move";
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                            setDropSlot(null);
                          }
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (dropSlot !== null) {
                            handleDrop(dropSlot);
                          }
                        }}
                      >
                        {activeReorder.questionIds.map((qid, qIndex) => {
                          const question = definition.questions.find((q) => q.id === qid);
                          if (!question) return null;
                          const qPlacement = placement.questions.find((p) => p.questionId === qid);
                          const deps = questionDependencies(question, qPlacement);
                          const depTitles = deps.map((id) => {
                            const depQ = definition.questions.find((q) => q.id === id);
                            return depQ ? copy(depQ.label, locale) : id;
                          });

                          const laterDeps = deps.filter((id) => activeReorder.questionIds.indexOf(id) > qIndex);
                          const isDraggingThis = draggedIndex === qIndex;
                          const showLineAbove =
                            dropSlot === qIndex &&
                            draggedIndex !== null &&
                            dropSlot !== draggedIndex &&
                            dropSlot !== draggedIndex + 1;

                          return (
                            <div key={question.id} className="grid gap-1.5">
                              {showLineAbove ? (
                                <div
                                  className="relative flex items-center py-1 -my-1 pointer-events-none transition-all"
                                  aria-hidden="true"
                                >
                                  <div className="h-1 w-full rounded-full bg-primary shadow-sm" />
                                  <div className="absolute -start-1 size-2.5 rounded-full bg-primary" />
                                  <div className="absolute -end-1 size-2.5 rounded-full bg-primary" />
                                </div>
                              ) : null}
                              <div
                                draggable
                                onDragStart={(e) => {
                                  if ((e.target as HTMLElement).closest("button")) {
                                    e.preventDefault();
                                    return;
                                  }
                                  e.dataTransfer.setData("text/plain", String(qIndex));
                                  e.dataTransfer.effectAllowed = "move";
                                  setDraggedIndex(qIndex);
                                }}
                                onDragEnd={() => {
                                  setDraggedIndex(null);
                                  setDropSlot(null);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  e.dataTransfer.dropEffect = "move";
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const isAfter = e.clientY > rect.top + rect.height / 2;
                                  const slot = isAfter ? qIndex + 1 : qIndex;
                                  if (dropSlot !== slot) {
                                    setDropSlot(slot);
                                  }
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const isAfter = e.clientY > rect.top + rect.height / 2;
                                  const slot = isAfter ? qIndex + 1 : qIndex;
                                  handleDrop(slot);
                                }}
                                className={cn(
                                  "flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 cursor-grab active:cursor-grabbing select-none transition-all",
                                  isDraggingThis && "opacity-40 border-dashed border-primary/60 scale-[0.99]",
                                )}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className="p-1 text-muted-foreground hover:text-foreground touch-none"
                                    aria-hidden="true"
                                    title={t("dragHandle")}
                                  >
                                    <GripVertical className="size-4" />
                                  </span>
                                  <div className="grid gap-0.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p className="font-medium text-sm">{copy(question.label, locale) || question.id}</p>
                                      {question.active === false ? (
                                        <Badge variant="muted" className="text-xs">{t("statusInactive")}</Badge>
                                      ) : null}
                                    </div>
                                    {depTitles.length > 0 ? (
                                      <p className="text-xs text-muted-foreground">
                                        {t("dependsOn", { questions: depTitles.join(", ") })}
                                      </p>
                                    ) : null}
                                    {laterDeps.length > 0 ? (
                                      <p role="status" className="flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300">
                                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                                        {t("reorderDependencyWarning", {
                                          questions: laterDeps
                                            .map((id) => {
                                              const depQ = definition.questions.find((q) => q.id === id);
                                              return depQ ? copy(depQ.label, locale) : id;
                                            })
                                            .join(", "),
                                        })}
                                      </p>
                                    ) : null}
                                  </div>
                                </div>
                                <div className="flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
                                  <MoveButtons
                                    showUp={qIndex > 0}
                                    showDown={qIndex < activeReorder.questionIds.length - 1}
                                    onUp={() => {
                                      if (qIndex <= 0) return;
                                      const next = [...activeReorder.questionIds];
                                      const [moved] = next.splice(qIndex, 1);
                                      if (!moved) return;
                                      next.splice(qIndex - 1, 0, moved);
                                      setReorderingState({
                                        ...activeReorder,
                                        questionIds: next,
                                        error: undefined,
                                      });
                                    }}
                                    onDown={() => {
                                      if (qIndex >= activeReorder.questionIds.length - 1) return;
                                      const next = [...activeReorder.questionIds];
                                      const [moved] = next.splice(qIndex, 1);
                                      if (!moved) return;
                                      next.splice(qIndex + 1, 0, moved);
                                      setReorderingState({
                                        ...activeReorder,
                                        questionIds: next,
                                        error: undefined,
                                      });
                                    }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {dropSlot === activeReorder.questionIds.length &&
                        draggedIndex !== null &&
                        dropSlot !== draggedIndex &&
                        dropSlot !== draggedIndex + 1 ? (
                          <div
                            className="relative flex items-center py-1 -my-1 pointer-events-none transition-all"
                            aria-hidden="true"
                          >
                            <div className="h-1 w-full rounded-full bg-primary shadow-sm" />
                            <div className="absolute -start-1 size-2.5 rounded-full bg-primary" />
                            <div className="absolute -end-1 size-2.5 rounded-full bg-primary" />
                          </div>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <>
                      {questions.length === 0 ? <p className="text-sm text-muted-foreground">{t("emptyStepQuestions")}</p> : null}
                      {questions.map((question) => {
                        const places = readPlacements(definition, question.id);
                        const rules = places.reduce((total, place) => total + conditionRuleCount(place.visibleWhen), 0);
                        const placeIssue = conditionIssues.find((i) => i.questionId === question.id && i.stepId === placement.stepId);
                        const isProjectName = question.id === companyQuestionId;
                        const listPlacement = placement.questions.find((p) => p.questionId === question.id);
                        const listDepTitles = questionDependencies(question, listPlacement).map((id) => {
                          const depQ = definition.questions.find((q) => q.id === id);
                          return depQ ? copy(depQ.label, locale) : id;
                        });
                        return (
                          <div key={question.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2">
                            <div className="grid gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-medium">{copy(question.label, locale) || question.id}</p>
                                {isProjectName ? (
                                  <Badge variant="outline">{t("projectNameBadge")}</Badge>
                                ) : null}
                                {placeIssue ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300"
                                    title={placeIssue.message}
                                  >
                                    <AlertTriangle className="size-3" />
                                    <span>{placeIssue.kind === "multi_parent" ? t("warningMultiParent") : t("warningCrossStep")}</span>
                                  </span>
                                ) : null}
                                {question.active === false ? (
                                  <Badge variant="muted">{t("statusInactive")}</Badge>
                                ) : null}
                                {listDepTitles.length > 0 || rules > 0 ? (
                                  <Badge variant="outline" className="gap-1 text-xs">
                                    <GitBranch className="size-3" aria-hidden="true" />
                                    {t("conditionalBadge")}
                                  </Badge>
                                ) : null}
                              </div>
                              {listDepTitles.length > 0 ? (
                                <p className="text-xs text-muted-foreground">
                                  {t("dependsOn", { questions: listDepTitles.join(", ") })}
                                </p>
                              ) : null}
                              <p className="text-sm text-muted-foreground">
                                {answerTypeLabel(question.type, t)}
                                {question.required ? ` · ${t("requiredField")}` : ""}
                                {rules > 0 ? ` · ${t("conditionalOne").split("·")[0]}` : ""}
                              </p>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button size="sm" variant="outline" onClick={() => onEditQuestion(question, { serviceId, stepId: placement.stepId })}>
                                {t("edit")}
                              </Button>
                              <RowMenu>
                                {question.type === "short_text" && question.active !== false && !isProjectName ? (
                                  <DropdownMenuItem
                                    onSelect={() =>
                                      onChange({
                                        ...definition,
                                        systemBindings: {
                                          ...definition.systemBindings,
                                          companyNameQuestionId: {
                                            ...definition.systemBindings.companyNameQuestionId,
                                            [serviceId]: question.id,
                                          },
                                        },
                                      })
                                    }
                                  >
                                    {t("setAsProjectName")}
                                  </DropdownMenuItem>
                                ) : null}
                                {steps.length > 1 ? (
                                  <DropdownMenuItem
                                    onSelect={() => {
                                      const firstOther = steps.find((s) => s.stepId !== placement.stepId);
                                      if (!firstOther) return;
                                      setMoveState({
                                        questionId: question.id,
                                        fromStepId: placement.stepId,
                                        targetStepId: firstOther.stepId,
                                      });
                                    }}
                                  >
                                    {t("moveToStep")}
                                  </DropdownMenuItem>
                                ) : null}
                                {question.active === false ? (
                                  <DropdownMenuItem onSelect={() => handleReactivateQuestion(question.id)}>
                                    {t("reactivateQuestion")}
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem onSelect={() => handleDeactivateQuestion(question.id)}>
                                    {t("deactivateQuestion")}
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem
                                  variant="destructive"
                                  onSelect={() => {
                                    const impact = removalImpact(definition, question.id);
                                    if (impact.blockedReason) {
                                      const serviceNames = impact.companyBindings
                                        .map((sid) => {
                                          const svc = definition.services.find((item) => item.id === sid);
                                          return svc ? copy(svc.label, locale) : sid;
                                        })
                                        .join(", ");
                                      ask({
                                        title: t("blockedRemovalTitle"),
                                        message:
                                          impact.blockedReason === "company_binding"
                                            ? t("blockedQuestionCompanyBinding", { services: serviceNames || serviceId })
                                            : t("blockedQuestionSystem"),
                                        confirmLabel: t("ok"),
                                      });
                                      return;
                                    }
                                    ask({
                                      title: t("removeFromDraft"),
                                      message:
                                        impact.conditions.length || impact.rules.length
                                          ? t("removeQuestionDependencies", {
                                              conditions: impact.conditions.map((item) => item.label).join(", ") || "—",
                                              rules: String(impact.rules.length),
                                            })
                                          : t("removeQuestionConfirm"),
                                      confirmLabel: t("removeFromDraft"),
                                      cancelLabel: t("cancel"),
                                      destructive: true,
                                      onConfirm: () => {
                                        const next = removeQuestionFromDraft(definition, question.id, {
                                          clearConditions: true,
                                          removeRules: true,
                                          clearCompanyBindings: true,
                                        });
                                        if (next) onChange(next);
                                      },
                                    });
                                  }}
                                >
                                  {t("removeFromDraft")}
                                </DropdownMenuItem>
                              </RowMenu>
                            </div>
                          </div>
                        );
                      })}
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => onEditQuestion(null, { serviceId, stepId: placement.stepId })}
                        >
                          <Plus className="size-3.5" data-icon="inline-start" />
                          {t("createQuestion")}
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => onCopy(placement.stepId)}>
                          <Copy className="size-3.5" data-icon="inline-start" />
                          {t("copyExistingQuestions")}
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      </div>
      <Button type="button" variant="outline" className="w-fit" onClick={() => {
        const initial = { en: "", ar: "" };
        setAddingStep(true);
        setStepTitle(initial);
        setInitialStepTitle(initial);
      }}>
        {t("addStep")}
      </Button>

      <Dialog open={addingStep || editingStepId !== null} onOpenChange={(open) => { if (!open) requestCloseStepDialog(); }}>
        <DialogContent persistent onEscapeKeyDown={() => requestCloseStepDialog()} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{addingStep ? t("newStep") : t("editStep")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <Label className={fieldLabelClass}>
              <span>
                {t("englishName")}
                <span className="text-destructive"> *</span>
              </span>
              <Input value={stepTitle.en} onChange={(event) => setStepTitle({ ...stepTitle, en: event.target.value })} />
            </Label>
            <Label className={fieldLabelClass}>
              <span>
                {t("arabicName")}
                <span className="text-destructive"> *</span>
              </span>
              <Input dir="rtl" value={stepTitle.ar} onChange={(event) => setStepTitle({ ...stepTitle, ar: event.target.value })} />
            </Label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={requestCloseStepDialog}>
              {t("cancel")}
            </Button>
            <Button
              onClick={() => {
                if (addingStep) {
                  onChange(addOwnedStep(definition, serviceId, stepTitle));
                } else if (editingStepId) {
                  onChange({
                    ...definition,
                    steps: definition.steps.map((step) => (step.id === editingStepId ? { ...step, title: stepTitle } : step)),
                  });
                }
                closeStepDialog();
              }}
            >
              {t("saveQuestion")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={moveState !== null} onOpenChange={(open) => { if (!open) setMoveState(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("moveToStepTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <Label className={fieldLabelClass}>
              <span>{t("destinationStep")}</span>
              <Select
                value={moveState?.targetStepId ?? ""}
                onValueChange={(value) => setMoveState((current) => (current ? { ...current, targetStepId: value, error: undefined } : current))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {steps
                    .filter((s) => s.stepId !== moveState?.fromStepId)
                    .map((s) => {
                      const st = definition.steps.find((item) => item.id === s.stepId);
                      return (
                        <SelectItem key={s.stepId} value={s.stepId}>
                          {st ? copy(st.title, locale) : s.stepId}
                        </SelectItem>
                      );
                    })}
                </SelectContent>
              </Select>
            </Label>
            {moveState?.error ? (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-sm font-medium text-destructive">
                {moveState.error}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMoveState(null)}>
              {t("cancel")}
            </Button>
            <Button onClick={applyMoveToStep}>{t("moveQuestionAction")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={stepDupPending !== null} onOpenChange={(open) => { if (!open) setStepDupPending(null); }}>
        <DialogContent persistent onEscapeKeyDown={() => setStepDupPending(null)} className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("copyDependenciesTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 text-sm">
            <p className="text-muted-foreground">{t("copyDependenciesBody")}</p>
            <ul className="grid gap-1.5 rounded-lg border bg-muted/20 p-3 text-xs">
              {stepDupPending?.issues.map((issue, idx) => (
                <li key={`${issue.dependentQuestionId}-${issue.targetKind}-${issue.referencedQuestionId}-${idx}`}>
                  <span className="font-medium">{copy(issue.dependentLabel, locale)}</span>{" "}
                  ({issue.targetKind === "notice" ? t("copyDependencyKindNotice") : t("copyDependencyKindVisibility")}) <ArrowRight className="inline size-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />{" "}
                  <span>{issue.referencedLabel ? copy(issue.referencedLabel, locale) : issue.referencedQuestionId}</span>
                </li>
              ))}
            </ul>
          </div>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setStepDupPending(null)}>
              {t("cancel")}
            </Button>
            <Button variant="outline" onClick={() => resolveDuplicateStep({ mode: "clear_unresolved" })}>
              {t("copyWithoutUnresolved")}
            </Button>
            {stepDupPending?.issues.every((issue) => issue.canIncludePrerequisite) ? (
              <Button onClick={() => resolveDuplicateStep({ mode: "include_prerequisites" })}>
                {t("copyIncludePrerequisites")}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirm}
    </div>
  );
}

function collectConditionFieldDetails(
  condition: Condition | undefined,
  field: string,
  acc: { usesSingleOp: boolean; usesMultiOp: boolean; values: Set<string> },
) {
  if (!condition) return;
  switch (condition.op) {
    case "always":
      return;
    case "eq":
      if (condition.field === field) {
        acc.usesSingleOp = true;
        acc.values.add(condition.value);
      }
      return;
    case "has":
      if (condition.field === field) {
        acc.usesMultiOp = true;
        acc.values.add(condition.value);
      }
      return;
    case "in":
      if (condition.field === field) {
        acc.usesSingleOp = true;
        for (const v of condition.values) acc.values.add(v);
      }
      return;
    case "any":
      if (condition.field === field) {
        acc.usesMultiOp = true;
        for (const v of condition.values) acc.values.add(v);
      }
      return;
    case "and":
    case "or":
      for (const r of condition.rules) collectConditionFieldDetails(r, field, acc);
  }
}

function targetOptionsForQuestion(definition: QuestionnaireV2, question: QuestionDefinition) {
  if (question.id === definition.systemBindings.serviceQuestionId) {
    return definition.services.map((s) => ({ value: s.id, label: s.label }));
  }
  return (question.options ?? []).map((o) => ({ value: o.value, label: o.label }));
}

function CopyQuestionDialog({
  definition,
  locale,
  destination,
  onCancel,
  onCopy,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  destination: { serviceId: string; stepId: string };
  onCancel: () => void;
  onCopy: (
    definition: QuestionnaireV2,
    questions: QuestionDefinition[],
    editFirst?: QuestionDefinition,
  ) => void;
}) {
  const t = useTranslations("staff");
  const { ask, confirm } = useConfirmDialog();
  const [search, setSearch] = useState("");
  const [serviceFilter, setServiceFilter] = useState("all");
  const [stepFilter, setStepFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedPreviewId, setExpandedPreviewId] = useState<string | null>(null);
  const [copyRules, setCopyRules] = useState(true);
  const [pendingResolution, setPendingResolution] = useState<{
    sourceIds: string[];
    editFirst: boolean;
    issues: CopyDependencyIssue[];
    remapByRef: Record<string, { targetQuestionId: string; valueMap: Record<string, string> } | null>;
  } | null>(null);

  const isCopyDirty = selectedIds.size > 0 || pendingResolution !== null || !copyRules;

  function requestCancelCopy() {
    if (!isCopyDirty) {
      onCancel();
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: onCancel,
    });
  }

  const destStep = definition.steps.find((s) => s.id === destination.stepId);
  const destService = definition.services.find((s) => s.id === destination.serviceId);

  const availableFilterSteps = useMemo(() => {
    if (serviceFilter === "all") {
      const stepIds = new Set<string>();
      for (const flow of definition.flows) {
        for (const step of flow.steps) {
          stepIds.add(step.stepId);
        }
      }
      return definition.steps.filter((s) => stepIds.has(s.id));
    }
    const flow = definition.flows.find((f) => f.serviceId === serviceFilter);
    if (!flow) return [];
    const stepIds = new Set(flow.steps.map((s) => s.stepId));
    return definition.steps.filter((s) => stepIds.has(s.id));
  }, [definition, serviceFilter]);

  const rows = useMemo(() => {
    return definition.questions.filter((question) => {
      const owner = questionOwner(definition, question.id);
      if (!owner || owner.shared) return false;
      if (serviceFilter !== "all" && owner.serviceId !== serviceFilter) return false;
      if (stepFilter !== "all" && owner.stepId !== stepFilter) return false;

      if (search.trim()) {
        const query = search.trim().toLowerCase();
        const en = question.label.en.toLowerCase();
        const ar = question.label.ar.toLowerCase();
        const id = question.id.toLowerCase();
        const options = question.options?.map((o) => `${o.label.en} ${o.label.ar}`).join(" ").toLowerCase() ?? "";
        if (!en.includes(query) && !ar.includes(query) && !id.includes(query) && !options.includes(query)) {
          return false;
        }
      }
      return true;
    });
  }, [definition, serviceFilter, stepFilter, search]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const selectAllCheckboxRef = useRef<HTMLInputElement>(null);
  const allVisibleSelected = rows.length > 0 && rows.every((q) => selectedIds.has(q.id));
  const someSelected = rows.some((q) => selectedIds.has(q.id)) && !allVisibleSelected;

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someSelected;
    }
  }, [someSelected]);

  function toggleSelectAll() {
    if (allVisibleSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const q of rows) next.delete(q.id);
        return next;
      });
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const q of rows) next.add(q.id);
        return next;
      });
    }
  }

  function runCopy(sourceIds: string[], editFirst: boolean, resolution?: CopyResolution) {
    const result = tryCopyQuestionsToStep(definition, sourceIds, destination, { copyRules, resolution });
    if (result.kind === "ok") {
      setPendingResolution(null);
      const editTarget = editFirst && result.questions.length > 0 ? result.questions[result.questions.length - 1] : undefined;
      onCopy(result.definition, result.questions, editTarget);
    } else if (result.kind === "unresolved") {
      const initialRemap: Record<string, { targetQuestionId: string; valueMap: Record<string, string> } | null> = {};
      for (const issue of result.issues) {
        if (!(issue.referencedQuestionId in initialRemap)) {
          initialRemap[issue.referencedQuestionId] = null;
        }
      }
      setPendingResolution({
        sourceIds,
        editFirst,
        issues: result.issues,
        remapByRef: initialRemap,
      });
    }
  }

  function handleBatchCopy() {
    const idsToCopy = rows.filter((q) => selectedIds.has(q.id)).map((q) => q.id);
    if (idsToCopy.length === 0) return;
    runCopy(idsToCopy, false);
  }

  function handleCopyAndEdit(questionId: string) {
    runCopy([questionId], true);
  }

  if (pendingResolution) {
    const refGroups = new Map<
      string,
      {
        referencedQuestionId: string;
        referencedLabel: Localized | null;
        canIncludePrerequisite: boolean;
        issues: CopyDependencyIssue[];
        usesSingleOp: boolean;
        usesMultiOp: boolean;
        referencedValues: string[];
        compatibleTargets: QuestionDefinition[];
      }
    >();

    for (const issue of pendingResolution.issues) {
      let group = refGroups.get(issue.referencedQuestionId);
      if (!group) {
        group = {
          referencedQuestionId: issue.referencedQuestionId,
          referencedLabel: issue.referencedLabel,
          canIncludePrerequisite: issue.canIncludePrerequisite,
          issues: [],
          usesSingleOp: false,
          usesMultiOp: false,
          referencedValues: [],
          compatibleTargets: [],
        };
        refGroups.set(issue.referencedQuestionId, group);
      }
      group.issues.push(issue);
      if (!issue.canIncludePrerequisite) group.canIncludePrerequisite = false;

      const dependentQuestion = definition.questions.find((q) => q.id === issue.dependentQuestionId);
      const dependentPlacement = readPlacements(definition, issue.dependentQuestionId).find(
        (p) => p.scope !== "initial" && p.scope !== "terminal",
      );
      const cond =
        issue.targetKind === "visibleWhen" ? dependentPlacement?.visibleWhen : dependentQuestion?.notice?.when;
      const details = { usesSingleOp: false, usesMultiOp: false, values: new Set<string>() };
      collectConditionFieldDetails(cond, issue.referencedQuestionId, details);
      group.usesSingleOp ||= details.usesSingleOp;
      group.usesMultiOp ||= details.usesMultiOp;
      for (const v of details.values) {
        if (!group.referencedValues.includes(v)) group.referencedValues.push(v);
      }
    }

    const firstTargets = pendingResolution.issues[0]?.validTargetQuestions ?? [];
    for (const group of refGroups.values()) {
      group.compatibleTargets = firstTargets.filter((target) => {
        if (group.usesSingleOp && group.usesMultiOp) return false;
        if (group.usesMultiOp && target.type !== "multi_choice" && target.type !== "country_multi") return false;
        if (group.usesSingleOp && (target.type === "multi_choice" || target.type === "country_multi")) return false;
        const targetOpts = targetOptionsForQuestion(definition, target);
        if (group.referencedValues.length > 0 && targetOpts.length === 0) return false;
        return true;
      });
    }

    const allCanInclude = [...refGroups.values()].every((g) => g.canIncludePrerequisite);

    return (
      <>
      <DialogContent persistent onEscapeKeyDown={() => requestCancelCopy()} className="sm:max-w-2xl max-h-[85vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="p-6 pb-3 border-b">
          <DialogTitle className="text-lg font-bold">{t("copyDependenciesTitle")}</DialogTitle>
          <p className="text-xs text-muted-foreground">{t("copyDependenciesBody")}</p>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-6 py-4 space-y-4">
          <ul className="grid gap-1.5 rounded-lg border bg-muted/20 p-3 text-xs">
            {pendingResolution.issues.map((issue, idx) => (
              <li key={`${issue.dependentQuestionId}-${issue.targetKind}-${issue.referencedQuestionId}-${idx}`}>
                <span className="font-medium">{copy(issue.dependentLabel, locale)}</span>{" "}
                ({issue.targetKind === "notice" ? t("copyDependencyKindNotice") : t("copyDependencyKindVisibility")}) <ArrowRight className="inline size-3.5 shrink-0 rtl:rotate-180" aria-hidden="true" />{" "}
                <span>{issue.referencedLabel ? copy(issue.referencedLabel, locale) : issue.referencedQuestionId}</span>
              </li>
            ))}
          </ul>

          {[...refGroups.values()].map((group) => {
            const sourceQ = definition.questions.find((q) => q.id === group.referencedQuestionId);
            const sourceOpts = sourceQ ? targetOptionsForQuestion(definition, sourceQ) : [];
            const currentMapping = pendingResolution.remapByRef[group.referencedQuestionId] ?? null;
            const selectedTarget = currentMapping
              ? group.compatibleTargets.find((c) => c.id === currentMapping.targetQuestionId) ?? null
              : null;
            const targetOpts = selectedTarget ? targetOptionsForQuestion(definition, selectedTarget) : [];

            return (
              <div key={group.referencedQuestionId} className="grid gap-2.5 rounded-lg border p-3 text-sm">
                <div className="font-medium">
                  {group.referencedLabel ? copy(group.referencedLabel, locale) : group.referencedQuestionId}
                </div>
                <Label className={fieldLabelClass}>
                  {t("copyMapToDestination")}
                  <Select
                    value={currentMapping ? currentMapping.targetQuestionId : "__clear__"}
                    onValueChange={(val) => {
                      setPendingResolution((prev) => {
                        if (!prev) return prev;
                        if (val === "__clear__") {
                          return {
                            ...prev,
                            remapByRef: { ...prev.remapByRef, [group.referencedQuestionId]: null },
                          };
                        }
                        const targetQ = group.compatibleTargets.find((c) => c.id === val);
                        const opts = targetQ ? targetOptionsForQuestion(definition, targetQ) : [];
                        const defaultValueMap: Record<string, string> = {};
                        for (const srcVal of group.referencedValues) {
                          const same = opts.find((o) => o.value === srcVal);
                          defaultValueMap[srcVal] = same?.value ?? opts[0]?.value ?? srcVal;
                        }
                        return {
                          ...prev,
                          remapByRef: {
                            ...prev.remapByRef,
                            [group.referencedQuestionId]: {
                              targetQuestionId: val,
                              valueMap: defaultValueMap,
                            },
                          },
                        };
                      });
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__clear__">{t("copyClearCondition")}</SelectItem>
                      {group.compatibleTargets.map((target) => (
                        <SelectItem key={target.id} value={target.id}>
                          {copy(target.label, locale) || target.id}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Label>
                {group.compatibleTargets.length === 0 ? (
                  <p className="text-xs text-muted-foreground">{t("copyNoCompatibleTarget")}</p>
                ) : null}

                {currentMapping && selectedTarget && targetOpts.length > 0 && group.referencedValues.length > 0 ? (
                  <div className="grid gap-2 rounded-md border bg-muted/20 p-2.5">
                    {group.referencedValues.map((srcVal) => {
                      const srcOpt = sourceOpts.find((o) => o.value === srcVal);
                      const mappedVal = currentMapping.valueMap[srcVal] ?? targetOpts[0]?.value ?? "";
                      return (
                        <div key={srcVal} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs">
                          <span className="truncate font-medium">
                            {srcOpt ? copy(srcOpt.label, locale) : srcVal}
                          </span>
                          <ArrowRight className="inline size-3.5 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
                          <Select
                            value={mappedVal}
                            onValueChange={(newTargetVal) => {
                              setPendingResolution((prev) => {
                                if (!prev) return prev;
                                const existing = prev.remapByRef[group.referencedQuestionId];
                                if (!existing) return prev;
                                return {
                                  ...prev,
                                  remapByRef: {
                                    ...prev.remapByRef,
                                    [group.referencedQuestionId]: {
                                      ...existing,
                                      valueMap: {
                                        ...existing.valueMap,
                                        [srcVal]: newTargetVal,
                                      },
                                    },
                                  },
                                };
                              });
                            }}
                          >
                            <SelectTrigger className="h-8 w-full text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {targetOpts.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                  {copy(opt.label, locale)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <DialogFooter className="p-4 px-6 border-t bg-muted/20 flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setPendingResolution(null)}>
            {t("wizardBack")}
          </Button>
          <div className="flex flex-wrap items-center gap-2 ms-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => runCopy(pendingResolution.sourceIds, pendingResolution.editFirst, { mode: "clear_unresolved" })}
            >
              {t("copyWithoutUnresolved")}
            </Button>
            {allCanInclude ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  runCopy(pendingResolution.sourceIds, pendingResolution.editFirst, { mode: "include_prerequisites" })
                }
              >
                {t("copyIncludePrerequisites")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              onClick={() =>
                runCopy(pendingResolution.sourceIds, pendingResolution.editFirst, {
                  mode: "explicit",
                  fieldRemap: pendingResolution.remapByRef,
                })
              }
            >
              {t("applyChanges")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
      {confirm}
      </>
    );
  }

  return (
    <>
    <DialogContent persistent onEscapeKeyDown={() => requestCancelCopy()} className="sm:max-w-2xl max-h-[85vh] flex flex-col p-0 overflow-hidden">
      <DialogHeader className="p-6 pb-3 border-b">
        <DialogTitle className="text-lg font-bold">{t("copyExistingQuestions")}</DialogTitle>
        <p className="text-xs text-muted-foreground">{t("copyCreatesIndependent")}</p>
        {destStep ? (
          <p className="text-xs text-muted-foreground mt-0.5">
            {t("destinationStep", {
              step: `${destService ? copy(destService.label, locale) + " › " : ""}${copy(destStep.title, locale)}`,
            })}
          </p>
        ) : null}

        <div className="grid gap-2 pt-3">
          <div className="relative">
            <Search className="absolute start-3 top-2.5 size-4 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              placeholder={t("searchQuestions")}
              onChange={(event) => setSearch(event.target.value)}
              className="ps-9 pe-9 h-9 text-sm"
            />
            {search ? (
              <button
                type="button"
                aria-label={t("clearSearch")}
                onClick={() => setSearch("")}
                className="absolute end-2.5 top-2.5 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={serviceFilter}
              onValueChange={(val) => {
                setServiceFilter(val);
                setStepFilter("all");
              }}
            >
              <SelectTrigger className="w-44" aria-label={t("filterByService")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allServices")}</SelectItem>
                {definition.services.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {copy(s.label, locale) || s.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Select
              value={stepFilter}
              onValueChange={(val) => setStepFilter(val)}
            >
              <SelectTrigger className="w-44" aria-label={t("filterByStep")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allSteps")}</SelectItem>
                {availableFilterSteps.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {copy(s.title, locale) || s.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </DialogHeader>

      {rows.length > 0 ? (
        <div className="flex items-center justify-between px-6 py-2 border-b bg-muted/20">
          <label className="flex items-center gap-2.5 ps-3 text-xs font-medium cursor-pointer select-none">
            <input
              ref={selectAllCheckboxRef}
              type="checkbox"
              checked={allVisibleSelected}
              onChange={toggleSelectAll}
              className="size-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer shrink-0"
              aria-label={t("selectAll")}
            />
            <span>{t("selectAll")}</span>
          </label>
          <div className="pe-3 flex items-center gap-2">
            {selectedIds.size > 0 ? (
              <Badge variant="secondary" className="text-xs">
                {t("selectedCount", { count: selectedIds.size })}
              </Badge>
            ) : (
              <span className="text-xs text-muted-foreground">
                {rows.length} {t("questionCount").toLowerCase()}
              </span>
            )}
          </div>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto p-6 py-3 space-y-2">
        {rows.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            {t("noQuestionsFound")}
          </div>
        ) : (
          rows.map((question) => {
            const isSelected = selectedIds.has(question.id);
            const isExpanded = expandedPreviewId === question.id;
            const owner = questionOwner(definition, question.id);
            const ownerService = definition.services.find((item) => item.id === owner?.serviceId);
            const ownerStep = definition.steps.find((item) => item.id === owner?.stepId);
            const hasRules = (definition.estimateRules ?? []).some((r) => r.questionId === question.id);

            return (
              <div
                key={question.id}
                className={cn(
                  "rounded-lg border transition-colors",
                  isSelected
                    ? "border-primary bg-primary/5"
                    : "border-border bg-card hover:bg-muted/40"
                )}
              >
                <div className="flex items-center gap-3 p-3">
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => toggleSelect(question.id)}
                    className="size-4 rounded border-gray-300 text-primary focus:ring-primary cursor-pointer shrink-0"
                    aria-label={`Select ${copy(question.label, locale)}`}
                  />

                  <div
                    className="flex-1 min-w-0 cursor-pointer select-none"
                    onClick={() => toggleSelect(question.id)}
                  >
                    <p className="font-medium text-sm leading-snug">
                      {copy(question.label, locale) || question.id}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5"
                      onClick={() => setExpandedPreviewId(isExpanded ? null : question.id)}
                      title={isExpanded ? t("hideDetails") : t("viewDetails")}
                    >
                      <Eye className="size-3.5" />
                      <span>
                        {isExpanded ? t("hideDetails") : t("viewDetails")}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2.5 text-xs inline-flex items-center gap-1.5"
                      onClick={() => handleCopyAndEdit(question.id)}
                      title={t("copyAndEdit")}
                    >
                      <Pencil className="size-3.5" />
                      <span>{t("copyAndEdit")}</span>
                    </Button>
                  </div>
                </div>

                {isExpanded ? (
                  <div className="border-t bg-muted/20 px-4 py-3 text-xs space-y-2 rounded-b-lg">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="outline" className="text-[11px] font-normal py-0">
                        {answerTypeLabel(question.type, t)}
                      </Badge>
                      {ownerService ? (
                        <Badge variant="secondary" className="text-[11px] font-normal py-0">
                          {copy(ownerService.label, locale)} {ownerStep ? `› ${copy(ownerStep.title, locale)}` : ""}
                        </Badge>
                      ) : null}
                      {question.required ? (
                        <Badge variant="info" className="text-[11px] font-normal py-0">
                          {t("requiredField")}
                        </Badge>
                      ) : null}
                      {question.options && question.options.length > 0 ? (
                        <span className="text-[11px] tabular-nums text-muted-foreground">
                          {t("optionsCount", { count: question.options.length })}
                        </span>
                      ) : null}
                      {hasRules ? (
                        <Badge variant="outline" className="text-[11px] font-normal py-0 text-emerald-800 dark:text-emerald-300">
                          {t("hasRules")}
                        </Badge>
                      ) : null}
                    </div>
                    {question.help && (question.help.en || question.help.ar) ? (
                      <p className="text-muted-foreground italic">
                        {copy(question.help, locale)}
                      </p>
                    ) : null}
                    {question.options && question.options.length > 0 ? (
                      <div className="space-y-1 pt-1">
                        <p className="font-semibold text-muted-foreground uppercase text-[10px] tracking-wider">
                          {t("optionsCount", { count: question.options.length })}:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                          {question.options.map((opt) => (
                            <div key={opt.value} className="flex items-center gap-1.5 text-muted-foreground">
                              <span className="size-1 rounded-full bg-muted-foreground/60 shrink-0" />
                              <span className="truncate">{copy(opt.label, locale)}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      <div className="p-4 px-6 border-t bg-muted/20 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-xs cursor-pointer">
          <input
            type="checkbox"
            checked={copyRules}
            onChange={(event) => setCopyRules(event.target.checked)}
            className="size-4 rounded border-gray-300 text-primary focus:ring-primary"
          />
          <span>{t("copyPricingRules")}</span>
        </label>
        <div className="flex items-center gap-2 ms-auto">
          <Button variant="outline" size="sm" onClick={requestCancelCopy}>
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            disabled={selectedIds.size === 0}
            onClick={handleBatchCopy}
          >
            {t("copySelectedQuestions", { count: selectedIds.size })}
          </Button>
        </div>
      </div>
    </DialogContent>
    {confirm}
    </>
  );
}

function ServiceReview({
  definition,
  locale,
  serviceId,
  stats,
  onStage,
  onEditQuestion,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  serviceId: string;
  stats: { steps: number; questions: number; issues: string[] };
  onStage: (stage: WizardStage) => void;
  onEditQuestion: (
    question: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) => void;
}) {
  const t = useTranslations("staff");
  const service = definition.services.find((item) => item.id === serviceId);
  const flow = definition.flows.find((item) => item.serviceId === serviceId);
  const [catalog, setCatalog] = useState<CatalogSnapshot[]>([]);
  const [hourlyRate, setHourlyRate] = useState<string | null>(null);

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

  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of definition.questions) map.set(item.id, copy(item.label, locale));
    return map;
  }, [definition.questions, locale]);

  const optionValues = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of definition.questions) {
      for (const option of item.options ?? []) map.set(`${item.id}:${option.value}`, copy(option.label, locale));
    }
    for (const type of definition.services) {
      map.set(`${definition.systemBindings.serviceQuestionId}:${type.id}`, copy(type.label, locale));
    }
    return map;
  }, [definition, locale]);

  const serviceRules = useMemo(
    () => estimateRulesOf(definition).filter((rule) => rule.serviceId === serviceId),
    [definition, serviceId],
  );

  const linkedCatalogSummary = useMemo(() => {
    const counts = new Map<string, number>();
    for (const rule of serviceRules) {
      counts.set(rule.catalogItemId, (counts.get(rule.catalogItemId) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([catalogItemId, count]) => {
      const item = catalog.find((entry) => entry.id === catalogItemId) ?? null;
      return { catalogItemId, item, count };
    });
  }, [catalog, serviceRules]);

  return (
    <div className="grid gap-4">
      <div className="grid gap-2 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{service ? copy(service.label, locale) : serviceId}</p>
          <Badge variant={service?.active ? "success" : "muted"}>
            {service?.active ? t("active") : t("inactive")}
          </Badge>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {stats.steps} {t("stepCount").toLowerCase()} · {stats.questions} {t("questionCount").toLowerCase()}
        </p>
        {stats.issues.length > 0 ? (
          <ul className="grid gap-1 text-sm text-destructive">
            {stats.issues.map((issue) => (
              <li key={issue}>
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => onStage(issue.includes("company") ? "details" : "steps")}>
                  {issue}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div>
            <Badge variant="success">{t("reviewReady")}</Badge>
          </div>
        )}
      </div>

      <div className="grid gap-2 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">{t("pricingRulesSummary")}</h3>
            <Badge variant="muted" className="tabular-nums">{serviceRules.length}</Badge>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => onStage("pricing")}>
            {t("editPricingRules")}
          </Button>
        </div>
        {serviceRules.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("noPricingRulesForService")}</p>
        ) : (
          <ul className="grid gap-1.5 text-sm">
            {linkedCatalogSummary.map(({ catalogItemId, item, count }) => {
              const price = item ? catalogPriceSummary(item, hourlyRate) : null;
              const freq = item
                ? t(
                    item.billingFrequency === "once"
                      ? "frequencyOnce"
                      : item.billingFrequency === "monthly"
                        ? "frequencyMonthly"
                        : "frequencyYearly",
                  )
                : null;
              return (
                <li key={catalogItemId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 font-medium">
                    {item?.internalName ?? catalogItemId}
                    {count > 1 ? (
                      <span className="ms-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                        ×{count}
                      </span>
                    ) : null}
                  </span>
                  {price && freq ? (
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {price.kind === "missing" ? t("needsPricing") : `${price.amount} · ${freq}`}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ul className="grid gap-2">
        {(flow?.steps ?? []).map((placement) => {
          const step = definition.steps.find((item) => item.id === placement.stepId);
          return (
            <li key={placement.stepId} className="rounded-lg border px-3 py-2">
              <p className="font-medium">{step ? copy(step.title, locale) : placement.stepId}</p>
              <ul className="mt-2 grid gap-1 text-sm text-muted-foreground">
                {placement.questions.map((item) => {
                  const question = definition.questions.find((candidate) => candidate.id === item.questionId);
                  return (
                    <li key={item.questionId}>
                      <button
                        type="button"
                        className="text-start underline-offset-2 hover:underline"
                        onClick={() => question && onEditQuestion(question, { serviceId, stepId: placement.stepId })}
                      >
                        {question ? copy(question.label, locale) : item.questionId}
                        {item.visibleWhen.op !== "always"
                          ? ` · ${conditionLabel(item.visibleWhen, names, optionValues)}`
                          : ""}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => onStage("pricing")}>
          <ChevronLeft className="size-4 rtl:rotate-180" data-icon="inline-start" aria-hidden="true" />
          {t("wizardBack")}
        </Button>
        <Button type="button" onClick={() => onStage("steps")}>
          {t("openService")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("reviewPublishWhole")}</p>
    </div>
  );
}
