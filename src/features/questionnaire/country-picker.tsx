"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "cn";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { countryLabel, COUNTRY_BY_CODE, filterCountries } from "./countries";
import type { Locale } from "./types";

export function CountryMultiPicker({
  id,
  locale,
  value,
  onChange,
  invalid,
  describedBy,
  placeholder,
  searchPlaceholder,
  emptyLabel,
  removeLabel,
  multiple = true,
  theme = "public",
}: {
  id: string;
  locale: Locale;
  value: string[];
  onChange: (next: string[]) => void;
  invalid?: boolean;
  describedBy?: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyLabel: string;
  removeLabel: (countryName: string) => string;
  multiple?: boolean;
  theme?: "public" | "staff";
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selectedCodes = useMemo(
    () => [...new Set(value.map((code) => code.toUpperCase()).filter(Boolean))],
    [value],
  );
  const selectedSet = useMemo(() => new Set(selectedCodes), [selectedCodes]);
  const filtered = useMemo(() => filterCountries(query), [query]);
  const clampedActiveIndex =
    filtered.length === 0 ? -1 : Math.min(activeIndex, filtered.length - 1);

  const isPublic = theme === "public";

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

  function toggleCountry(code: string) {
    const upper = code.toUpperCase();
    if (!multiple) {
      if (selectedSet.has(upper)) {
        onChange([]);
      } else {
        onChange([upper]);
      }
      handleOpenChange(false);
      triggerRef.current?.focus();
      return;
    }
    if (selectedSet.has(upper)) {
      onChange(selectedCodes.filter((item) => item !== upper));
    } else {
      onChange([...selectedCodes, upper]);
    }
  }

  function removeCountry(code: string) {
    onChange(selectedCodes.filter((item) => item !== code));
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
        toggleCountry(filtered[clampedActiveIndex].code);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      handleOpenChange(false);
      triggerRef.current?.focus();
    }
  }

  return (
    <div className="grid gap-2.5">
      {selectedCodes.length > 0 ? (
        <ul className="flex flex-wrap gap-2" aria-label={placeholder}>
          {selectedCodes.map((code) => {
            const entry = COUNTRY_BY_CODE.get(code);
            const name = countryLabel(code, locale);
            return (
              <li
                key={code}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-sm",
                  isPublic
                    ? "border-[var(--pq-control-border)] bg-[var(--pq-selected)] text-[var(--pq-text)]"
                    : "border-border bg-secondary text-secondary-foreground",
                )}
              >
                {entry?.flag ? <span aria-hidden="true">{entry.flag}</span> : null}
                <span>{name}</span>
                <button
                  type="button"
                  aria-label={removeLabel(name)}
                  className={cn(
                    "ms-0.5 inline-flex size-5 items-center justify-center rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1",
                    isPublic
                      ? "text-[var(--pq-secondary)] hover:bg-black/10 hover:text-[var(--pq-text)] focus-visible:outline-[var(--pq-ink)]"
                      : "text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-ring",
                  )}
                  onClick={() => removeCountry(code)}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            id={id}
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            className={cn(
              "flex w-full items-center justify-between gap-2 text-start outline-none transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2",
              isPublic
                ? "min-h-[52px] rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-3.5 text-base text-[var(--pq-text)] hover:border-[var(--pq-ink)] focus-visible:border-[var(--pq-ink)] focus-visible:outline-[var(--pq-ink)] aria-[invalid=true]:border-[var(--pq-error)]"
                : "min-h-9 rounded-md border border-input bg-transparent px-3 py-1.5 text-sm shadow-xs hover:border-ring focus-visible:border-ring focus-visible:outline-ring aria-[invalid=true]:border-destructive",
            )}
          >
            <span
              className={cn(
                "min-w-0 truncate",
                selectedCodes.length === 0 &&
                  (isPublic ? "text-[var(--pq-secondary)]" : "text-muted-foreground"),
              )}
            >
              {selectedCodes.length === 0
                ? placeholder
                : !multiple
                  ? countryLabel(selectedCodes[0]!, locale)
                  : selectedCodes.map((code) => countryLabel(code, locale)).join(", ")}
            </span>
            <ChevronDown
              className={cn(
                "size-4 shrink-0 transition-transform",
                isPublic ? "text-[var(--pq-secondary)]" : "text-muted-foreground",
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
          className={cn(
            "w-[var(--radix-popover-trigger-width)] min-w-[260px] p-0",
            isPublic
              ? "border-[#858580] bg-white text-[#181818] shadow-lg"
              : "border-border bg-popover text-popover-foreground",
          )}
        >
          <div
            className={cn(
              "flex items-center gap-2 border-b px-3 py-2",
              isPublic ? "border-[#dededa]" : "border-border",
            )}
          >
            <Search
              className={cn(
                "size-4 shrink-0",
                isPublic ? "text-[#595959]" : "text-muted-foreground",
              )}
              aria-hidden="true"
            />
            <input
              ref={searchRef}
              type="search"
              value={query}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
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
              className={cn(
                "w-full bg-transparent text-sm outline-none",
                isPublic
                  ? "text-[#181818] placeholder:text-[#595959]"
                  : "text-foreground placeholder:text-muted-foreground",
              )}
            />
          </div>

          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-multiselectable={multiple || undefined}
            className="max-h-60 overflow-y-auto p-1"
            onKeyDown={handleKeyDown}
          >
            {filtered.length === 0 ? (
              <p
                className={cn(
                  "px-3 py-4 text-center text-sm",
                  isPublic ? "text-[#595959]" : "text-muted-foreground",
                )}
              >
                {emptyLabel}
              </p>
            ) : (
              filtered.map((item, index) => {
                const selected = selectedSet.has(item.code);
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
                    onClick={() => toggleCountry(item.code)}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-sm outline-none transition-colors",
                      isPublic
                        ? cn(
                            "text-[#181818]",
                            active && "bg-[#efefeb]",
                            selected && "font-semibold",
                          )
                        : cn(
                            "text-popover-foreground",
                            active && "bg-accent text-accent-foreground",
                            selected && "font-medium",
                          ),
                    )}
                  >
                    <span className="shrink-0 text-base leading-none" aria-hidden="true">
                      {item.flag}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{item.name[locale]}</span>
                    <span
                      dir="ltr"
                      className={cn(
                        "shrink-0 text-xs tabular-nums",
                        isPublic ? "text-[#595959]" : "text-muted-foreground",
                      )}
                    >
                      {item.code}
                    </span>
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-sm border",
                        selected
                          ? isPublic
                            ? "border-[#111111] bg-[#111111] text-white"
                            : "border-primary bg-primary text-primary-foreground"
                          : isPublic
                            ? "border-[#858580]"
                            : "border-input",
                      )}
                      aria-hidden="true"
                    >
                      {selected ? <Check className="size-3" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
