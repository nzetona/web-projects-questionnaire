"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { cn } from "cn";
import {
  DEFAULT_ATTEMPT_SCOPE,
  readAttemptSecret,
  readDraftState,
  writeDraftState,
  writeReceipt,
  type AttemptScope,
  type SavedReceipt,
} from "./attempt-client";
import { FormChrome } from "./chrome";
import { SubmissionConfirmation } from "./confirmation";
import { formatAnswer } from "./format";
import { localeFromPathname, syncPublicLocaleUrl } from "./locale-url";
import {
  answersForFlowChange,
  noticeVisible,
  questionnaireViewState,
  typeSelector,
} from "./evaluate";
import { validateAnswers } from "./validate";
import { QuestionField } from "./question-field";
import {
  PublicQuestionnaireShell,
  QuestionnaireFooter,
  QuestionnaireHeader,
  QuestionnaireIntro,
  QuestionnaireLayout,
  QuestionnaireProgress,
} from "./shell";
import { questionnaireProgressPercent } from "./progress";
import type { Answers, Definition, Locale, Question } from "./types";

function scrollToTop(anchor: HTMLElement | null) {
  let parent = anchor?.parentElement ?? null;
  while (parent) {
    const overflowY = window.getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") {
      parent.scrollTop = 0;
    }
    parent = parent.parentElement;
  }
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

function errorMessage(
  t: ReturnType<typeof useTranslations<"form">>,
  code: "required" | "format" | "length" | "choice",
): string {
  if (code === "required") return t("errorRequired");
  if (code === "format") return t("errorFormat");
  if (code === "length") return t("errorLength");
  return t("errorChoice");
}

