"use client";

import Image from "next/image";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "cn";
import { Loader } from "@/components/ui/loader";
import type { Locale } from "./types";
import "./public-fonts";
import "./public-styles.css";

function CurrentYear() {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.textContent = String(new Date().getFullYear());
    }
  }, []);

  return <span ref={ref}>2026</span>;
}

export const AGENCY_SITE = "https://effective.ae/";
export const AGENCY_CONTACT = "https://effective.ae/contact/";
export const AGENCY_SLOGAN = "CRAFTING SUCCESSFUL BRAND STORIES";

export { questionnaireProgressPercent } from "./progress";

export function PublicQuestionnaireShell({
  locale,
  children,
  className,
}: {
  locale: Locale;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("public-questionnaire flex min-h-dvh flex-col", className)}
      lang={locale}
      dir={locale === "ar" ? "rtl" : "ltr"}
    >
      {children}
    </div>
  );
}

export function QuestionnaireHeader({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const t = useTranslations("form");

  return (
    <header className="border-b border-white/10 bg-[var(--pq-ink)]">
      <div className="mx-auto flex h-16 w-full max-w-[1240px] items-center justify-between gap-4 px-5 sm:h-[88px] sm:px-10">
        <a
          href={AGENCY_SITE}
          target="_blank"
          rel="noopener noreferrer"
          className="pq-on-dark inline-flex shrink-0 rounded-[var(--pq-radius-field)] focus-visible:outline-offset-4"
          aria-label="Effective"
        >
          <Image
            src="/brand/effective-logo-light.png"
            alt="Effective"
            width={160}
            height={48}
            className="h-8 w-auto sm:h-10"
            priority
          />
        </a>
        <div
          role="group"
          aria-label={t("language")}
          className="inline-flex rounded-[var(--pq-radius-field)] border border-white/25 p-0.5"
        >
          {(["en", "ar"] as const).map((item) => {
            const active = locale === item;
            return (
              <button
                key={item}
                type="button"
                className={cn(
                  "pq-on-dark min-h-11 min-w-11 rounded-[6px] px-3 text-sm font-medium transition-colors",
                  active
                    ? "bg-white text-[var(--pq-ink)]"
                    : "text-[var(--pq-dark-secondary)] hover:text-white",
                )}
                aria-pressed={active}
                onClick={() => onLocaleChange(item)}
              >
                {item === "en" ? t("languageEnglish") : t("languageArabic")}
              </button>
            );
          })}
        </div>
      </div>
    </header>
  );
}

export function QuestionnaireFooter() {
  const t = useTranslations("form");

  return (
    <footer className="mt-auto border-t border-white/10 bg-[var(--pq-ink)]">
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-2 px-5 py-6 text-sm text-[var(--pq-dark-secondary)] sm:flex-row sm:items-center sm:justify-between sm:px-10">
        <p>
          <span className="text-white">Effective</span>
          <span aria-hidden="true"> · </span>
          <CurrentYear />
          <span aria-hidden="true"> · </span>
          <span className="tracking-[0.04em] uppercase">{AGENCY_SLOGAN}</span>
        </p>
        <a
          href={AGENCY_CONTACT}
          target="_blank"
          rel="noopener noreferrer"
          className="pq-on-dark w-fit underline-offset-4 hover:text-white hover:underline"
        >
          {t("contactEffective")}
        </a>
      </div>
    </footer>
  );
}

export function QuestionnaireProgress({
  current,
  total,
  title,
  percent,
  steps,
  showStepCount = true,
}: {
  current: number;
  total: number;
  title: string;
  percent: number;
  steps?: { id: string; title: string; state: "complete" | "current" | "upcoming" }[];
  showStepCount?: boolean;
}) {
  const t = useTranslations("form");

  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <p className="text-xs font-semibold tracking-[0.14em] text-[var(--pq-dark-secondary)] uppercase">
          {t("projectBrief")}
        </p>
        {showStepCount ? (
          <p className="text-sm text-[var(--pq-dark-secondary)]" aria-live="polite">
            {t("stepOf", { current, total })}
          </p>
        ) : null}
        <p className="text-base font-semibold text-white">{title}</p>
      </div>
      <div
        className="h-1 overflow-hidden rounded-full bg-white/15"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label={t("progressLabel", { percent })}
      >
        <div
          className="h-full rounded-full bg-white transition-[width] duration-300 ease-out"
          style={{ width: `${Math.min(100, Math.max(0, percent))}%` }}
        />
      </div>
      {steps && steps.length > 0 ? (
        <ol className="hidden gap-2 lg:grid">
          {steps.map((step, index) => (
            <li
              key={step.id}
              className={cn(
                "flex items-start gap-3 text-sm",
                step.state === "current" && "text-white",
                step.state === "complete" && "text-[var(--pq-dark-secondary)]",
                step.state === "upcoming" && "text-white/40",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold",
                  step.state === "current" && "border-white bg-white text-[var(--pq-ink)]",
                  step.state === "complete" && "border-white/40 text-[var(--pq-dark-secondary)]",
                  step.state === "upcoming" && "border-white/20",
                )}
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <span className={cn(step.state === "current" && "font-medium")}>{step.title}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function QuestionnaireIntro({
  selectedService,
}: {
  selectedService?: string | null;
}) {
  const t = useTranslations("form");

  return (
    <div className="grid gap-3">
      <p className="text-xs font-semibold tracking-[0.14em] text-[var(--pq-dark-secondary)] uppercase">
        {t("projectBrief")}
      </p>
      <h1 className="text-[30px] leading-tight font-semibold text-white sm:text-[44px]">
        {t("introTitle")}
      </h1>
      <p className="max-w-prose text-[15px] text-[var(--pq-dark-secondary)] sm:text-base">
        {t("introBody")}
      </p>
      {selectedService ? (
        <p className="w-fit rounded-[var(--pq-radius-field)] border border-white/15 bg-white/10 px-3 py-1.5 text-sm font-medium text-white">
          <span className="font-normal text-[var(--pq-dark-secondary)]">{t("selectedService")}: </span>
          <span>{selectedService}</span>
        </p>
      ) : null}
    </div>
  );
}

export function QuestionnaireLayout({
  rail,
  children,
}: {
  rail: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[1240px] flex-1 flex-col gap-6 px-5 py-6 sm:px-10 sm:py-12 lg:grid lg:grid-cols-[minmax(240px,300px)_minmax(0,1fr)] lg:gap-12 lg:py-12">
      <aside className="lg:sticky lg:top-8 lg:self-start">{rail}</aside>
      <div className="min-w-0">
        <div className="rounded-[var(--pq-radius-surface)] bg-[var(--pq-canvas)] p-5 shadow-[var(--pq-shadow)] sm:p-8 lg:p-10">
          <div className="mx-auto w-full max-w-[760px]">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function PublicStatusFrame({
  locale = "en",
  onLocaleChange,
  children,
}: {
  locale?: Locale;
  onLocaleChange?: (locale: Locale) => void;
  children: ReactNode;
}) {
  return (
    <PublicQuestionnaireShell locale={locale}>
      {onLocaleChange ? (
        <QuestionnaireHeader locale={locale} onLocaleChange={onLocaleChange} />
      ) : (
        <header className="border-b border-white/10 bg-[var(--pq-ink)]">
          <div className="mx-auto flex h-16 w-full max-w-[1240px] items-center px-5 sm:h-[88px] sm:px-10">
            <Image
              src="/brand/effective-logo-light.png"
              alt="Effective"
              width={160}
              height={48}
              className="h-8 w-auto sm:h-10"
              priority
            />
          </div>
        </header>
      )}
      <div className="mx-auto flex w-full max-w-[1240px] flex-1 px-5 py-10 sm:px-10">
        <div className="w-full rounded-[var(--pq-radius-surface)] bg-[var(--pq-canvas)] p-6 sm:p-10">
          {children}
        </div>
      </div>
      {onLocaleChange ? (
        <QuestionnaireFooter />
      ) : (
        <footer className="mt-auto border-t border-white/10 bg-[var(--pq-ink)]">
          <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-2 px-5 py-6 text-sm text-[var(--pq-dark-secondary)] sm:flex-row sm:items-center sm:justify-between sm:px-10">
            <p>
              <span className="text-white">Effective</span>
              <span aria-hidden="true"> · </span>
              <CurrentYear />
              <span aria-hidden="true"> · </span>
              <span className="tracking-[0.04em] uppercase">{AGENCY_SLOGAN}</span>
            </p>
          </div>
        </footer>
      )}
    </PublicQuestionnaireShell>
  );
}

export function QuestionnaireSkeleton({
  locale = "en",
}: {
  locale?: Locale;
} = {}) {
  return (
    <PublicQuestionnaireShell locale={locale}>
      <header className="border-b border-white/10 bg-[var(--pq-ink)]">
        <div className="mx-auto flex h-16 w-full max-w-[1240px] items-center px-5 sm:h-[88px] sm:px-10">
          <Image
            src="/brand/effective-logo-light.png"
            alt="Effective"
            width={160}
            height={48}
            className="h-8 w-auto sm:h-10"
            priority
          />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[1240px] flex-1 items-center justify-center px-5 py-10 sm:px-10">
        <Loader
          size="lg"
          className="text-white [--loader-color:#ffffff] [--loader-track:rgb(255_255_255/20%)]"
          aria-label="Loading the questionnaire"
        />
      </main>
      <footer className="mt-auto border-t border-white/10 bg-[var(--pq-ink)]">
        <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-2 px-5 py-6 text-sm text-[var(--pq-dark-secondary)] sm:flex-row sm:items-center sm:justify-between sm:px-10">
          <p>
            <span className="text-white">Effective</span>
            <span aria-hidden="true"> · </span>
            <CurrentYear />
            <span aria-hidden="true"> · </span>
            <span className="tracking-[0.04em] uppercase">{AGENCY_SLOGAN}</span>
          </p>
        </div>
      </footer>
    </PublicQuestionnaireShell>
  );
}
