"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BriefEmailJobView, EmailJobStatus } from "@/features/email/job";
import { useConfirmDialog } from "./confirm-dialog";

const emailStatusMessage = {
  queued: "emailQueued",
  sending: "emailSending",
  accepted: "emailAccepted",
  failed: "emailFailed",
  bounced: "emailBounced",
} as const;

export function BriefEmailJobs({
  projectId,
  jobs,
  viewerIsAdmin,
}: {
  projectId: string;
  jobs: BriefEmailJobView[];
  viewerIsAdmin: boolean;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const { ask, confirm } = useConfirmDialog();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  if (jobs.length === 0) return null;

  function emailStatusLabel(status: EmailJobStatus) {
    return t(emailStatusMessage[status]);
  }

  function confirmUncertainSend(jobId: string, dispatchAbandoned = false) {
    ask({
      title: t("confirmUncertainSendTitle"),
      message: dispatchAbandoned ? t("confirmDispatchAbandoned") : t("confirmUncertainSend"),
      confirmLabel: dispatchAbandoned ? t("confirmDispatchAbandonedAction") : t("confirmUncertainSendAction"),
      cancelLabel: t("cancel"),
      onConfirm: () => {
        void retryJob(jobId, true, dispatchAbandoned);
      },
    });
  }

  async function retryJob(jobId: string, providerNotAccepted = false, dispatchAbandoned = false) {
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(`/api/staff/submissions/${projectId}/brief-emails/${jobId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ providerNotAccepted, dispatchAbandoned }),
      });
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "dispatch_active") {
        confirmUncertainSend(jobId, true);
        return;
      }
      if (body?.error === "confirmation_required") {
        confirmUncertainSend(jobId, false);
        return;
      }
      if (body?.error === "disabled") {
        setMessage(t("emailDisabled"));
        return;
      }
      if (body?.error === "unavailable") {
        setMessage(t("emailUnavailable"));
        return;
      }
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

  return (
    <section className="grid gap-3 rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="text-sm font-medium">{t("briefEmails")}</h2>
      <ul className="grid gap-2">
        {jobs.map((job) => {
          const canRetry = viewerIsAdmin && (job.status === "failed" || job.status === "bounced");
          return (
            <li key={job.id} className="grid gap-2 rounded-lg border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span>{job.jobType === "brief_receipt" ? t("briefReceiptEmail") : t("briefNotificationEmail")}</span>
                  <Badge variant={job.status === "failed" || job.status === "bounced" ? "destructive" : "secondary"}>
                    {emailStatusLabel(job.status)}
                  </Badge>
                </span>
                <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]" dir="ltr">{job.recipient}</span>
              </div>
              {job.error ? <p className="text-xs text-muted-foreground">{job.error}</p> : null}
              {canRetry ? (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending}
                    onClick={() =>
                      job.dispatchActive
                        ? confirmUncertainSend(job.id, true)
                        : job.uncertain
                          ? confirmUncertainSend(job.id, false)
                          : void retryJob(job.id)
                    }
                  >
                    {t("retrySend")}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      {confirm}
    </section>
  );
}
