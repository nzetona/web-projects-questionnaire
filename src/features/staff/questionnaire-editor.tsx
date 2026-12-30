"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AlertTriangle, ChevronDown, ChevronUp, CircleHelp, MoreHorizontal, XIcon } from "lucide-react";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { QuestionnaireForm } from "@/features/questionnaire/form";
import { useConfirmDialog } from "@/features/staff/confirm-dialog";
import { OptionSelect } from "@/features/staff/option-select";
import {
  isValidServiceSlug,
  type PublishedLinksSummary,
  type RestoreSlugConflict,
  type ServiceSlugRecord,
} from "@/features/questionnaire/slugs";
import type { Definition, Localized, QuestionType } from "@/features/questionnaire/types";
import {
  findVisibilityConditionIssues,
  projectToRuntime,
  type QuestionnaireV2,
  type QuestionDefinition,
  type VisibilityConditionIssue,
} from "@/features/questionnaire/v2";
import {
  deactivateQuestionInDraft,
  questionDeactivationImpact,
  questionOwner,
  questionReactivationImpact,
  reactivateQuestionInDraft,
  removalImpact,
  removeQuestionFromDraft,
} from "@/features/questionnaire/ownership";
import { EstimateRules } from "./estimate-rules";
import {
  blankQuestion,
  conditionLabel,
  conditionRuleCount,
  duplicateQuestion,
  moveQuestion,
  questionsInOrder,
  readPlacements,
  referencingQuestions,
  writePlacements,
  type PlacementDraft,
} from "./questionnaire-edit";
import { QuestionDialog } from "./questionnaire-dialog";
import { pageSlice, RecordTable } from "./questionnaire-table";
import { ServiceWorkspace } from "./service-workspace";

type DraftState = {
  definition: QuestionnaireV2;
  revision: number;
  baseVersionId: string | null;
  restoredFromVersionId: string | null;
  updatedAt: string;
};

type VersionRow = {
  id: string;
  versionNumber: number;
  label: string;
  changeSummary: string | null;
  publisherName: string | null;
  restoredFromVersionId: string | null;
  createdAt: string;
  live: boolean;
};

type PreviewState =
  | { kind: "draft"; definition?: QuestionnaireV2 }
  | { kind: "version"; id: string; versionNumber: number; definition: Definition };

type EditorTab = "services" | "questions" | "rules" | "history";
type DialogTab = "content" | "answer" | "placement" | "conditions";

const QUESTION_TYPES: QuestionType[] = [
  "single_choice_cards",
  "single_choice",
  "multi_choice",
  "country_multi",
  "short_text",
  "long_text",
  "url",
  "url_list",
  "email",
  "phone",
];

const fieldLabelClass = "grid w-full gap-1.5";

function copy(value: Localized, locale: "en" | "ar") {
  return value[locale] || value.en;
}

function changeLines(before: Definition, after: Definition, locale: "en" | "ar") {
  const unique = (definition: Definition) => [...new Map(definition.questions.map((question) => [question.id, question])).values()];
  const previous = unique(before);
  const next = unique(after);
  const previousIds = new Set(previous.map((question) => question.id));
  const nextIds = new Set(next.map((question) => question.id));
  const label = (question: Definition["questions"][number]) => question.label[locale] || question.label.en;
  const lines: string[] = [];
  for (const question of next) {
    if (!previousIds.has(question.id)) lines.push(label(question));
  }
  for (const question of previous) {
    if (!nextIds.has(question.id) || next.find((item) => item.id === question.id && (item.label.en !== question.label.en || item.type !== question.type || item.required !== question.required))) {
      if (!lines.includes(label(question))) lines.push(label(question));
    }
  }
  return lines.slice(0, 8);
}

const rowClass = "group h-14";
const cellClass = "py-2";

