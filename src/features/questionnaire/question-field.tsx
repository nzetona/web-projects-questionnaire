"use client";

import { Building2, Check, ShoppingBag, CircleDot } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "cn";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { CountryMultiPicker } from "./country-picker";
import { toggleMulti } from "./index";
import { PhoneInput } from "./phone-input";
import { LIMITS, type Answers, type Locale, type Option, type Question } from "./types";

function textValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function multiValue(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function slots(value: unknown): [string, string, string] {
  const source = Array.isArray(value) ? value : [];
  return [0, 1, 2].map((index) => (typeof source[index] === "string" ? source[index] : "")) as [
    string,
    string,
    string,
  ];
}

function normalizeCopy(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

function usefulDescription(option: Option, locale: Locale): string | null {
  const description = option.description?.[locale]?.trim();
  if (!description) return null;
  if (normalizeCopy(description) === normalizeCopy(option.label[locale])) return null;
  return description;
}

function serviceIcon(value: string): ReactNode {
  const className = "size-5 shrink-0 text-[var(--pq-text)]";
  if (value === "business") return <Building2 className={className} aria-hidden="true" />;
  if (value === "ecommerce") return <ShoppingBag className={className} aria-hidden="true" />;
  return <CircleDot className={className} aria-hidden="true" />;
}

function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} className="text-sm text-[var(--pq-error)]" role="alert">
      {message}
    </p>
  );
}

function RequiredMark({ required }: { required: boolean }) {
  const t = useTranslations("form");
  if (required) {
    return (
      <span className="text-[var(--pq-error)]" aria-hidden="true">
        {" "}
        *
      </span>
    );
  }
  return <span className="ms-2 text-sm font-normal text-[var(--pq-secondary)]">({t("optional")})</span>;
}

const fieldClass =
  "min-h-[52px] w-full rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-3.5 text-base text-[var(--pq-text)] outline-none transition-colors placeholder:text-[var(--pq-secondary)] focus-visible:border-[var(--pq-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pq-ink)] aria-[invalid=true]:border-[var(--pq-error)]";

const choiceRowClass =
  "flex min-h-11 cursor-pointer items-start gap-3 rounded-[var(--pq-radius-card)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-3.5 py-3 transition-colors hover:border-[var(--pq-ink)] has-[:checked]:border-[var(--pq-ink)] has-[:checked]:border-2 has-[:checked]:bg-[var(--pq-selected)] has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[var(--pq-ink)]";