function QuestionnaireScreen({
  locale,
  onLocaleChange,
  definition,
  versionId,
  lockedServiceId = null,
  scope,
  initialDraft,
  initialReceipt,
  preview = false,
  onStartNew,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  definition: Definition;
  versionId: string;
  lockedServiceId?: string | null;
  scope: AttemptScope;
  initialDraft: ReturnType<typeof readDraftState>;
  initialReceipt: SavedReceipt | null;
  preview?: boolean;
  onStartNew?: () => void | Promise<void>;
}) {
  const t = useTranslations("form");
  const [answers, setAnswers] = useState<Answers>(() => {
    const base = initialDraft?.answers ? { ...initialDraft.answers } : {};
    if (lockedServiceId) {
      const selector = typeSelector(definition);
      base[selector?.id ?? "service"] = lockedServiceId;
    }
    return base;
  });
  const [stepIndex, setStepIndex] = useState(() => initialDraft?.stepIndex ?? 0);
  const [reviewing, setReviewing] = useState(() => initialDraft?.reviewing ?? false);
  const [message, setMessage] = useState<
    "invalid" | "saveFailed" | "conflict" | null
  >(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [previewing, setPreviewing] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<SavedReceipt | null>(initialReceipt);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [startingNew, setStartingNew] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);

  const viewState = useMemo(
    () => questionnaireViewState(definition, answers, lockedServiceId),
    [definition, answers, lockedServiceId],
  );
  const { selector, effectiveAnswers, flow, steps, visibleApplicable } = viewState;
  const safeStepIndex = Math.min(stepIndex, Math.max(0, steps.length - 1));
  const step = steps[safeStepIndex];
  const visible = visibleApplicable.filter(
    (question) => question.stepId === step?.id,
  );
  const activeServiceValue = effectiveAnswers[viewState.selectorId];
  const selectedService =
    selector && typeof activeServiceValue === "string"
      ? selector.options?.find(
          (option) => option.value === activeServiceValue,
        )?.label[locale] ?? null
      : null;

  useEffect(() => {
    if (preview || receipt) return;
    writeDraftState(
      {
        versionId,
        answers: effectiveAnswers,
        stepIndex: safeStepIndex,
        reviewing,
        locale,
      },
      scope,
    );
  }, [preview, receipt, versionId, effectiveAnswers, safeStepIndex, reviewing, locale, scope]);

  const percent = questionnaireProgressPercent({
    submitted: Boolean(receipt),
    reviewing,
    stepIndex: safeStepIndex,
    stepCount: steps.length,
  });

  const progressSteps = steps.map((item, index) => ({
    id: item.id,
    title: item.title[locale],
    state:
      receipt || reviewing || index < safeStepIndex
        ? ("complete" as const)
        : index === safeStepIndex
          ? ("current" as const)
          : ("upcoming" as const),
  }));

  const prevViewRef = useRef({
    safeStepIndex,
    reviewing,
    hasReceipt: Boolean(receipt),
  });

  useEffect(() => {
    const prev = prevViewRef.current;
    const hasReceipt = Boolean(receipt);
    if (
      prev.safeStepIndex === safeStepIndex &&
      prev.reviewing === reviewing &&
      prev.hasReceipt === hasReceipt
    ) {
      return;
    }
    prevViewRef.current = { safeStepIndex, reviewing, hasReceipt };
    if (
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== headingRef.current
    ) {
      document.activeElement.blur();
    }
    const anchor = headingRef.current ?? statusRef.current;
    scrollToTop(anchor);
    headingRef.current?.focus({ preventScroll: true });
    const frame = window.requestAnimationFrame(() => {
      scrollToTop(headingRef.current ?? statusRef.current);
      headingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [safeStepIndex, reviewing, receipt]);

  function update(id: string, value: unknown) {
    if (lockedServiceId && id === viewState.selectorId) return;
    setMessage(null);
    setFieldErrors((current) => {
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
    setAnswers((current) => {
      if (selector && id === selector.id && typeof value === "string") {
        return answersForFlowChange(definition, current, value);
      }
      return { ...current, [id]: value };
    });
  }

  function focusFirstError(ids: string[]) {
    const first = ids[0];
    if (!first) return;
    window.requestAnimationFrame(() => {
      const target =
        document.getElementById(first) ??
        document.querySelector<HTMLElement>(`[id^="${first}-"]`);
      target?.focus();
      target?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
  }

  function validateCurrentStep(): boolean {
    const errors = validateAnswers(definition, effectiveAnswers).filter((error) =>
      visible.some((question) => question.id === error.id),
    );
    if (errors.length === 0) {
      setFieldErrors({});
      return true;
    }
    const next: Record<string, string> = {};
    for (const error of errors) next[error.id] = errorMessage(t, error.code);
    setFieldErrors(next);
    setMessage("invalid");
    focusFirstError(errors.map((error) => error.id));
    return false;
  }

  async function submit() {
    const errors = validateAnswers(definition, effectiveAnswers);
    if (errors.length > 0) {
      const next: Record<string, string> = {};
      for (const error of errors) next[error.id] = errorMessage(t, error.code);
      setFieldErrors(next);
      setMessage("invalid");
      focusFirstError(errors.map((error) => error.id));
      return;
    }
    const secret = readAttemptSecret(scope);
    if (!secret) {
      setMessage("saveFailed");
      return;
    }
    setSubmitting(true);
    setMessage(null);
    try {
      const response = await fetch("/api/attempts/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Questionnaire-Attempt": secret,
        },
        body: JSON.stringify({ locale, answers: effectiveAnswers }),
      });
      if (response.status === 422) {
        setMessage("invalid");
        return;
      }
      if (response.status === 409) {
        setMessage("conflict");
        return;
      }
      if (!response.ok) {
        setMessage("saveFailed");
        return;
      }
      const body: unknown = await response.json();
      if (
        !body ||
        typeof body !== "object" ||
        typeof (body as { publicReference?: unknown }).publicReference !==
          "string" ||
        typeof (body as { grant?: unknown }).grant !== "string"
      ) {
        setMessage("saveFailed");
        return;
      }
      const saved = body as SavedReceipt;
      writeReceipt(saved.publicReference, saved.grant, scope);
      setReceipt(saved);
      setFieldErrors({});
    } catch {
      setMessage("saveFailed");
    } finally {
      setSubmitting(false);
    }
  }

  async function downloadSaved() {
    if (!receipt) return;
    setDownloadFailed(false);
    try {
      const response = await fetch("/api/brief-pdf", {
        method: "POST",
        headers: { "Questionnaire-Grant": receipt.grant },
      });
      if (!response.ok) {
        setDownloadFailed(true);
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `questionnaire-${receipt.publicReference}.pdf`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setDownloadFailed(true);
    }
  }

  async function previewPdf() {
    setPreviewing(true);
    setPreviewFailed(false);
    try {
      const secret = readAttemptSecret(scope);
      if (!secret) {
        setPreviewFailed(true);
        return;
      }
      const response = await fetch("/api/questionnaire-pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Questionnaire-Attempt": secret,
        },
        body: JSON.stringify({ locale, answers: effectiveAnswers, versionId }),
      });
      if (!response.ok) {
        setPreviewFailed(true);
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "questionnaire-preview.pdf";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setPreviewFailed(true);
    } finally {
      setPreviewing(false);
    }
  }

  function goNext() {
    if (!validateCurrentStep()) return;
    if (flow !== null && safeStepIndex >= steps.length - 1) {
      setReviewing(true);
      setMessage(null);
      return;
    }
    setStepIndex((index) => Math.min(index + 1, steps.length - 1));
    setMessage(null);
  }

  function goBack() {
    setFieldErrors({});
    setMessage(null);
    if (reviewing) {
      setReviewing(false);
      return;
    }
    setStepIndex((index) => Math.max(0, index - 1));
  }

  const reviewQuestions = visibleApplicable;
  const statusMessage =
    message != null
      ? t(message)
      : previewFailed
        ? t("previewFailed")
        : downloadFailed
          ? t("downloadFailed")
          : null;

  const rail = receipt ? (
    <div className="grid gap-8">
      <QuestionnaireIntro selectedService={selectedService} />
      <QuestionnaireProgress
        current={1}
        total={1}
        title={t("savedTitle")}
        percent={100}
        showStepCount={false}
      />
    </div>
  ) : reviewing ? (
    <div className="grid gap-8">
      <QuestionnaireIntro selectedService={selectedService} />
      <QuestionnaireProgress
        current={steps.length}
        total={steps.length}
        title={t("review")}
        percent={percent}
        steps={progressSteps}
      />
    </div>
  ) : (
    <div className="grid gap-8">
      <QuestionnaireIntro selectedService={selectedService} />
      <QuestionnaireProgress
        current={Math.min(safeStepIndex + 1, steps.length || 1)}
        total={Math.max(steps.length, 1)}
        title={step?.title[locale] ?? ""}
        percent={percent}
        steps={progressSteps}
      />
    </div>
  );

  return (
    <PublicQuestionnaireShell locale={locale}>
      <QuestionnaireHeader locale={locale} onLocaleChange={onLocaleChange} />
      <QuestionnaireLayout rail={rail}>
        <div ref={statusRef} className="sr-only" aria-live="polite">
          {statusMessage}
        </div>

        {preview ? (
          <p className="mb-6 text-sm text-[var(--pq-secondary)]">
            {t("previewOnly", {
              label:
                definition.steps.find((item) => item.flow === "first")?.title[
                  locale
                ] ?? "",
            })}
          </p>
        ) : null}

        {receipt ? (
          <SubmissionConfirmation
            receipt={receipt}
            downloadFailed={downloadFailed}
            startingNew={startingNew}
            onDownload={downloadSaved}
            onStartNew={
              onStartNew
                ? async () => {
                    setStartingNew(true);
                    try {
                      await onStartNew();
                    } finally {
                      setStartingNew(false);
                    }
                  }
                : undefined
            }
          />
        ) : reviewing ? (
          <section className="grid gap-8">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-[25px] font-semibold text-[var(--pq-text)] outline-none sm:text-[32px]"
            >
              {t("review")}
            </h2>
            <div className="grid gap-5">
              {reviewQuestions.map((question) => {
                const shown = formatAnswer(
                  question,
                  answers[question.id],
                  locale,
                  t("unanswered"),
                );
                return (
                  <div
                    key={question.id}
                    className="grid gap-1 border-b border-[var(--pq-divider)] pb-4"
                  >
                    <p className="font-semibold text-[var(--pq-text)]">
                      {question.label[locale]}
                    </p>
                    <p className="text-[var(--pq-secondary)] text-start">
                      {shown ? (
                        question.type === "phone" || question.type === "email" || question.type === "url" ? (
                          <span dir="ltr" className="inline-block [overflow-wrap:anywhere]">
                            {shown}
                          </span>
                        ) : (
                          shown
                        )
                      ) : (
                        t("unanswered")
                      )}
                    </p>
                  </div>
                );
              })}
            </div>
            {message ? (
              <p className="text-sm text-[var(--pq-error)]" role="alert">
                {t(message)}
              </p>
            ) : null}
            {previewFailed ? (
              <p className="text-sm text-[var(--pq-error)]" role="alert">
                {t("previewFailed")}
              </p>
            ) : null}
            <QuestionnaireNavigation
              showBack
              onBack={goBack}
              primaryLabel={submitting ? t("submitting") : t("submit")}
              onPrimary={() => void submit()}
              primaryDisabled={submitting}
              hidePrimary={preview}
              secondaryLabel={preview ? undefined : t("preview")}
              onSecondary={preview ? undefined : () => void previewPdf()}
              secondaryDisabled={previewing}
            />
          </section>
        ) : (
          <section className="grid gap-8">
            <h2
              ref={headingRef}
              tabIndex={-1}
              className="text-[25px] font-semibold text-[var(--pq-text)] outline-none sm:text-[32px]"
            >
              {step?.title[locale]}
            </h2>
            <div className="grid gap-8">
              {visible.map((question) => (
                <QuestionBlock
                  key={question.id}
                  question={question}
                  locale={locale}
                  answers={effectiveAnswers}
                  error={fieldErrors[question.id]}
                  onChange={(value) => update(question.id, value)}
                />
              ))}
            </div>
            {message ? (
              <p className="text-sm text-[var(--pq-error)]" role="alert">
                {t(message)}
              </p>
            ) : null}
            <QuestionnaireNavigation
              showBack={safeStepIndex > 0}
              onBack={goBack}
              primaryLabel={
                flow !== null && safeStepIndex >= steps.length - 1
                  ? t("review")
                  : t("continue")
              }
              onPrimary={goNext}
            />
          </section>
        )}
      </QuestionnaireLayout>
      <QuestionnaireFooter />
    </PublicQuestionnaireShell>
  );
}

function QuestionBlock({
  question,
  locale,
  answers,
  error,
  onChange,
}: {
  question: Question;
  locale: Locale;
  answers: Answers;
  error?: string;
  onChange: (value: unknown) => void;
}) {
  const showNotice = noticeVisible(question, answers) && question.notice;
  return (
    <div className="grid gap-3">
      <QuestionField
        question={question}
        locale={locale}
        answers={answers}
        error={error}
        onChange={onChange}
      />
      {showNotice ? (
        <p className="pq-reveal rounded-[var(--pq-radius-field)] bg-[var(--pq-selected)] px-3.5 py-3 text-sm text-[var(--pq-secondary)]">
          {question.notice!.text[locale]}
        </p>
      ) : null}
    </div>
  );
}

function QuestionnaireNavigation({
  showBack,
  onBack,
  primaryLabel,
  onPrimary,
  primaryDisabled,
  secondaryLabel,
  onSecondary,
  secondaryDisabled,
  hidePrimary,
}: {
  showBack: boolean;
  onBack: () => void;
  primaryLabel: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  secondaryLabel?: string;
  onSecondary?: () => void;
  secondaryDisabled?: boolean;
  hidePrimary?: boolean;
}) {
  const t = useTranslations("form");
  return (
    <div
      className={cn(
        "sticky bottom-0 z-10 -mx-5 mt-2 flex flex-wrap items-center gap-3 border-t border-[var(--pq-divider)] bg-[var(--pq-canvas)] px-5 py-4 sm:-mx-8 sm:px-8 lg:static lg:mx-0 lg:border-0 lg:bg-transparent lg:px-0 lg:py-0",
        "pb-[max(1rem,env(safe-area-inset-bottom))]",
      )}
    >
      {showBack ? (
        <button
          type="button"
          className="inline-flex min-h-12 items-center justify-center rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-5 text-base font-medium text-[var(--pq-text)] hover:border-[var(--pq-ink)]"
          onClick={onBack}
        >
          {t("back")}
        </button>
      ) : null}
      <div className="ms-auto flex flex-wrap gap-3">
        {secondaryLabel && onSecondary ? (
          <button
            type="button"
            className="inline-flex min-h-12 items-center justify-center rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-5 text-base font-medium disabled:opacity-50"
            disabled={secondaryDisabled}
            onClick={onSecondary}
          >
            {secondaryLabel}
          </button>
        ) : null}
        {hidePrimary ? null : (
          <button
            type="button"
            className="inline-flex min-h-12 items-center justify-center rounded-[var(--pq-radius-field)] bg-[var(--pq-ink)] px-5 text-base font-medium text-white hover:bg-black disabled:opacity-50"
            disabled={primaryDisabled}
            onClick={onPrimary}
          >
            {primaryLabel}
          </button>
        )}
      </div>
    </div>
  );
}

export function QuestionnaireForm({
  versionId,
  definition,
  receipt,
  lockedServiceId = null,
  initialLocale,
  preview = false,
  onStartNew,
}: {
  versionId: string;
  definition: Definition;
  receipt: SavedReceipt | null;
  lockedServiceId?: string | null;
  initialLocale?: Locale;
  preview?: boolean;
  onStartNew?: () => void | Promise<void>;
}) {
  const scope = useMemo<AttemptScope>(
    () => (lockedServiceId ? { kind: "service", serviceId: lockedServiceId } : DEFAULT_ATTEMPT_SCOPE),
    [lockedServiceId],
  );
  const initialDraft = useMemo(
    () => (preview ? null : readDraftState(versionId, scope)),
    [preview, versionId, scope],
  );
  const [locale, setLocale] = useState<Locale>(() => {
    if (preview) return initialLocale ?? "en";
    if (typeof window !== "undefined") {
      const fromUrl = localeFromPathname(window.location.pathname);
      if (fromUrl) return fromUrl;
    }
    return initialLocale ?? initialDraft?.locale ?? "en";
  });

  function handleLocaleChange(next: Locale) {
    setLocale(next);
    if (!preview) syncPublicLocaleUrl(next);
  }

  return (
    <FormChrome locale={locale}>
      <QuestionnaireScreen
        locale={locale}
        onLocaleChange={handleLocaleChange}
        definition={definition}
        versionId={versionId}
        lockedServiceId={lockedServiceId}
        scope={scope}
        initialDraft={initialDraft}
        initialReceipt={receipt}
        preview={preview}
        onStartNew={onStartNew}
      />
    </FormChrome>
  );
}
