"use client";

import { Check, CheckCircle2, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { SavedReceipt } from "./attempt-client";

export function SubmissionConfirmation({
  receipt,
  downloadFailed,
  startingNew,
  onDownload,
  onStartNew,
}: {
  receipt: SavedReceipt;
  downloadFailed: boolean;
  startingNew: boolean;
  onDownload: () => void | Promise<void>;
  onStartNew?: () => void | Promise<void>;
}) {
  const t = useTranslations("form");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(receipt.publicReference);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="grid gap-6" aria-labelledby="confirmation-title">
      <div className="grid gap-3">
        <CheckCircle2 className="size-10 text-[var(--pq-success)]" aria-hidden="true" />
        <h1 id="confirmation-title" className="text-[25px] font-semibold text-[var(--pq-text)] sm:text-[32px]">
          {t("savedTitle")}
        </h1>
        <p className="max-w-prose text-base text-[var(--pq-secondary)]">{t("savedBody")}</p>
      </div>

      {downloadFailed ? (
        <p className="text-sm text-[var(--pq-error)]" role="alert">
          {t("downloadFailed")}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row">
        <button
          type="button"
          className="inline-flex min-h-12 items-center justify-center rounded-[var(--pq-radius-field)] bg-[var(--pq-ink)] px-5 text-base font-medium text-white hover:bg-black"
          onClick={() => void onDownload()}
        >
          {t("download")}
        </button>
        {onStartNew ? (
          <button
            type="button"
            className="inline-flex min-h-12 items-center justify-center rounded-[var(--pq-radius-field)] border border-[var(--pq-control-border)] bg-[var(--pq-surface)] px-5 text-base font-medium text-[var(--pq-text)] hover:border-[var(--pq-ink)] disabled:opacity-50"
            disabled={startingNew}
            onClick={() => void onStartNew()}
          >
            {t("startNew")}
          </button>
        ) : null}
      </div>

      <div className="mt-1 grid gap-1.5 border-t border-[var(--pq-divider)] pt-4">
        <p className="text-xs font-semibold text-[var(--pq-text)]">{t("reference")}</p>
        <p className="max-w-prose text-xs text-[var(--pq-secondary)]">{t("referenceHint")}</p>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <bdi
            className="rounded-[6px] min-h-8 flex items-center border border-[var(--pq-divider)] bg-[var(--pq-canvas)] px-2.5 py-1 font-mono text-xs tracking-wide text-[var(--pq-text)]"
            dir="ltr"
          >
            {receipt.publicReference}
          </bdi>
          <button
            type="button"
            aria-label={copied ? t("copied") : t("copyReferenceLabel")}
            className="inline-flex min-h-8 items-center gap-1.5 rounded-[6px] border border-[var(--pq-divider)] bg-[var(--pq-surface)] px-2.5 py-1 text-xs font-medium text-[var(--pq-secondary)] transition-colors hover:border-[var(--pq-control-border)] hover:text-[var(--pq-text)]"
            onClick={() => void copyReference()}
          >
            {copied ? (
              <Check className="size-3 text-[var(--pq-success)]" aria-hidden="true" />
            ) : (
              <Copy className="size-3" aria-hidden="true" />
            )}
            <span className="text-xs">{copied ? t("copied") : t("copyReference")}</span>
          </button>
        </div>
        <p className="sr-only" aria-live="polite">
          {copied ? t("copied") : ""}
        </p>
      </div>
    </section>
  );
}
