"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { OptionSelect } from "@/features/staff/option-select";

export function RecordTable({
  filters,
  extra,
  action,
  children,
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  filters?: ReactNode;
  extra?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  const t = useTranslations("staff");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const to = Math.min(total, safePage * pageSize);

  return (
    <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
      {filters || action ? (
        <div className="border-b">
          <div className="flex flex-wrap items-center gap-2 px-3 py-2">
            {filters}
            {action ? <div className="ms-auto flex shrink-0">{action}</div> : null}
          </div>
          {extra ? <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">{extra}</div> : null}
        </div>
      ) : null}
      {children}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t px-3 py-2 text-sm text-muted-foreground">
        <label className="flex items-center gap-2">
          {t("rowsPerPage")}
          <OptionSelect
            label={t("rowsPerPage")}
            size="sm"
            value={String(pageSize)}
            onValueChange={(value) => onPageSize(Number(value))}
            options={[10, 25, 50].map((size) => ({ value: String(size), label: String(size) }))}
          />
        </label>
        <div className="flex items-center gap-2">
          <span className="tabular-nums">
            {from}–{to} / {total}
          </span>
          <button
            type="button"
            className="h-8 rounded-lg border px-2 text-foreground disabled:opacity-40"
            disabled={safePage <= 1}
            onClick={() => onPage(safePage - 1)}
          >
            {t("previousPage")}
          </button>
          <span className="tabular-nums">
            {safePage} / {pageCount}
          </span>
          <button
            type="button"
            className="h-8 rounded-lg border px-2 text-foreground disabled:opacity-40"
            disabled={safePage >= pageCount}
            onClick={() => onPage(safePage + 1)}
          >
            {t("nextPage")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function pageSlice<T>(rows: T[], page: number, pageSize: number) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}
