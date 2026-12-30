"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "cn";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  composeE164Phone,
  COUNTRY_BY_CODE,
  DEFAULT_PHONE_COUNTRY_CODE,
  filterCountries,
  parseE164Phone,
} from "./countries";
import type { Locale } from "./types";

export function PhoneInput({
  id,
  locale,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  id: string;
  locale: Locale;
  value: string;
  onChange: (next: string) => void;
  invalid?: boolean;
  describedBy?: string;
}) {
  const t = useTranslations("form");
  const parsed = useMemo(() => parseE164Phone(value, DEFAULT_PHONE_COUNTRY_CODE), [value]);
  const [selectedCode, setSelectedCode] = useState<string>(parsed.country.code);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const activeCountry = useMemo(() => {
    const chosen = COUNTRY_BY_CODE.get(selectedCode);
    if (value.trim().startsWith("+")) {
      if (chosen && chosen.dialCode === parsed.country.dialCode) {
        return chosen;
      }
      return parsed.country;
    }
    return chosen ?? COUNTRY_BY_CODE.get(DEFAULT_PHONE_COUNTRY_CODE) ?? parsed.country;
  }, [selectedCode, value, parsed.country]);

  const nationalDisplay = value.trim().startsWith("+")
    ? parsed.national
    : value.replace(/[^\d\s()-]/g, "");

  const filtered = useMemo(() => filterCountries(query), [query]);
  const clampedActiveIndex =
    filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1);

  useEffect(() => {
    if (!open || clampedActiveIndex < 0) return;
    const item = listRef.current?.querySelector<HTMLElement>(
      `[data-index="${clampedActiveIndex}"]`,
    );
    item?.scrollIntoView({ block: "nearest" });
  }, [open, clampedActiveIndex]);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      setQuery("");
      setActiveIndex(0);
    }
  }

  function selectCountry(code: string) {
    const nextCountry = COUNTRY_BY_CODE.get(code);
    if (!nextCountry) return;
    setSelectedCode(nextCountry.code);
    if (nationalDisplay.trim() !== "") {
      onChange(composeE164Phone(nextCountry.dialCode, nationalDisplay));
    }
    handleOpenChange(false);
    inputRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (event.key === "Enter") {
      if (clampedActiveIndex >= 0 && filtered[clampedActiveIndex]) {
        event.preventDefault();
        selectCountry(filtered[clampedActiveIndex].code);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handleOpenChange(false);
      triggerRef.current?.focus();
    }
  }

  return (
    <div dir="ltr" className="flex w-full items-stretch gap-2">
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label={`${t("countryCode")}: ${activeCountry.name[locale]} ${activeCountry.dialCode}`}
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            className="flex min-h-[52px] shrink-0 items-center gap-1.5 rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-3 text-base text-[var(--pq-text)] outline-none transition-colors hover:border-[var(--pq-ink)] focus-visible:border-[var(--pq-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pq-ink)]"
          >
            <span className="text-base leading-none" aria-hidden="true">
              {activeCountry.flag}
            </span>
            <span className="tabular-nums font-medium">{activeCountry.dialCode}</span>
            <ChevronDown
              className={cn(
                "size-4 shrink-0 text-[var(--pq-secondary)] transition-transform",
                open && "rotate-180",
              )}
              aria-hidden="true"
            />
          </button>
        </PopoverTrigger>

        <PopoverContent
          dir={locale === "ar" ? "rtl" : "ltr"}
          align="start"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
          className="w-80 max-w-[calc(100vw-2rem)] border-[#858580] bg-white p-0 text-[#181818] shadow-lg"
        >
          <div className="flex items-center gap-2 border-b border-[#dededa] px-3 py-2">
            <Search className="size-4 shrink-0 text-[#595959]" aria-hidden="true" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={t("searchCountryCode")}
              aria-label={t("searchCountryCode")}
              aria-controls={listId}
              aria-activedescendant={
                clampedActiveIndex >= 0 && filtered[clampedActiveIndex]
                  ? `${listId}-${filtered[clampedActiveIndex].code}`
                  : undefined
              }
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(0);
              }}
              onKeyDown={handleKeyDown}
              className="w-full bg-transparent text-sm text-[#181818] outline-none placeholder:text-[#595959]"
            />
          </div>

          <div
            ref={listRef}
            id={listId}
            role="listbox"
            className="max-h-60 overflow-y-auto p-1"
            onKeyDown={handleKeyDown}
          >
            {filtered.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-[#595959]">
                {t("noCountriesFound")}
              </p>
            ) : (
              filtered.map((item, index) => {
                const selected = item.code === activeCountry.code;
                const active = index === clampedActiveIndex;
                return (
                  <button
                    key={item.code}
                    id={`${listId}-${item.code}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-index={index}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectCountry(item.code)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm text-[#181818] outline-none transition-colors",
                      active && "bg-[#efefeb]",
                      selected && "font-semibold",
                    )}
                  >
                    <span className="shrink-0 text-base leading-none" aria-hidden="true">
                      {item.flag}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.name[locale]}</span>
                    <span dir="ltr" className="shrink-0 tabular-nums text-xs text-[#595959]">
                      {item.dialCode}
                    </span>
                    <span className="flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                      {selected ? <Check className="size-3.5 text-[#111111]" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>

      <input
        ref={inputRef}
        id={id}
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        dir="ltr"
        placeholder={t("phoneNumberPlaceholder")}
        value={nationalDisplay}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onChange={(event) => {
          onChange(composeE164Phone(activeCountry.dialCode, event.target.value));
        }}
        className="min-h-[52px] min-w-0 flex-1 rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-3.5 text-base tabular-nums text-[var(--pq-text)] outline-none transition-colors placeholder:text-[var(--pq-secondary)] focus-visible:border-[var(--pq-ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pq-ink)] aria-[invalid=true]:border-[var(--pq-error)]"
      />
    </div>
  );
}
