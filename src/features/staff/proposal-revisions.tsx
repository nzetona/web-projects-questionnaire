"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useConfirmDialog } from "./confirm-dialog";
import type { EmailJobStatus, EmailJobView } from "@/features/email/job";
import { formatAed, type BillingFrequency, type BillingParty } from "@/features/estimates/money";
import type { ProposalRevisionView, RevisionStatus } from "@/features/proposals/revision";

const statusMessage = {
  submitted: "revisionSubmittedStatus",
  returned: "revisionReturned",
  approved: "revisionApproved",
} as const;

const emailStatusMessage = {
  queued: "emailQueued",
  sending: "emailSending",
  accepted: "emailAccepted",
  failed: "emailFailed",
  bounced: "emailBounced",
} as const;

const frequencyMessage = {
  once: "frequencyOnce",
  monthly: "frequencyMonthly",
  yearly: "frequencyYearly",
} as const;

const partyMessage = {
  effective: "partyEffective",
  provider: "partyProvider",
} as const;

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  }).format(new Date(value));
}

export function ProposalRevisions({
  projectId,
  revisions,
  jobs,
  recipient,
  viewerIsAdmin,
  estimateChanged,
  lineCount,
  visibleLineCount,
}: {
  projectId: string;
  revisions: ProposalRevisionView[];
  jobs: EmailJobView[];
  recipient: string;
  viewerIsAdmin: boolean;
  estimateChanged: boolean;
  lineCount: number;
  visibleLineCount: number;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const { ask, confirm } = useConfirmDialog();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [returnNotes, setReturnNotes] = useState<Record<string, string>>({});
  const waiting = revisions.some((revision) => revision.status === "submitted");
  const emptyProposal = lineCount === 0 || visibleLineCount === 0;

  function statusLabel(status: RevisionStatus) {
    return t(statusMessage[status]);
  }

  function emailStatusLabel(status: EmailJobStatus) {
    return t(emailStatusMessage[status]);
  }

  function confirmUncertainSend(revisionId: string, dispatchAbandoned = false) {
    ask({
      title: t("confirmUncertainSendTitle"),
      message: dispatchAbandoned ? t("confirmDispatchAbandoned") : t("confirmUncertainSend"),
      confirmLabel: dispatchAbandoned ? t("confirmDispatchAbandonedAction") : t("confirmUncertainSendAction"),
      cancelLabel: t("cancel"),
      onConfirm: () => {
        void sendProposal(revisionId, true, dispatchAbandoned);
      },
    });
  }

  async function sendProposal(revisionId: string, providerNotAccepted = false, dispatchAbandoned = false) {
    setPending(true);
    setMessage("");
    setIsError(false);
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/revisions/${revisionId}/email`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerNotAccepted, dispatchAbandoned }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "dispatch_active") {
        confirmUncertainSend(revisionId, true);
        return;
      }
      if (body?.error === "confirmation_required") {
        confirmUncertainSend(revisionId, false);
        return;
      }
      if (body?.error === "disabled") {
        setIsError(true);
        setMessage(t("emailDisabled"));
        return;
      }
      if (body?.error === "unavailable") {
        setIsError(true);
        setMessage(t("emailUnavailable"));
        return;
      }
      if (!response.ok) {
        setIsError(true);
        setMessage(t("saveFailed"));
        return;
      }
      router.refresh();
    } catch {
      setIsError(true);
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  async function submitRevision() {
    setPending(true);
    setMessage("");
    setIsError(false);
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/revisions`, { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        setIsError(true);
        if (body?.error === "pending") setMessage(t("revisionPending"));
        else if (body?.error === "empty") setMessage(lineCount === 0 ? t("proposalEmpty") : t("proposalHidden"));
        else setMessage(t("saveFailed"));
        return;
      }
      setMessage(t("revisionSubmitted"));
      router.refresh();
    } catch {
      setIsError(true);
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  async function review(revisionId: string, action: "return" | "approve") {
    setPending(true);
    setMessage("");
    setIsError(false);
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/revisions/${revisionId}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: action === "return" ? JSON.stringify({ note: returnNotes[revisionId] ?? "" }) : undefined,
      });
      if (!response.ok) {
        setIsError(true);
        setMessage(t("saveFailed"));
        return;
      }
      router.refresh();
    } catch {
      setIsError(true);
      setMessage(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4 shadow-sm">
      {estimateChanged ? <p className="text-sm text-muted-foreground">{t("estimateChanged")}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{t("revisions")}</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/staff/submissions/${projectId}/proposal`} target="_blank" rel="noopener">
              {t("previewProposal")}
            </a>
          </Button>
          <Button type="button" size="sm" disabled={pending || waiting || emptyProposal} onClick={submitRevision}>
            {t("submitRevision")}
          </Button>
        </div>
      </div>
      {emptyProposal ? (
        <p className="text-sm text-muted-foreground">{lineCount === 0 ? t("proposalEmpty") : t("proposalHidden")}</p>
      ) : null}
      {revisions.length === 0 ? (
        <div className="grid gap-3 rounded-lg border border-dashed bg-muted/30 p-4">
          <p className="text-sm font-medium">{t("noRevisions")}</p>
          <ol className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {(["proposalStepDraft", "proposalStepApproval", "proposalStepSent"] as const).map((key, index) => (
              <li key={key} className="flex items-center gap-2">
                {index > 0 ? <ArrowRight className="size-4 rtl:rotate-180" aria-hidden="true" /> : null}
                <span className="rounded-md border bg-card px-2 py-0.5 text-foreground">{t(key)}</span>
              </li>
            ))}
          </ol>
          <p className="text-xs text-muted-foreground">{t("proposalWorkflowHint")}</p>
        </div>
      ) : (
        <ul className="grid gap-3">
          {revisions.map((revision) => {
            const job = jobs.find((item) => item.revisionId === revision.id);
            const canSend = viewerIsAdmin && revision.status === "approved" && (!job || job.status === "failed" || job.status === "bounced");
            return (
            <li key={revision.id} className="grid gap-2 rounded-lg border px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums">
                    {t("revision")} {revision.number}
                  </span>
                  <Badge variant={revision.status === "approved" ? "success" : revision.status === "returned" ? "warning" : "info"}>{statusLabel(revision.status)}</Badge>
                </span>
                <span className="text-xs tabular-nums text-muted-foreground">{formatDate(revision.createdAt)}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t("submittedBy", { name: revision.submittedByName || t("unnamed") })}
              </p>
              {revision.totals.length > 0 ? (
                <ul className="grid gap-1 text-xs text-muted-foreground">
                  {revision.totals.map((total) => (
                    <li key={`${total.party}-${total.cadence}`} className="tabular-nums">
                      {t(partyMessage[total.party as BillingParty])} · {t(frequencyMessage[total.cadence as BillingFrequency])} ·{" "}
                      {formatAed(total.amount)}
                    </li>
                  ))}
                </ul>
              ) : null}
              {revision.returnNote ? <p>{revision.returnNote}</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" asChild>
                  <a
                    href={`/api/staff/submissions/${projectId}/revisions/${revision.id}/pdf`}
                    target="_blank"
                    rel="noopener"
                  >
                    {revision.status === "approved" ? t("storedPdf") : t("previewRevision")}
                  </a>
                </Button>
                {job ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="min-w-0 [overflow-wrap:anywhere]" dir="ltr">{job.recipient}</span>
                    <Badge variant={job.status === "failed" || job.status === "bounced" ? "destructive" : "secondary"}>
                      {emailStatusLabel(job.status)}
                    </Badge>
                  </span>
                ) : null}
                {canSend ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending || recipient.trim().length === 0}
                    onClick={() =>
                      job?.dispatchActive
                        ? confirmUncertainSend(revision.id, true)
                        : job?.uncertain
                          ? confirmUncertainSend(revision.id, false)
                          : void sendProposal(revision.id)
                    }
                  >
                    {job ? t("retrySend") : t("sendProposal")}
                  </Button>
                ) : null}
              </div>
              {viewerIsAdmin && revision.status === "approved" && recipient.trim().length === 0 ? (
                <p className="text-xs text-muted-foreground">{t("emailNoAddress")}</p>
              ) : null}
              {viewerIsAdmin && revision.status === "submitted" ? (
                <div className="grid gap-2">
                  <Textarea
                    value={returnNotes[revision.id] ?? ""}
                    placeholder={t("returnNote")}
                    aria-label={t("returnNote")}
                    onChange={(event) =>
                      setReturnNotes((current) => ({ ...current, [revision.id]: event.target.value }))
                    }
                  />
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending}
                      onClick={() => review(revision.id, "return")}
                    >
                      {t("returnRevision")}
                    </Button>
                    <Button type="button" size="sm" disabled={pending} onClick={() => review(revision.id, "approve")}>
                      {t("approveRevision")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
            );
          })}
        </ul>
      )}
      {message ? (
        <p className={isError ? "text-sm text-destructive" : "text-sm text-muted-foreground"} role={isError ? "alert" : "status"}>
          {message}
        </p>
      ) : null}
      {confirm}
    </section>
  );
}