function HelpNote({ summary, detail }: { summary: string; detail: string }) {
  const t = useTranslations("staff");
  return (
    <p className="flex items-center gap-1 text-sm text-muted-foreground">
      <span>{summary}</span>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="text-muted-foreground" aria-label={t("help")}>
            <CircleHelp className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-xs text-balance">{detail}</TooltipContent>
      </Tooltip>
    </p>
  );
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

function ConditionCell({
  places,
  names,
  values,
  stepTitle,
  onOpen,
  issue,
}: {
  places: PlacementDraft[];
  names: Map<string, string>;
  values: Map<string, string>;
  stepTitle: (stepId: string) => string;
  onOpen: () => void;
  issue?: VisibilityConditionIssue;
}) {
  const t = useTranslations("staff");
  const rules = places.reduce((total, place) => total + conditionRuleCount(place.visibleWhen), 0);
  if (rules === 0) return <span>{t("alwaysVisible")}</span>;
  const joiners = { and: t("conditionAnd"), or: t("conditionOr") };
  const conditional = places.filter((place) => place.visibleWhen.op !== "always");
  return (
    <button type="button" className="text-start text-sm" onClick={onOpen}>
      <span className="underline-offset-2 hover:underline">{rules === 1 ? t("conditionalOne") : t("conditionalMany", { count: rules })}</span>
      {conditional.map((place) => (
        <span key={`${place.scope}-${place.stepId}`} className="mt-1 block text-xs text-muted-foreground">
          {stepTitle(place.stepId)}: {conditionLabel(place.visibleWhen, names, values, joiners)}
        </span>
      ))}
      {issue ? (
        <span
          className="mt-1 inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-200"
          title={issue.message}
        >
          <AlertTriangle className="size-3" />
          <span>{issue.kind === "multi_parent" ? t("warningMultiParent") : t("warningCrossStep")}</span>
        </span>
      ) : null}
    </button>
  );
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

export function QuestionnaireEditor({
  viewerIsAdmin,
  initialDraft,
  initialSlugRecords = [],
  initialPublishedLinks = null,
}: {
  viewerIsAdmin: boolean;
  initialDraft: DraftState | null;
  initialSlugRecords?: ServiceSlugRecord[];
  initialPublishedLinks?: PublishedLinksSummary | null;
}) {
  const t = useTranslations("staff");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const [draft, setDraft] = useState<DraftState | null>(initialDraft);
  const draftRef = useRef<DraftState | null>(initialDraft);
  const [slugRecords, setSlugRecords] = useState<ServiceSlugRecord[]>(initialSlugRecords);
  const [publishedLinks, setPublishedLinks] = useState<PublishedLinksSummary | null>(initialPublishedLinks);
  const [restoreConflict, setRestoreConflict] = useState<{
    versionId: string;
    conflicts: RestoreSlugConflict[];
    overrides: Record<string, string>;
  } | null>(null);
  const [tab, setTab] = useState<EditorTab>("services");
  const [isEditingService, setIsEditingService] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [serviceDetailsDirty, setServiceDetailsDirty] = useState(false);
  const [serverSyncSeq, setServerSyncSeq] = useState(0);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [savedAt, setSavedAt] = useState(initialDraft?.updatedAt ?? null);
  const [conflict, setConflict] = useState(false);
  const [summary, setSummary] = useState("");
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishIssues, setPublishIssues] = useState<string[]>([]);
  const [publishChanges, setPublishChanges] = useState<string[]>([]);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [dialogTab, setDialogTab] = useState<DialogTab>("content");
  const [question, setQuestion] = useState<QuestionDefinition | null>(null);
  const [placements, setPlacements] = useState<PlacementDraft[]>([]);
  const [dialogDirty, setDialogDirty] = useState(false);
  const [focusServiceId, setFocusServiceId] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const idPrefix = useId();
  const publishErrorId = `${idPrefix}-publish-error`;
  const publishHintId = `${idPrefix}-publish-hint`;
  const publishSummaryHintId = `${idPrefix}-publish-summary-hint`;
  const { ask, confirm } = useConfirmDialog();

  const definition = draft?.definition;
  const effectiveDirty = dirty || serviceDetailsDirty;

  useEffect(() => {
    if (!viewerIsAdmin) return;
    void fetch("/api/staff/questionnaire/versions")
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as { versions?: VersionRow[] } | null;
        if (response.ok && body?.versions) setVersions(body.versions);
      })
      .catch(() => {});
  }, [viewerIsAdmin]);

  useEffect(() => {
    if (!effectiveDirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [effectiveDirty]);

  function update(next: QuestionnaireV2) {
    const current = draftRef.current;
    if (!current) return;
    const updated = { ...current, definition: next };
    draftRef.current = updated;
    setDraft(updated);
    setDirty(true);
    setMessage("");
  }

  async function cloneDraft() {
    setBusy(true);
    try {
      const response = await fetch("/api/staff/questionnaire/draft", { method: "POST" });
      const body = (await response.json().catch(() => null)) as {
        draft?: DraftState;
        slugRecords?: ServiceSlugRecord[];
        publishedLinks?: PublishedLinksSummary;
      } | null;
      setBusy(false);
      if (!response.ok || !body?.draft) {
        setMessage(t("saveFailed"));
        return;
      }
      draftRef.current = body.draft;
      setDraft(body.draft);
      if (body.slugRecords) setSlugRecords(body.slugRecords);
      if (body.publishedLinks !== undefined) setPublishedLinks(body.publishedLinks);
      setSavedAt(body.draft.updatedAt);
      setDirty(false);
      setServiceDetailsDirty(false);
      setConflict(false);
      setServerSyncSeq((n) => n + 1);
      setSaveState("idle");
      setMessage("");
    } catch {
      setBusy(false);
      setMessage(t("networkError"));
    }
  }

  async function saveDraft(overrideDefinition?: QuestionnaireV2) {
    const current = draftRef.current;
    if (!current) return false;
    const definitionToSave = overrideDefinition ?? current.definition;
    setBusy(true);
    setSaveState("saving");
    try {
      const response = await fetch("/api/staff/questionnaire/draft", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: definitionToSave, revision: current.revision }),
      });
      const body = (await response.json().catch(() => null)) as {
        definition?: QuestionnaireV2;
        revision?: number;
        issues?: string[];
        slugRecords?: ServiceSlugRecord[];
        publishedLinks?: PublishedLinksSummary;
      } | null;
      setBusy(false);
      if (response.status === 409) {
        setSaveState("failed");
        setConflict(true);
        setMessage(t("draftConflict"));
        return false;
      }
      if (!response.ok || typeof body?.revision !== "number") {
        setSaveState("failed");
        setMessage(body?.issues?.join(" ") || t("draftInvalid"));
        return false;
      }
      const updatedAt = new Date().toISOString();
      const nextDraft: DraftState = {
        ...current,
        definition: body.definition ?? definitionToSave,
        revision: body.revision,
        updatedAt,
      };
      draftRef.current = nextDraft;
      setDraft(nextDraft);
      if (body.slugRecords) setSlugRecords(body.slugRecords);
      if (body.publishedLinks !== undefined) setPublishedLinks(body.publishedLinks);
      setSavedAt(updatedAt);
      setDirty(false);
      setServiceDetailsDirty(false);
      setConflict(false);
      setSaveState("saved");
      setMessage("");
      return true;
    } catch {
      setBusy(false);
      setSaveState("failed");
      setMessage(t("networkError"));
      return false;
    }
  }

  async function reloadDraft() {
    try {
      const response = await fetch("/api/staff/questionnaire/draft");
      const body = (await response.json().catch(() => null)) as {
        draft?: DraftState;
        slugRecords?: ServiceSlugRecord[];
        publishedLinks?: PublishedLinksSummary;
      } | null;
      if (!response.ok || !body?.draft) {
        setMessage(t("saveFailed"));
        return;
      }
      draftRef.current = body.draft;
      setDraft(body.draft);
      if (body.slugRecords) setSlugRecords(body.slugRecords);
      if (body.publishedLinks !== undefined) setPublishedLinks(body.publishedLinks);
      setSavedAt(body.draft.updatedAt);
      setDirty(false);
      setServiceDetailsDirty(false);
      setConflict(false);
      setServerSyncSeq((n) => n + 1);
      setSaveState("idle");
      setMessage("");
    } catch {
      setMessage(t("networkError"));
    }
  }

  async function openPublish() {
    const current = draftRef.current;
    if (!current || effectiveDirty) {
      setMessage(t("saveBeforePublish"));
      return;
    }
    const liveVersion = versions.find((version) => version.live);
    const lines: string[] = [];
    if (liveVersion) {
      try {
        const response = await fetch(`/api/staff/questionnaire/versions/${liveVersion.id}`);
        const body = (await response.json().catch(() => null)) as { definition?: Definition } | null;
        if (body?.definition) lines.push(...changeLines(body.definition, projectToRuntime(current.definition, { includeInactive: true }), locale === "ar" ? "ar" : "en"));
      } catch {
        setMessage(t("networkError"));
        return;
      }
    }
    setPublishChanges(lines);
    setPublishIssues([]);
    setPublishOpen(true);
  }

  async function publish() {
    const current = draftRef.current;
    if (!current || effectiveDirty || !summary.trim()) {
      setPublishIssues([t("publishRequiresSummary")]);
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/staff/questionnaire/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changeSummary: summary, revision: current.revision }),
      });
      const body = (await response.json().catch(() => null)) as {
        issues?: string[];
        slugRecords?: ServiceSlugRecord[];
        publishedLinks?: PublishedLinksSummary;
      } | null;
      setBusy(false);
      if (response.status === 409) {
        setConflict(true);
        setPublishOpen(false);
        setMessage(t("draftConflict"));
        return;
      }
      if (!response.ok) {
        setPublishIssues(body?.issues ?? [t("publishInvalid")]);
        return;
      }
      if (body?.slugRecords) setSlugRecords(body.slugRecords);
      if (body?.publishedLinks !== undefined) setPublishedLinks(body.publishedLinks);
      setPublishOpen(false);
      setMessage(t("draftPublished"));
      setSummary("");
      try {
        const listed = await fetch("/api/staff/questionnaire/versions");
        const listedBody = (await listed.json().catch(() => null)) as { versions?: VersionRow[] } | null;
        if (listed.ok && listedBody?.versions) setVersions(listedBody.versions);
      } catch {
        // Published successfully; history list refresh is best-effort.
      }
    } catch {
      setBusy(false);
      setPublishIssues([t("networkError")]);
    }
  }

  async function discardDraft() {
    const current = draftRef.current;
    if (!current) return;
    setBusy(true);
    try {
      const response = await fetch("/api/staff/questionnaire/draft", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: current.revision }),
      });
      setBusy(false);
      if (response.status === 409) {
        setConflict(true);
        setMessage(t("draftConflict"));
        return;
      }
      if (!response.ok) {
        setMessage(t("saveFailed"));
        return;
      }
      draftRef.current = null;
      setDraft(null);
      setDirty(false);
      setServiceDetailsDirty(false);
      setConflict(false);
      setServerSyncSeq((n) => n + 1);
      setPreview(null);
      setMessage("");
    } catch {
      setBusy(false);
      setMessage(t("networkError"));
    }
  }

  function discard() {
    ask({
      title: t("discardDraftTitle"),
      message: t("discardConfirm"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("cancel"),
      destructive: true,
      onConfirm: () => { void discardDraft(); },
    });
  }

  async function restoreVersion(versionId: string, slugOverrides?: Record<string, string>) {
    const current = draftRef.current;
    if (!current) return;
    setBusy(true);
    try {
      const response = await fetch("/api/staff/questionnaire/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          versionId,
          revision: current.revision,
          confirm: true,
          ...(slugOverrides ? { slugOverrides } : {}),
        }),
      });
      const body = (await response.json().catch(() => null)) as {
        error?: string;
        conflicts?: RestoreSlugConflict[];
        draft?: DraftState;
        slugRecords?: ServiceSlugRecord[];
        publishedLinks?: PublishedLinksSummary;
      } | null;
      setBusy(false);
      if (response.status === 409 && body?.error === "slug_conflict" && Array.isArray(body.conflicts)) {
        const overrides: Record<string, string> = {};
        for (const item of body.conflicts) {
          overrides[item.serviceId] = item.suggestedSlug;
        }
        setRestoreConflict({
          versionId,
          conflicts: body.conflicts,
          overrides,
        });
        return;
      }
      if (response.status === 409) {
        setRestoreConflict(null);
        setConflict(true);
        setMessage(t("draftConflict"));
        return;
      }
      if (!response.ok || !body?.draft) {
        setMessage(t("saveFailed"));
        return;
      }
      setRestoreConflict(null);
      draftRef.current = body.draft;
      setDraft(body.draft);
      if (body.slugRecords) setSlugRecords(body.slugRecords);
      if (body.publishedLinks !== undefined) setPublishedLinks(body.publishedLinks);
      setSavedAt(body.draft.updatedAt);
      setDirty(false);
      setServiceDetailsDirty(false);
      setConflict(false);
      setServerSyncSeq((n) => n + 1);
      setSaveState("saved");
      setPreview(null);
      setMessage(t("draftSaved"));
    } catch {
      setBusy(false);
      setMessage(t("networkError"));
    }
  }

  function openQuestion(
    existing: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const next = existing ? structuredClone(existing) : blankQuestion();
    const isExistingInDraft = Boolean(
      existing && currentDefinition.questions.some((item) => item.id === existing.id),
    );
    const owner = isExistingInDraft && existing ? questionOwner(currentDefinition, existing.id) : null;
    const serviceId = options?.serviceId ?? (owner && !owner.shared ? owner.serviceId : undefined);
    const stepId = options?.stepId ?? owner?.stepId;
    setQuestion(next);
    const existingPlacements = isExistingInDraft && existing ? readPlacements(currentDefinition, existing.id) : [];
    if (existingPlacements.length > 0) {
      setPlacements(existingPlacements.slice(0, 1));
    } else if (serviceId && stepId) {
      const flow = currentDefinition.flows.find((f) => f.serviceId === serviceId);
      const isStepValid = Boolean(flow?.steps.some((s) => s.stepId === stepId));
      if (isStepValid) {
        setPlacements([{ scope: serviceId, stepId, visibleWhen: { op: "always" } }]);
      } else {
        setPlacements([{ scope: serviceId, stepId: "", visibleWhen: { op: "always" } }]);
      }
    } else if (serviceId) {
      setPlacements([{ scope: serviceId, stepId: "", visibleWhen: { op: "always" } }]);
    } else {
      setPlacements([]);
    }
    setDialogTab(options?.tab ?? "content");
    setDialogDirty(false);
    setOpenId(isExistingInDraft && existing ? existing.id : "new");
  }

  function duplicate(id: string) {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition) return;
    const created = duplicateQuestion(currentDefinition, id);
    if (!created) return;
    update(created.definition);
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuestion(created.question);
    setPlacements(created.placements.slice(0, 1));
    setDialogTab("content");
    setDialogDirty(false);
    setOpenId(created.question.id);
  }

  function removeQuestion(id: string) {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition) return;
    const impact = removalImpact(currentDefinition, id);
    if (impact.blockedReason) {
      const serviceNames = impact.companyBindings
        .map((sid) => {
          const svc = currentDefinition.services.find((item) => item.id === sid);
          return svc ? copy(svc.label, locale) : sid;
        })
        .join(", ");
      ask({
        title: t("blockedRemovalTitle"),
        message:
          impact.blockedReason === "company_binding"
            ? t("blockedQuestionCompanyBinding", { services: serviceNames || "—" })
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
        const latestDefinition = draftRef.current?.definition;
        if (!latestDefinition) return;
        const next = removeQuestionFromDraft(latestDefinition, id, {
          clearConditions: true,
          removeRules: true,
          clearCompanyBindings: true,
        });
        if (next) update(next);
      },
    });
  }

  function deactivateQuestion(id: string) {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition) return;
    const impact = questionDeactivationImpact(currentDefinition, id, locale === "ar" ? "ar" : "en");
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
        const latestDefinition = draftRef.current?.definition;
        if (!latestDefinition) return;
        const next = deactivateQuestionInDraft(latestDefinition, id);
        if (next) update(next);
      },
    });
  }

  function reactivateQuestion(id: string) {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition) return;
    const impact = questionReactivationImpact(currentDefinition, id, locale === "ar" ? "ar" : "en");
    if (impact.blocked) {
      ask({
        title: t("cannotReactivateQuestion"),
        message: impact.reasons.join("\n\n"),
        confirmLabel: t("ok"),
      });
      return;
    }
    const next = reactivateQuestionInDraft(currentDefinition, id);
    if (next) update(next);
  }

  function finishClose() {
    setOpenId(null);
    setQuestion(null);
    setDialogDirty(false);
    const focus = returnFocus.current;
    window.setTimeout(() => focus?.focus(), 0);
  }

  function closeDialog() {
    if (!dialogDirty) {
      finishClose();
      return;
    }
    ask({
      title: t("discardTitle"),
      message: t("unsavedWarning"),
      confirmLabel: t("discardAction"),
      cancelLabel: t("keepEditing"),
      destructive: true,
      onConfirm: finishClose,
    });
  }

  function applyQuestion() {
    const currentDefinition = draftRef.current?.definition;
    if (!currentDefinition || !question) return;
    const next = { ...question };
    if (next.help && next.help.en.trim() === "" && next.help.ar.trim() === "") delete next.help;
    update(writePlacements(currentDefinition, next, placements));
    setOpenId(null);
    setQuestion(null);
    setDialogDirty(false);
    const focus = returnFocus.current;
    window.setTimeout(() => focus?.focus(), 0);
  }

  if (!viewerIsAdmin) return <p className="text-sm text-muted-foreground">{t("editorDenied")}</p>;

  if (!draft || !definition) {
    return (
      <div className="grid gap-3">
        <h1 className="text-xl font-bold">{t("questionnaire")}</h1>
        <p className="text-sm text-muted-foreground">{t("noDraft")}</p>
        <Button className="w-fit" disabled={busy} onClick={() => void cloneDraft()}>
          {t("cloneDraft")}
        </Button>
        {message ? <p className="text-sm">{message}</p> : null}
      </div>
    );
  }

  const live = versions.find((version) => version.live);
  const previewDefinition =
    preview?.kind === "version"
      ? preview.definition
      : projectToRuntime(preview?.definition ?? definition, { includeInactive: true });

  const showMainHeader = !isEditingService || tab !== "services";

  return (
    <div className="grid gap-4">
      {showMainHeader ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid gap-2">
              <h1 className="text-xl font-bold">{t("questionnaire")}</h1>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="success" className="tabular-nums">
                  {t("liveVersion")} {live ? live.versionNumber : t("unknownPublisher")}
                </Badge>
                <Badge variant={effectiveDirty || saveState === "failed" ? "destructive" : "outline"}>
                  {saveState === "saving" ? t("draftSaving") : saveState === "failed" ? t("draftSaveFailed") : effectiveDirty ? t("draftUnsaved") : saveState === "saved" ? t("draftSavedStatus") : t("draftNoChanges")}
                </Badge>
                {savedAt ? <span className="text-sm tabular-nums text-muted-foreground">{t("lastSaved", { time: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }).format(new Date(savedAt)) })}</span> : null}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => void discard()}>{t("discardDraft")}</Button>
              <Button variant="outline" disabled={busy || saveState === "saving"} onClick={() => void saveDraft()}>{t("saveDraft")}</Button>
              <Button variant="outline" onClick={() => setPreview({ kind: "draft" })}>{t("previewDraft")}</Button>
              <Button
                disabled={busy || effectiveDirty}
                aria-describedby={effectiveDirty ? publishHintId : undefined}
                onClick={() => void openPublish()}
              >
                {t("publishVersion")}
              </Button>
            </div>
          </div>
          {effectiveDirty ? (
            <p id={publishHintId} className="text-sm text-muted-foreground">
              {t("saveBeforePublish")}
            </p>
          ) : null}
          {message ? (
            <p className={conflict || saveState === "failed" ? "text-sm text-destructive" : "text-sm"} role="alert">
              {message}
            </p>
          ) : null}
          {conflict ? <Button variant="outline" className="w-fit" onClick={() => void reloadDraft()}>{t("loadSavedDraft")}</Button> : null}

          <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/60 p-1">
            {(["services", "questions", "rules", "history"] as const).map((item) => {
              const active = tab === item;
              return (
                <Button
                  key={item}
                  size="sm"
                  variant="ghost"
                  className={cn(
                    "border transition-colors",
                    active
                      ? "border-border/70 bg-card text-foreground shadow-xs hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-secondary dark:hover:bg-secondary"
                      : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-card/50",
                  )}
                  onClick={() => setTab(item)}
                >
                  {item === "services"
                    ? t("servicesTab")
                    : item === "rules"
                      ? t("rulesTab")
                      : t(item === "questions" ? "questionsTab" : "historyTab")}
                </Button>
              );
            })}
          </div>
        </>
      ) : null}

      {preview ? (
        <div className="grid gap-3 rounded-xl border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="grid gap-1">
              <p className="text-sm font-medium">
                {preview.kind === "draft"
                  ? `${t("previewingDraft")}${effectiveDirty ? ` · ${t("draftUnsaved")}` : ""}`
                  : `${t("previewingVersion")} ${preview.versionNumber}`}
              </p>
              <p className="text-sm text-muted-foreground">{t("previewNoSubmit")}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => setPreview(null)}
            >
              <XIcon data-icon="inline-start" />
              {t("backToEditor")}
            </Button>
          </div>
          <QuestionnaireForm versionId={preview.kind === "draft" ? "draft" : preview.id} definition={previewDefinition} receipt={null} preview />
        </div>
      ) : null}

      {tab === "services" ? (
        <ServiceWorkspace
          definition={definition}
          locale={locale}
          onChange={update}
          onEditQuestion={openQuestion}
          onPreview={(overrideDefinition) =>
            setPreview(overrideDefinition ? { kind: "draft", definition: overrideDefinition } : { kind: "draft" })
          }
          onSaveDraft={async (overrideDefinition) => {
            const saved = await saveDraft(overrideDefinition);
            if (saved) setTab("services");
            return saved;
          }}
          initialServiceId={focusServiceId}
          onEditingChange={setIsEditingService}
          dirty={effectiveDirty}
          saveState={saveState}
          errorMessage={message}
          conflict={conflict}
          onReloadDraft={reloadDraft}
          serverSyncSeq={serverSyncSeq}
          onDetailsDirtyChange={setServiceDetailsDirty}
          onClose={() => setFocusServiceId(null)}
          onRemovedService={(id) => {
            if (focusServiceId === id) setFocusServiceId(null);
          }}
          slugRecords={slugRecords}
          publishedLinks={publishedLinks}
        />
      ) : null}
      {tab === "questions" ? (
        <QuestionsTable
          definition={definition}
          locale={locale}
          onEdit={(question, options) => {
            const owner = question ? questionOwner(definition, question.id) : null;
            const serviceId = options?.serviceId ?? (owner && !owner.shared ? owner.serviceId : undefined);
            const stepId = options?.stepId ?? owner?.stepId;
            if (serviceId) setFocusServiceId(serviceId);
            openQuestion(question, {
              tab: options?.tab,
              serviceId,
              stepId,
            });
          }}
          onDuplicate={duplicate}
          onDeactivate={deactivateQuestion}
          onReactivate={reactivateQuestion}
          onDelete={removeQuestion}
          onChange={update}
          onOpenService={(id) => {
            setFocusServiceId(id);
            setTab("services");
          }}
        />
      ) : null}
      {tab === "rules" ? <EstimateRules definition={definition} locale={locale} onChange={update} /> : null}
      {tab === "history" ? (
        <HistoryTable
          versions={versions}
          locale={locale}
          onPreview={(version) => {
            void (async () => {
              try {
                const response = await fetch(`/api/staff/questionnaire/versions/${version.id}`);
                const body = (await response.json().catch(() => null)) as { versionNumber?: number; definition?: Definition } | null;
                if (!response.ok || !body?.definition || typeof body.versionNumber !== "number") {
                  setMessage(t("saveFailed"));
                  return;
                }
                setPreview({ kind: "version", id: version.id, versionNumber: body.versionNumber, definition: body.definition });
              } catch {
                setMessage(t("networkError"));
              }
            })();
          }}
          onRestore={(versionId) => {
            ask({
              title: t("restore"),
              message: t("restoreConfirm"),
              confirmLabel: t("restore"),
              cancelLabel: t("cancel"),
              onConfirm: () => { void restoreVersion(versionId); },
            });
          }}
        />
      ) : null}

      <Dialog open={openId !== null} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        {question ? (
          <QuestionDialog
            definition={definition}
            locale={locale}
            question={question}
            placements={placements}
            dialogTab={dialogTab}
            title={openId === "new" ? t("newQuestion") : t("editQuestion")}
            onTab={setDialogTab}
            onQuestion={(next) => {
              setQuestion(next);
              setDialogDirty(true);
            }}
            onPlacements={(next) => {
              setPlacements(next);
              setDialogDirty(true);
            }}
            onApply={applyQuestion}
            onCancel={closeDialog}
            onManageTypes={() => {
              setOpenId(null);
              setQuestion(null);
              setTab("services");
            }}
            onOpenService={(serviceId) => {
              setOpenId(null);
              setQuestion(null);
              setDialogDirty(false);
              setFocusServiceId(serviceId);
              setTab("services");
            }}
          />
        ) : null}
      </Dialog>
      <Dialog open={publishOpen} onOpenChange={(open) => { if (!busy) setPublishOpen(open); }}>
        <DialogContent persistent className="sm:max-w-lg" onEscapeKeyDown={() => { if (!busy) setPublishOpen(false); }}>
          <DialogHeader>
            <DialogTitle>{t("publishTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <p className="text-sm">{t("currentLive")}: {live ? live.versionNumber : t("unknownPublisher")}</p>
            <p className="text-sm">{t("nextVersion")}: {Math.max(0, ...versions.map((version) => version.versionNumber)) + 1}</p>
            <div className="grid gap-1">
              <p className="text-sm font-medium">{t("publishChanges")}</p>
              <ul className="grid gap-1 text-sm text-muted-foreground">
                {publishChanges.map((line, index) => <li key={`${index}:${line}`}>{line}</li>)}
              </ul>
            </div>
            <Label className={fieldLabelClass}>
              <span>
                {t("changeSummary")}
                <span className="text-destructive"> *</span>
              </span>
              <Input
                value={summary}
                aria-invalid={publishIssues.length > 0 || undefined}
                aria-describedby={
                  [
                    !summary.trim() ? publishSummaryHintId : null,
                    publishIssues.length > 0 ? publishErrorId : null,
                  ]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                onChange={(event) => setSummary(event.target.value)}
              />
            </Label>
            {!summary.trim() ? (
              <p id={publishSummaryHintId} className="text-xs text-muted-foreground">
                {t("publishRequiresSummary")}
              </p>
            ) : null}
            {publishIssues.length > 0 ? (
              <div id={publishErrorId} role="alert" className="grid gap-1">
                {publishIssues.map((issue) => (
                  <button key={issue} type="button" className="text-start text-sm text-destructive" onClick={() => {
                    const match = definition.questions.find((item) => issue.includes(item.id));
                    setPublishOpen(false);
                    if (match) openQuestion(match);
                    else setTab("services");
                  }}>{issue}</button>
                ))}
              </div>
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPublishOpen(false)}>{t("cancel")}</Button>
            <Button
              disabled={busy || !summary.trim()}
              aria-describedby={!summary.trim() ? publishSummaryHintId : undefined}
              onClick={() => void publish()}
            >
              {t("publishVersion")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={restoreConflict !== null} onOpenChange={(open) => { if (!open && !busy) setRestoreConflict(null); }}>
        <DialogContent persistent className="sm:max-w-lg" onEscapeKeyDown={() => { if (!busy) setRestoreConflict(null); }}>
          <DialogHeader>
            <DialogTitle>{t("restoreSlugConflictTitle")}</DialogTitle>
            <DialogDescription>{t("restoreSlugConflictBody")}</DialogDescription>
          </DialogHeader>
          {restoreConflict ? (
            <div className="grid gap-4">
              {restoreConflict.conflicts.map((item) => {
                const value = restoreConflict.overrides[item.serviceId] ?? "";
                const trimmed = value.trim();
                const invalidFormat = !isValidServiceSlug(trimmed);
                const reservedByOther = slugRecords.some(
                  (record) => record.slug === trimmed && record.serviceId !== item.serviceId,
                );
                const hasSlugError = invalidFormat || reservedByOther;
                const slugErrorId = `${idPrefix}-restore-slug-${item.serviceId}-error`;
                return (
                  <div key={item.serviceId} className="grid gap-2 rounded-lg border p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium">{copy(item.serviceLabel, locale)}</span>
                      <Badge variant="outline" className="font-mono text-xs" dir="ltr">
                        {item.requestedSlug || "—"}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {item.reason === "reserved"
                        ? t("restoreSlugOwnedBy", {
                            owner: item.ownerServiceLabel
                              ? copy(item.ownerServiceLabel, locale)
                              : item.ownerServiceId ?? "",
                          })
                        : item.reason === "duplicate"
                          ? t("serviceSlugDuplicate")
                          : t("serviceSlugInvalid")}
                    </p>
                    <Label className={fieldLabelClass}>
                      <span>
                        {t("restoreSlugOverrideLabel", { service: copy(item.serviceLabel, locale) })}
                        <span className="text-destructive"> *</span>
                      </span>
                      <Input
                        dir="ltr"
                        value={value}
                        aria-invalid={hasSlugError || undefined}
                        aria-describedby={hasSlugError ? slugErrorId : undefined}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          setRestoreConflict((current) =>
                            current
                              ? {
                                  ...current,
                                  overrides: {
                                    ...current.overrides,
                                    [item.serviceId]: nextVal,
                                  },
                                }
                              : null,
                          );
                        }}
                      />
                    </Label>
                    {invalidFormat ? (
                      <p id={slugErrorId} className="text-xs text-destructive" role="alert">{t("serviceSlugInvalid")}</p>
                    ) : reservedByOther ? (
                      <p id={slugErrorId} className="text-xs text-destructive" role="alert">{t("serviceSlugReserved")}</p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRestoreConflict(null)}>
              {t("cancel")}
            </Button>
            <Button
              disabled={
                busy ||
                !restoreConflict ||
                restoreConflict.conflicts.some((item) => {
                  const val = (restoreConflict.overrides[item.serviceId] ?? "").trim();
                  return (
                    !isValidServiceSlug(val) ||
                    slugRecords.some((record) => record.slug === val && record.serviceId !== item.serviceId)
                  );
                })
              }
              onClick={() => {
                if (!restoreConflict) return;
                const cleanOverrides = Object.fromEntries(
                  Object.entries(restoreConflict.overrides).map(([key, val]) => [key, val.trim()]),
                );
                void restoreVersion(restoreConflict.versionId, cleanOverrides);
              }}
            >
              {t("restoreWithNewSlugs")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {confirm}
    </div>
  );
}

function QuestionsTable({
  definition,
  locale,
  onEdit,
  onDuplicate,
  onDeactivate,
  onReactivate,
  onDelete,
  onChange,
  onOpenService,
}: {
  definition: QuestionnaireV2;
  locale: "en" | "ar";
  onEdit: (
    question: QuestionDefinition | null,
    options?: { tab?: DialogTab; serviceId?: string; stepId?: string },
  ) => void;
  onDuplicate: (id: string) => void;
  onDeactivate: (id: string) => void;
  onReactivate: (id: string) => void;
  onDelete: (id: string) => void;
  onChange: (definition: QuestionnaireV2) => void;
  onOpenService: (serviceId: string) => void;
}) {
  const t = useTranslations("staff");
  const concept = copy(definition.serviceLabel, locale);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [stepFilter, setStepFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [answerFilter, setAnswerFilter] = useState("all");
  const [requiredFilter, setRequiredFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState("all");
  const [moreFilters, setMoreFilters] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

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

  const conditionIssues = useMemo(() => {
    const map = new Map<string, VisibilityConditionIssue>();
    for (const issue of findVisibilityConditionIssues(definition, locale)) {
      map.set(issue.questionId, issue);
    }
    return map;
  }, [definition, locale]);

  const placementsByQuestion = useMemo(() => {
    const map = new Map<string, PlacementDraft[]>();
    const take = (steps: QuestionnaireV2["sharedLayout"]["initial"], scope: string) => {
      for (const step of steps) {
        for (const item of step.questions) {
          const entry: PlacementDraft = { scope, stepId: step.stepId, visibleWhen: item.visibleWhen };
          const existing = map.get(item.questionId);
          if (existing) existing.push(entry);
          else map.set(item.questionId, [entry]);
        }
      }
    };
    take(definition.sharedLayout.initial, "initial");
    take(definition.sharedLayout.terminal, "terminal");
    for (const flow of definition.flows) take(flow.steps, flow.serviceId);
    return map;
  }, [definition]);

  const orderingReady =
    typeFilter !== "all" &&
    stepFilter !== "all" &&
    search.trim() === "" &&
    statusFilter === "all" &&
    answerFilter === "all" &&
    requiredFilter === "all" &&
    conditionFilter === "all";

  const rows = useMemo(() => {
    const source = orderingReady ? questionsInOrder(definition, typeFilter, stepFilter) : definition.questions;
    return source.filter((item) => {
      const places = placementsByQuestion.get(item.id) ?? [];
      const haystack = `${item.label.en} ${item.label.ar} ${item.id}`.toLowerCase();
      if (search.trim() && !haystack.includes(search.trim().toLowerCase())) return false;
      if (!orderingReady && typeFilter !== "all" && !places.some((place) => place.scope === typeFilter)) return false;
      if (!orderingReady && stepFilter !== "all" && !places.some((place) => place.stepId === stepFilter)) return false;
      if (statusFilter === "active" && item.active === false) return false;
      if (statusFilter === "inactive" && item.active !== false) return false;
      if (answerFilter !== "all" && item.type !== answerFilter) return false;
      if (requiredFilter === "required" && !item.required) return false;
      if (requiredFilter === "optional" && item.required) return false;
      const conditional = places.some((place) => place.visibleWhen.op !== "always");
      if (conditionFilter === "conditional" && !conditional) return false;
      if (conditionFilter === "always" && conditional) return false;
      return true;
    });
  }, [definition, placementsByQuestion, orderingReady, typeFilter, stepFilter, statusFilter, search, answerFilter, requiredFilter, conditionFilter]);

  function stepTitle(stepId: string) {
    const step = definition.steps.find((item) => item.id === stepId);
    return step ? copy(step.title, locale) : stepId;
  }

  function typeName(scope: string) {
    if (scope === "initial" || scope === "terminal") return t("allTypesLabel");
    const type = definition.services.find((item) => item.id === scope);
    return type ? copy(type.label, locale) : scope;
  }

  const visible = pageSlice(rows, page, pageSize);
  const extraFilters = [answerFilter, requiredFilter, conditionFilter].filter((value) => value !== "all").length;

  const filteredService = definition.services.find((type) => type.id === typeFilter);
  const flow = filteredService ? definition.flows.find((f) => f.serviceId === filteredService.id) : null;
  const isStepValidInService = Boolean(flow?.steps.some((step) => step.stepId === stepFilter));

  const prefillPlacement =
    filteredService && isStepValidInService
      ? { serviceId: filteredService.id, stepId: stepFilter }
      : undefined;

  return (
    <div className="grid gap-2">
      <HelpNote summary={t("orderingShort", { label: concept })} detail={t("orderingNeedsFilter")} />
      <RecordTable
        page={page}
        pageSize={pageSize}
        total={rows.length}
        onPage={setPage}
        onPageSize={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        action={
          <Button variant="outline" onClick={() => onEdit(null, prefillPlacement)}>
            {t("newQuestion")}
          </Button>
        }
        filters={
          <>
            <Input
              className="h-8 max-w-56"
              value={search}
              placeholder={t("searchQuestions")}
              aria-label={t("searchQuestions")}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
            <OptionSelect
              label={concept}
              value={typeFilter}
              onValueChange={(value) => { setTypeFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allTypes") },
                { value: "initial", label: t("sharedStart") },
                { value: "terminal", label: t("sharedEnd") },
                ...definition.services.map((type) => ({ value: type.id, label: copy(type.label, locale) })),
              ]}
            />
            <OptionSelect
              label={t("step")}
              value={stepFilter}
              onValueChange={(value) => { setStepFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allSteps") },
                ...definition.steps.map((step) => ({ value: step.id, label: copy(step.title, locale) })),
              ]}
            />
            <OptionSelect
              label={t("status")}
              value={statusFilter}
              onValueChange={(value) => { setStatusFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allStatuses") },
                { value: "active", label: t("statusActive") },
                { value: "inactive", label: t("statusInactive") },
              ]}
            />
            <Button type="button" size="sm" variant={moreFilters || extraFilters > 0 ? "secondary" : "outline"} aria-expanded={moreFilters} onClick={() => setMoreFilters((open) => !open)}>
              {extraFilters > 0 ? t("moreFiltersCount", { count: extraFilters }) : t("moreFilters")}
            </Button>
            {search.trim() || typeFilter !== "all" || stepFilter !== "all" || statusFilter !== "all" || extraFilters > 0 ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => { setSearch(""); setTypeFilter("all"); setStepFilter("all"); setStatusFilter("all"); setAnswerFilter("all"); setRequiredFilter("all"); setConditionFilter("all"); setPage(1); }}>{t("clearFilters")}</Button>
            ) : null}
          </>
        }
        extra={moreFilters ? (
          <>
            <OptionSelect
              label={t("answerType")}
              value={answerFilter}
              onValueChange={(value) => { setAnswerFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allAnswerTypes") },
                ...QUESTION_TYPES.map((type) => ({ value: type, label: answerTypeLabel(type, t) })),
              ]}
            />
            <OptionSelect
              label={t("requiredStatus")}
              value={requiredFilter}
              onValueChange={(value) => { setRequiredFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allRequired") },
                { value: "required", label: t("requiredOnly") },
                { value: "optional", label: t("optionalOnly") },
              ]}
            />
            <OptionSelect
              label={t("conditionalStatus")}
              value={conditionFilter}
              onValueChange={(value) => { setConditionFilter(value); setPage(1); }}
              options={[
                { value: "all", label: t("allConditions") },
                { value: "conditional", label: t("conditionalOnly") },
                { value: "always", label: t("alwaysVisible") },
              ]}
            />
          </>
        ) : null}
      >
        <Table className="min-w-[860px]">
          <TableHeader>
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableHead className="w-[22%] min-w-[200px]">{t("question")}</TableHead>
              <TableHead className="min-w-[110px]">{concept}</TableHead>
              <TableHead className="min-w-[160px]">{t("stepPlacement")}</TableHead>
              <TableHead className="whitespace-nowrap">{t("answerType")}</TableHead>
              <TableHead className="whitespace-nowrap">{t("requiredField")}</TableHead>
              <TableHead className="min-w-[220px]">{t("conditions")}</TableHead>
              <TableHead className="sticky end-0 w-px whitespace-nowrap bg-muted">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((item) => {
              const places = placementsByQuestion.get(item.id) ?? [];
              const shared = places.length > 0 && places.every((place) => place.scope === "initial" || place.scope === "terminal");
              const stepIds = new Set(places.map((place) => place.stepId));
              const orderIndex = orderingReady ? rows.findIndex((row) => row.id === item.id) : -1;
              return (
                <TableRow key={item.id} className={rowClass}>
                  <TableCell className={`w-[22%] min-w-[200px] whitespace-normal ${cellClass}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="line-clamp-2 font-medium">{copy(item.label, locale) || item.id}</p>
                      {item.active === false ? (
                        <Badge variant="muted">{t("statusInactive")}</Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className={`whitespace-normal ${cellClass}`}>
                    {shared ? (
                      <Badge variant="secondary">{t("allTypesLabel")}</Badge>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {places.map((place) => (
                          <Badge key={`${place.scope}-${place.stepId}`} variant="outline">{typeName(place.scope)}</Badge>
                        ))}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className={`min-w-[160px] whitespace-normal ${cellClass}`}>
                    {stepIds.size > 1
                      ? places.map((place) => (
                          <p key={`${place.scope}-${place.stepId}`}>{typeName(place.scope)} · {stepTitle(place.stepId)}</p>
                        ))
                      : places.map((place) => stepTitle(place.stepId)).join(", ")}
                  </TableCell>
                  <TableCell className={`whitespace-nowrap ${cellClass}`}><Badge variant="outline">{answerTypeLabel(item.type, t)}</Badge></TableCell>
                  <TableCell className={`whitespace-nowrap ${cellClass}`}>
                    <Badge variant={item.required ? "info" : "muted"}>{item.required ? t("requiredField") : t("optionalField")}</Badge>
                  </TableCell>
                  <TableCell className={`min-w-[220px] max-w-xs whitespace-normal ${cellClass}`}>
                    <ConditionCell
                      places={places}
                      names={names}
                      values={optionValues}
                      stepTitle={stepTitle}
                      onOpen={() => onEdit(item, { tab: "conditions" })}
                      issue={conditionIssues.get(item.id)}
                    />
                  </TableCell>
                  <TableCell className={`sticky end-0 w-px whitespace-nowrap bg-card group-hover:bg-muted ${cellClass}`}>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const owner = questionOwner(definition, item.id);
                          if (owner && !owner.shared) onOpenService(owner.serviceId);
                          onEdit(item);
                        }}
                      >
                        {t("edit")}
                      </Button>
                      <MoveButtons
                        showUp={orderingReady && orderIndex > 0}
                        showDown={orderingReady && orderIndex >= 0 && orderIndex < rows.length - 1}
                        onUp={() => onChange(moveQuestion(definition, typeFilter, stepFilter, item.id, -1))}
                        onDown={() => onChange(moveQuestion(definition, typeFilter, stepFilter, item.id, 1))}
                      />
                      <QuestionRowMenu
                        definition={definition}
                        item={item}
                        locale={locale}
                        onDuplicate={onDuplicate}
                        onDeactivate={onDeactivate}
                        onReactivate={onReactivate}
                        onDelete={onDelete}
                      />
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </RecordTable>
    </div>
  );
}


function QuestionRowMenu({
  definition,
  item,
  locale,
  onDuplicate,
  onDeactivate,
  onReactivate,
  onDelete,
}: {
  definition: QuestionnaireV2;
  item: QuestionDefinition;
  locale: "en" | "ar";
  onDuplicate: (id: string) => void;
  onDeactivate: (id: string) => void;
  onReactivate: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useTranslations("staff");
  const [open, setOpen] = useState(false);

  const menuInfo = useMemo(() => {
    if (!open) return null;
    const impact = removalImpact(definition, item.id);
    const refs = referencingQuestions(definition, item.id);
    const bindingServices = impact.companyBindings
      .map((sid) => {
        const svc = definition.services.find((s) => s.id === sid);
        return svc ? copy(svc.label, locale) : sid;
      })
      .join(", ");
    return { impact, refs, bindingServices };
  }, [open, definition, item.id, locale]);

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("rowActions")}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onSelect={() => onDuplicate(item.id)}>{t("duplicateQuestion")}</DropdownMenuItem>
        {item.active === false ? (
          <DropdownMenuItem onSelect={() => onReactivate(item.id)}>
            {t("reactivateQuestion")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => onDeactivate(item.id)}>
            {t("deactivateQuestion")}
          </DropdownMenuItem>
        )}
        {menuInfo?.impact.blockedReason ? (
          <DropdownMenuLabel className="max-w-60 whitespace-normal font-normal">
            {menuInfo.impact.blockedReason === "company_binding"
              ? t("blockedQuestionCompanyBinding", { services: menuInfo.bindingServices || "—" })
              : t("protectedQuestion")}
          </DropdownMenuLabel>
        ) : null}
        {menuInfo && menuInfo.refs.length > 0 ? (
          <DropdownMenuLabel className="max-w-60 whitespace-normal font-normal">
            {t("deleteQuestionReferences")} {menuInfo.refs.map((question) => copy(question.label, locale)).join(", ")}
          </DropdownMenuLabel>
        ) : null}
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => onDelete(item.id)}
        >
          {t("removeFromDraft")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HistoryTable({
  versions,
  locale,
  onPreview,
  onRestore,
}: {
  versions: VersionRow[];
  locale: "en" | "ar";
  onPreview: (version: VersionRow) => void;
  onRestore: (versionId: string) => void;
}) {
  const t = useTranslations("staff");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const visible = pageSlice(versions, page, pageSize);
  const details = versions.find((version) => version.id === detailsId);
  const source = versions.find((version) => version.id === details?.restoredFromVersionId);

  return (
    <>
    <RecordTable page={page} pageSize={pageSize} total={versions.length} onPage={setPage} onPageSize={(size) => { setPageSize(size); setPage(1); }}>
      <Table className="min-w-[860px]">
        <TableHeader>
          <TableRow className="bg-muted/30 hover:bg-muted/30">
            <TableHead className="whitespace-nowrap">{t("versionNumber")}</TableHead>
            <TableHead className="whitespace-nowrap">{t("publishedAt")}</TableHead>
            <TableHead>{t("publishedBy")}</TableHead>
            <TableHead>{t("changeSummary")}</TableHead>
            <TableHead className="sticky end-0 w-px whitespace-nowrap bg-muted">{t("actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((version) => (
              <TableRow key={version.id} className={rowClass}>
                <TableCell className={`whitespace-nowrap tabular-nums ${cellClass}`}>
                  <div className="flex items-center gap-2">
                    <span className="font-medium tabular-nums">{version.versionNumber}</span>
                    {version.live ? <Badge variant="success">{t("liveBadge")}</Badge> : null}
                  </div>
                </TableCell>
                <TableCell className={`whitespace-nowrap tabular-nums ${cellClass}`}>
                  {new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" }).format(new Date(version.createdAt))}
                </TableCell>
                <TableCell className={cellClass}>{version.publisherName ?? t("unknownPublisher")}</TableCell>
                <TableCell className={`max-w-xs whitespace-normal ${cellClass}`}>
                  <p className="line-clamp-2">{version.changeSummary?.trim() ? version.changeSummary : t("noSummary")}</p>
                </TableCell>
                <TableCell className={`sticky end-0 w-px whitespace-nowrap bg-card group-hover:bg-muted ${cellClass}`}>
                  <div className="flex items-center justify-end gap-1">
                    <Button size="sm" variant="outline" onClick={() => onPreview(version)}>{t("previewVersion")}</Button>
                    <RowMenu>
                      <DropdownMenuItem onSelect={() => setDetailsId(detailsId === version.id ? null : version.id)}>{t("details")}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => onRestore(version.id)}>{t("restore")}</DropdownMenuItem>
                    </RowMenu>
                  </div>
                </TableCell>
              </TableRow>
          ))}
        </TableBody>
      </Table>
    </RecordTable>
    <Dialog open={details !== undefined} onOpenChange={(open) => { if (!open) setDetailsId(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("details")}</DialogTitle>
        </DialogHeader>
        {details ? (
          <dl className="grid gap-3 text-sm">
            <div><dt className="text-muted-foreground">{t("versionNumber")}</dt><dd className="tabular-nums">{details.versionNumber}{details.live ? ` · ${t("liveBadge")}` : ""}</dd></div>
            <div><dt className="text-muted-foreground">{t("publishedAt")}</dt><dd className="tabular-nums">{new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "long", timeZone: "Asia/Dubai" }).format(new Date(details.createdAt))}</dd></div>
            <div><dt className="text-muted-foreground">{t("publishedBy")}</dt><dd>{details.publisherName ?? t("unknownPublisher")}</dd></div>
            <div><dt className="text-muted-foreground">{t("changeSummary")}</dt><dd>{details.changeSummary?.trim() ? details.changeSummary : t("noSummary")}</dd></div>
            <div><dt className="text-muted-foreground">{t("restoredFrom")}</dt><dd className="tabular-nums">{details.restoredFromVersionId ? (source?.versionNumber ?? t("unknownPublisher")) : "—"}</dd></div>
          </dl>
        ) : null}
      </DialogContent>
    </Dialog>
    </>
  );
}
