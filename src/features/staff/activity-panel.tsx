"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ActivityItem } from "./activity";
import type { InboxStage } from "./inbox-model";
import { INBOX_STAGES } from "./inbox-model";

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  }).format(new Date(value));
}

function knownStage(value: string | null): value is InboxStage {
  return INBOX_STAGES.some((stage) => stage === value);
}

export function ActivityPanel({
  projectId,
  items,
  viewerIsAdmin,
  stageLabel,
}: {
  projectId: string;
  items: ActivityItem[];
  viewerIsAdmin: boolean;
  stageLabel: (stage: InboxStage) => string;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  function person(name: string | null) {
    return name?.trim() || t("unnamed");
  }

  function endpoint(value: string | null) {
    if (!value) return t("unassigned");
    return knownStage(value) ? stageLabel(value) : value;
  }

  function sentence(item: ActivityItem) {
    const name = person(item.actorName);
    const number = item.detail.revisionNumber ?? "";
    const recipient = item.detail.recipient ?? "";
    if (item.kind === "owner_changed") {
      return t("activityOwner", { name, from: endpoint(item.detail.from), to: endpoint(item.detail.to) });
    }
    if (item.kind === "stage_changed") {
      return t("activityStage", { name, from: endpoint(item.detail.from), to: endpoint(item.detail.to) });
    }
    if (item.kind === "revision_submitted") return t("activityRevisionSubmitted", { name, number });
    if (item.kind === "revision_approved") return t("activityRevisionApproved", { name, number });
    if (item.kind === "revision_returned") return t("activityRevisionReturned", { name, number });
    if (item.kind === "email_queued") return t("activityEmailQueued", { name, recipient });
    if (item.kind === "email_resend_confirmed") return t("activityEmailResendConfirmed", { name, recipient });
    if (item.kind === "email_accepted") return t("activityEmailAccepted", { recipient });
    if (item.kind === "email_failed") return t("activityEmailFailed", { recipient });
    if (item.kind === "email_bounced") return t("activityEmailBounced", { recipient });
    if (item.kind === "estimate_generated") {
      return item.detail.body === "no_rules"
        ? t("activityNoRules", { name: item.actorName ? name : t("systemActor") })
        : t("activityEstimateGenerated", { name: item.actorName ? name : t("systemActor"), count: Number(item.detail.body ?? "0") || 0 });
    }
    if (item.kind === "estimate_regenerated") return t("activityEstimateRegenerated", { name, count: Number(item.detail.body ?? "0") || 0 });
    if (item.kind === "estimate_line_added") return t("activityLineAdded", { name, body: item.detail.body ?? "" });
    if (item.kind === "estimate_overridden") return t("activityLineOverridden", { name, body: item.detail.body ?? "" });
    if (item.kind === "estimate_line_removed") return t("activityLineRemoved", { name, body: item.detail.body ?? "" });
    if (item.kind === "estimate_review_completed") return t("activityReviewCompleted", { name });
    return t("activityNote", { name });
  }

  async function addNote() {
    const body = draft.trim();
    if (!body) return;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/notes`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) {
        setMessage(t("saveFailed"));
        return;
      }
      setDraft("");
      router.refresh();
    } catch {
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="grid gap-4">
      {items.length === 0 ? <p className="text-sm text-muted-foreground">{t("noActivity")}</p> : null}
      <ol className="relative grid gap-0 border-s ms-2">
        {items.map((item) => (
          <li key={item.id} className="relative grid gap-1 pb-5 ps-5 text-sm last:pb-0">
            <span
              className="absolute -start-[5px] top-1.5 size-2 rounded-full border border-background bg-muted-foreground/60"
              aria-hidden="true"
            />
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
              <p className="min-w-0 flex-1 basis-64">{sentence(item)}</p>
              <time
                dateTime={item.at}
                className="shrink-0 text-xs tabular-nums text-muted-foreground"
              >
                {formatDate(item.at)}
              </time>
            </div>
            {item.kind === "note" && item.detail.body ? (
              <p className="rounded-lg border bg-card px-3 py-2 [overflow-wrap:anywhere]">{item.detail.body}</p>
            ) : null}
            <p className="text-xs text-muted-foreground">{person(item.actorName)}</p>
          </li>
        ))}
      </ol>
      {viewerIsAdmin ? (
        <div className="grid gap-2">
          <label className="grid gap-1.5 text-sm">
            <span className="text-muted-foreground">{t("notes")}</span>
            <Textarea
              value={draft}
              placeholder={t("notePlaceholder")}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <div className="flex items-center justify-end gap-3">
            {message ? (
              <p className="text-sm text-destructive" role="alert">
                {message}
              </p>
            ) : null}
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={addNote}>
              {t("addNote")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
