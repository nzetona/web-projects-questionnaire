"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import {
  beginNewAttempt,
  DEFAULT_ATTEMPT_SCOPE,
  resolveAttempt,
  resumeExistingAttempt,
  type AttemptScope,
  type AttemptSession,
} from "./attempt-client";
import { FormChrome } from "./chrome";
import { QuestionnaireForm } from "./form";
import { syncPublicLocaleUrl } from "./locale-url";
import { PublicStatusFrame, QuestionnaireSkeleton } from "./shell";
import type { Locale } from "./types";
import "./public-fonts";
import "./public-styles.css";

function UnavailableContent() {
  const t = useTranslations("form");
  return (
    <div className="grid max-w-xl gap-3">
      <h1 className="text-2xl font-semibold text-[var(--pq-text)]">
        {t("serviceUnavailableTitle")}
      </h1>
      <p className="text-[var(--pq-secondary)]">{t("serviceUnavailableBody")}</p>
    </div>
  );
}

export function UnavailableServiceView({
  initialLocale = "en",
}: {
  initialLocale?: Locale;
} = {}) {
  const [locale, setLocale] = useState<Locale>(initialLocale);
  function handleLocaleChange(next: Locale) {
    setLocale(next);
    syncPublicLocaleUrl(next);
  }
  return (
    <FormChrome locale={locale}>
      <PublicStatusFrame locale={locale} onLocaleChange={handleLocaleChange}>
        <UnavailableContent />
      </PublicStatusFrame>
    </FormChrome>
  );
}

function LoadFailedContent({ onRetry }: { onRetry: () => void }) {
  const t = useTranslations("form");
  return (
    <div className="grid max-w-xl gap-4">
      <h1 className="text-2xl font-semibold text-[var(--pq-text)]">Effective</h1>
      <p className="text-[var(--pq-secondary)]">{t("loadFailed")}</p>
      <button
        type="button"
        className="inline-flex min-h-12 w-fit items-center justify-center rounded-[var(--pq-radius-field)] bg-[var(--pq-ink)] px-5 text-base font-medium text-white"
        onClick={onRetry}
      >
        {t("startNewAttempt")}
      </button>
    </div>
  );
}

export function InactiveServiceVisit({
  serviceId,
  initialLocale = "en",
}: {
  serviceId: string;
  initialLocale?: Locale;
}) {
  const scope = useMemo<AttemptScope>(
    () => ({ kind: "service", serviceId }),
    [serviceId],
  );
  const [state, setState] = useState<"checking" | "resumed" | "unavailable">("checking");
  const [session, setSession] = useState<AttemptSession | null>(null);

  useEffect(() => {
    let cancelled = false;
    resumeExistingAttempt(scope).then(
      (next) => {
        if (cancelled) return;
        if (next) {
          setSession(next);
          setState("resumed");
        } else {
          setState("unavailable");
        }
      },
      () => {
        if (!cancelled) setState("unavailable");
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope]);

  if (state === "checking") {
    return <QuestionnaireSkeleton locale={initialLocale} />;
  }

  if (state === "unavailable" || !session) {
    return <UnavailableServiceView initialLocale={initialLocale} />;
  }

  return (
    <QuestionnaireForm
      versionId={session.versionId}
      definition={session.definition}
      receipt={session.receipt}
      lockedServiceId={session.lockedServiceId ?? serviceId}
      initialLocale={initialLocale}
    />
  );
}

export function QuestionnaireVisit({
  lockedServiceId = null,
  serviceSlug,
  initialLocale = "en",
}: {
  lockedServiceId?: string | null;
  serviceSlug?: string;
  initialLocale?: Locale;
}) {
  const scope = useMemo<AttemptScope>(
    () =>
      lockedServiceId
        ? { kind: "service", serviceId: lockedServiceId, serviceSlug }
        : DEFAULT_ATTEMPT_SCOPE,
    [lockedServiceId, serviceSlug],
  );
  const [session, setSession] = useState<AttemptSession | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [failed, setFailed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [errorLocale, setErrorLocale] = useState<Locale>(initialLocale);

  function handleErrorLocaleChange(next: Locale) {
    setErrorLocale(next);
    syncPublicLocaleUrl(next);
  }

  useEffect(() => {
    let cancelled = false;
    resolveAttempt(scope).then(
      (next) => {
        if (!cancelled) setSession(next);
      },
      (error: unknown) => {
        if (cancelled) return;
        if (error instanceof Error && error.message === "service_unavailable") {
          setUnavailable(true);
        } else {
          setFailed(true);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [scope]);

  async function startNew() {
    setFailed(false);
    setUnavailable(false);
    setSession(null);
    try {
      const next = await beginNewAttempt(scope);
      setFormKey((value) => value + 1);
      setSession(next);
    } catch (error: unknown) {
      if (error instanceof Error && error.message === "service_unavailable") {
        setUnavailable(true);
      } else {
        setFailed(true);
      }
    }
  }

  if (unavailable) {
    return <UnavailableServiceView initialLocale={initialLocale} />;
  }

  if (failed) {
    return (
      <FormChrome locale={errorLocale}>
        <PublicStatusFrame locale={errorLocale} onLocaleChange={handleErrorLocaleChange}>
          <LoadFailedContent onRetry={() => void startNew()} />
        </PublicStatusFrame>
      </FormChrome>
    );
  }

  if (!session) {
    return <QuestionnaireSkeleton locale={initialLocale} />;
  }

  return (
    <QuestionnaireForm
      key={formKey}
      versionId={session.versionId}
      definition={session.definition}
      receipt={session.receipt}
      lockedServiceId={session.lockedServiceId ?? lockedServiceId}
      initialLocale={initialLocale}
      onStartNew={startNew}
    />
  );
}
