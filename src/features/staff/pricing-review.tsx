"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ReviewFinding, SuggestionDiff } from "@/features/estimates/suggest";
import type { EstimateReviewStamp } from "@/features/estimates/review-stamp";

export function PricingReview({
  projectId,
  generation,
  findings,
  diff,
  stamp,
}: {
  projectId: string;
  generation: { status: string; error: string | null; note: string | null } | null;
  findings: ReviewFinding[];
  diff: SuggestionDiff[];
  stamp: EstimateReviewStamp | null;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  function toggle(key: string) {
    setSelected((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  }

  async function retry() {
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/estimate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "retry" }),
      });
      if (!response.ok) {
        setMessage(t("suggestionFailed"));
        return;
      }
      router.refresh();
    } catch {
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  async function apply() {
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/estimate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "apply", keys: selected, stamp }),
      });
      if (response.status === 409) {
        setMessage(t("reviewAgain"));
        return;
      }
      if (!response.ok) {
        setMessage(t("saveFailed"));
        return;
      }
      setOpen(false);
      setSelected([]);
      router.refresh();
    } catch {
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  async function review(questionId: string) {
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/estimate-reviews`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId }),
      });
      if (!response.ok) {
        setMessage(t("saveFailed"));
        return;
      }
      router.refresh();
    } catch {
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  const reason = (item: ReviewFinding) => {
    if (item.reason === "unanswered") return t("reviewUnanswered");
    if (item.reason === "other") return t("reviewOther");
    if (item.reason === "free_text") return t("reviewFreeText");
    if (item.reason === "missing_price") return t("reviewMissingPrice");
    if (item.reason === "archived_catalog") return t("reviewArchivedCatalog");
    if (item.reason === "inactive_catalog") return t("reviewInactive");
    if (item.reason === "missing_catalog") return t("reviewMissingCatalog");
    return t("reviewService");
  };

  return (
    <section className="grid gap-3">
      {generation?.status === "failed" ? (
        <p className="text-sm text-muted-foreground">{t("suggestionFailed")}</p>
      ) : null}
      {generation?.note === "no_rules" ? <p className="text-sm text-muted-foreground">{t("noPricingRules")}</p> : null}
      {generation?.error ? <p className="text-sm text-muted-foreground">{generation.error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setOpen(true)}>
          {t("reviewSuggestions")}
        </Button>
        {generation?.status !== "ok" ? (
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={retry}>
            {t("retrySuggestions")}
          </Button>
        ) : null}
      </div>
      {findings.length > 0 ? (
        <ul className="grid gap-2">
          {findings.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span>
                {item.label} · {reason(item)}
                {item.answer ? ` · ${item.answer}` : ""}
              </span>
              {item.questionId ? (
                <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => review(item.questionId!)}>
                  {t("markReviewed")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {message && !open ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      <Dialog open={open} onOpenChange={(next) => { if (!pending) setOpen(next); }}>
        <DialogContent className="sm:max-w-xl" persistent onEscapeKeyDown={() => { if (!pending) setOpen(false); }}>
          <DialogHeader>
            <DialogTitle>{t("reviewSuggestions")}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[60vh] gap-2 overflow-y-auto">
            {diff.length === 0 ? <p className="text-sm text-muted-foreground">{t("suggestionsCurrent")}</p> : null}
            {diff.map((item) => {
              const disabled = item.kind === "manual";
              const label =
                item.kind === "new"
                  ? `${t("suggestionNew")} · ${item.suggestion.description}`
                  : item.kind === "defaults_changed"
                    ? `${t("suggestionChanged")} · ${item.suggestion.description}`
                    : item.kind === "not_applicable"
                      ? `${t("suggestionUnused")} · ${item.description}`
                      : item.kind === "removed"
                        ? `${t("suggestionRemoved")} · ${item.suggestion.description}`
                        : `${t("manualOverride")} · ${item.description}`;
              return (
                <label key={item.key} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" disabled={disabled} checked={selected.includes(item.key)} onChange={() => toggle(item.key)} />
                  <span>{label}</span>
                </label>
              );
            })}
            <p className="text-xs text-muted-foreground">{t("suggestionSelection")}</p>
            {message ? (
              <p className="text-sm text-destructive" role="alert">
                {message}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button type="button" disabled={pending || selected.length === 0} onClick={apply}>
              {t("applySuggestions")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