export function QuestionField({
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
  const t = useTranslations("form");
  const label = question.label[locale];
  const value = answers[question.id];
  const errorId = error ? `${question.id}-error` : undefined;
  const helpId = question.help ? `${question.id}-help` : undefined;
  const describedBy = [helpId, errorId].filter(Boolean).join(" ") || undefined;

  if (question.type === "multi_choice") {
    const selected = multiValue(value);
    const showChooseAll = !question.maxNormal || question.maxNormal > 1;
    const shortOptions =
      (question.options?.every((option) => option.label[locale].length <= 40) ?? false) &&
      (question.options?.length ?? 0) > 2;

    return (
      <fieldset className="grid gap-3" aria-describedby={describedBy} aria-invalid={Boolean(error)}>
        <legend className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </legend>
        {showChooseAll ? (
          <p className="text-sm text-[var(--pq-secondary)]">{t("chooseAll")}</p>
        ) : null}
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <div className={cn("grid gap-2", shortOptions && "sm:grid-cols-2")}>
          {question.options?.map((option) => {
            const id = `${question.id}-${option.value}`;
            const checked = selected.includes(option.value);
            return (
              <label key={option.value} htmlFor={id} className={choiceRowClass}>
                <input
                  id={id}
                  type="checkbox"
                  className="mt-0.5 size-5 shrink-0 accent-[var(--pq-ink)]"
                  checked={checked}
                  onChange={() => onChange(toggleMulti(question, selected, option.value))}
                />
                <span className="min-w-0 text-base leading-snug">{option.label[locale]}</span>
              </label>
            );
          })}
        </div>
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </fieldset>
    );
  }

  if (question.type === "single_choice_cards") {
    return (
      <fieldset className="grid gap-3" aria-describedby={describedBy} aria-invalid={Boolean(error)}>
        <legend className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </legend>
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <RadioGroup
          value={typeof value === "string" ? value : ""}
          onValueChange={onChange}
          className="grid gap-3 sm:grid-cols-2"
        >
          {question.options?.map((option) => {
            const id = `${question.id}-${option.value}`;
            const selected = value === option.value;
            const description = usefulDescription(option, locale);
            return (
              <label
                key={option.value}
                htmlFor={id}
                className={cn(
                  "relative flex min-h-[7.5rem] cursor-pointer flex-col gap-3 rounded-[var(--pq-radius-card)] border-2 border-[var(--pq-control-border)] bg-[var(--pq-surface)] p-4 transition-colors",
                  "hover:border-[var(--pq-ink)]",
                  selected && "border-[var(--pq-ink)] bg-[var(--pq-selected)]",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  {serviceIcon(option.value)}
                  <span
                    className={cn(
                      "flex size-5 shrink-0 items-center justify-center rounded-full border border-[var(--pq-control-border)]",
                      selected && "border-[var(--pq-ink)] bg-[var(--pq-ink)] text-white",
                    )}
                    aria-hidden="true"
                  >
                    {selected ? <Check className="size-3" /> : null}
                  </span>
                </div>
                <div className="grid gap-1">
                  <span className="text-base font-semibold leading-snug">{option.label[locale]}</span>
                  {description ? (
                    <span className="text-sm text-[var(--pq-secondary)]">{description}</span>
                  ) : null}
                </div>
                <RadioGroupItem id={id} value={option.value} className="sr-only" />
              </label>
            );
          })}
        </RadioGroup>
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </fieldset>
    );
  }

  if (question.type === "single_choice") {
    return (
      <fieldset className="grid gap-3" aria-describedby={describedBy} aria-invalid={Boolean(error)}>
        <legend className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </legend>
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <RadioGroup
          value={typeof value === "string" ? value : ""}
          onValueChange={onChange}
          className="grid gap-2"
        >
          {question.options?.map((option) => {
            const id = `${question.id}-${option.value}`;
            return (
              <label key={option.value} htmlFor={id} className={choiceRowClass}>
                <RadioGroupItem id={id} value={option.value} className="mt-0.5" />
                <span className="min-w-0 text-base leading-snug">
                  {option.label[locale]}
                  {usefulDescription(option, locale) ? (
                    <span className="mt-1 block text-sm font-normal text-[var(--pq-secondary)]">
                      {usefulDescription(option, locale)}
                    </span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </RadioGroup>
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </fieldset>
    );
  }

  if (question.type === "country_multi") {
    const selected = multiValue(value);
    return (
      <div className="grid gap-3">
        <label htmlFor={question.id} className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </label>
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <CountryMultiPicker
          id={question.id}
          locale={locale}
          value={selected}
          onChange={onChange}
          invalid={Boolean(error)}
          describedBy={describedBy}
          placeholder={t("selectCountries")}
          searchPlaceholder={t("searchCountries")}
          emptyLabel={t("noCountriesFound")}
          removeLabel={(countryName) => t("removeCountry", { country: countryName })}
        />
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </div>
    );
  }

  if (question.type === "phone") {
    return (
      <div className="grid gap-3">
        <label htmlFor={question.id} className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </label>
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <PhoneInput
          id={question.id}
          locale={locale}
          value={textValue(value)}
          onChange={onChange}
          invalid={Boolean(error)}
          describedBy={describedBy}
        />
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </div>
    );
  }

  if (question.type === "url_list") {
    const values = slots(value);
    return (
      <fieldset className="grid gap-3" aria-describedby={describedBy} aria-invalid={Boolean(error)}>
        <legend className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
          {label}
          <RequiredMark required={question.required} />
        </legend>
        {question.help ? (
          <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
            {question.help[locale]}
          </p>
        ) : null}
        <div className="grid gap-3">
          {values.map((slot, index) => {
            const id = `${question.id}-${index}`;
            return (
              <div key={id} className="grid gap-1.5">
                <label htmlFor={id} className="text-sm font-medium text-[var(--pq-text)]">
                  {t("referenceLink", { n: index + 1 })}
                </label>
                <input
                  id={id}
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  dir="ltr"
                  className={fieldClass}
                  value={slot}
                  aria-invalid={Boolean(error)}
                  onChange={(event) => {
                    const next = [...values] as [string, string, string];
                    next[index] = event.target.value;
                    onChange(next);
                  }}
                />
              </div>
            );
          })}
        </div>
        {error ? <FieldError id={errorId!} message={error} /> : null}
      </fieldset>
    );
  }

  const long = question.type === "long_text";
  const currentText = textValue(value);
  const limit =
    question.type === "short_text"
      ? LIMITS.shortText
      : question.type === "long_text"
        ? LIMITS.longText
        : question.type === "email"
          ? LIMITS.email
          : question.type === "url"
            ? LIMITS.url
            : null;

  const inputType =
    question.type === "email" ? "email" : question.type === "url" ? "url" : "text";
  const inputMode =
    question.type === "email"
      ? "email"
      : question.type === "url"
        ? "url"
        : undefined;
  const autoComplete =
    question.type === "email" ? "email" : question.type === "url" ? "url" : undefined;
  const ltr = question.type === "email" || question.type === "url";

  return (
    <div className="grid gap-3">
      <label htmlFor={question.id} className="text-lg font-semibold text-[var(--pq-text)] sm:text-[19px]">
        {label}
        <RequiredMark required={question.required} />
      </label>
      {question.help ? (
        <p id={helpId} className="text-sm text-[var(--pq-secondary)]">
          {question.help[locale]}
        </p>
      ) : null}
      {long ? (
        <textarea
          id={question.id}
          className={cn(fieldClass, "min-h-[140px] resize-y py-3")}
          value={currentText}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          id={question.id}
          type={inputType}
          inputMode={inputMode}
          autoComplete={autoComplete}
          dir={ltr ? "ltr" : undefined}
          className={fieldClass}
          value={currentText}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {limit && (question.type === "long_text" || question.type === "short_text") ? (
        <p className="text-sm text-[var(--pq-secondary)]" aria-live="polite">
          {currentText.length}/{limit}
        </p>
      ) : null}
      {error ? <FieldError id={errorId!} message={error} /> : null}
    </div>
  );
}
