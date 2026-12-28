"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { cn } from "cn";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { EstimateLineView, PartyTotals } from "@/features/estimates/money";
import type { BriefEmailJobView, EmailJobView } from "@/features/email/job";
import type { ProposalRevisionView } from "@/features/proposals/revision";
import type { ActivityItem } from "./activity";
import type { BriefStepGroup } from "./brief";
import { ActivityPanel } from "./activity-panel";
import { BriefEmailJobs } from "./brief-emails";
import { EstimateLines } from "./estimate-lines";
import { PricingReview } from "./pricing-review";
import type { ReviewFinding, SuggestionDiff } from "@/features/estimates/suggest";
import type { EstimateReviewStamp } from "@/features/estimates/review-stamp";
import type { CatalogSnapshot } from "@/features/estimates/suggest";
import { stageBadgeVariant, type InboxRow, type InboxStage } from "./inbox-model";
import { ProjectControls } from "./project-dialog";
import { ProposalRevisions } from "./proposal-revisions";

const stageMessage = {
  "New Discovery": "stageNew",
  "Call Scheduled": "stageCall",
  "Proposal Sent": "stageProposal",
  Onboarded: "stageOnboarded",
} as const;

const tabs = ["brief", "estimate", "proposals", "activity"] as const;
type ProjectTab = (typeof tabs)[number];

const tabMessage = {
  brief: "tabBrief",
  estimate: "tabEstimate",
  proposals: "tabProposals",
  activity: "tabActivity",
} as const;

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Dubai",
  }).format(new Date(value));
}

export function ProjectDenied() {
  const t = useTranslations("staff");
  return (
    <div className="grid max-w-lg gap-3">
      <h1 className="text-xl font-bold tracking-tight">{t("deniedTitle")}</h1>
      <p className="text-sm text-muted-foreground">{t("deniedBody")}</p>
      <div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/staff">{t("backToInbox")}</Link>
        </Button>
      </div>
    </div>
  );
}

export function ProjectScreen({
  project,
  versionNumber,
  serviceName,
  brief,
  owners,
  viewerIsAdmin,
  lines,
  totals,
  differsFromApproved,
  revisions,
  jobs,
  briefJobs,
  activity,
  catalog,
  assessment,
}: {
  project: InboxRow;
  versionNumber: number;
  serviceName: string;
  brief: BriefStepGroup[];
  owners: { id: string; name: string }[];
  viewerIsAdmin: boolean;
  lines: EstimateLineView[];
  totals: PartyTotals;
  differsFromApproved: boolean;
  revisions: ProposalRevisionView[];
  jobs: EmailJobView[];
  briefJobs: BriefEmailJobView[];
  activity: ActivityItem[];
  catalog: CatalogSnapshot[];
  assessment: {
    generation: { status: string; error: string | null; note: string | null } | null;
    findings: ReviewFinding[];
    diff: SuggestionDiff[];
    stamp: EstimateReviewStamp | null;
  };
}) {
  const t = useTranslations("staff");
  const isRtl = useLocale() === "ar";
  const tabsId = useId();
  const tabRefs = useRef<Partial<Record<ProjectTab, HTMLButtonElement | null>>>({});
  const [tab, setTab] = useState<ProjectTab>("brief");
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const requirements = brief.flatMap((step) => step.answers);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const currentIndex = tabs.indexOf(tab);
    let nextIndex = -1;
    if (event.key === "ArrowRight") {
      nextIndex = isRtl
        ? (currentIndex - 1 + tabs.length) % tabs.length
        : (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = isRtl
        ? (currentIndex + 1) % tabs.length
        : (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = tabs[nextIndex];
    if (!nextTab) return;
    setTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function stageLabel(stage: InboxStage) {
    return t(stageMessage[stage]);
  }

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(project.publicReference);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-4 lg:gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight lg:text-2xl">{project.projectName || project.contactName || t("unnamed")}</h1>
            <Badge variant={stageBadgeVariant(project.stage)}>{stageLabel(project.stage)}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span className="min-w-0 font-mono [overflow-wrap:anywhere]" dir="ltr">{project.publicReference}</span>
            <Button type="button" variant="outline" size="sm" onClick={copyReference}>
              {copied ? t("copied") : t("copyReference")}
            </Button>
          </div>
        </div>
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/staff/submissions/${project.id}/pdf`}>{t("downloadBrief")}</a>
        </Button>
      </div>
      <dl className="grid gap-3 rounded-xl border bg-card p-4 text-sm shadow-sm sm:grid-cols-2 lg:grid-cols-3">
        <Meta label={t("selectedService")} value={serviceName || t("unnamed")} />
        <Meta label={t("owner")} value={project.ownerName || t("unassigned")} />
        <Meta label={t("received")} value={formatDate(project.createdAt)} />
        <Meta label={t("language")} value={project.locale === "ar" ? t("languageArabic") : t("languageEnglish")} />
        <div className="self-end text-sm">{t("questionnaireVersion", { version: String(versionNumber) })}</div>
      </dl>
      {viewerIsAdmin ? <ProjectControls row={project} owners={owners} stageLabel={stageLabel} /> : null}
      <BriefEmailJobs projectId={project.id} jobs={briefJobs} viewerIsAdmin={viewerIsAdmin} />
      <div
        className="flex w-fit max-w-full flex-wrap gap-1 rounded-lg border bg-muted/60 p-1"
        role="tablist"
        onKeyDown={handleTabKeyDown}
      >
        {tabs.map((item) => {
          const active = tab === item;
          return (
            <Button
              key={item}
              ref={(el) => { tabRefs.current[item] = el; }}
              id={`${tabsId}-tab-${item}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`${tabsId}-panel-${item}`}
              tabIndex={active ? 0 : -1}
              variant="ghost"
              size="sm"
              className={cn(
                "border transition-colors",
                active
                  ? "border-border/70 bg-card text-foreground shadow-xs hover:bg-card hover:text-foreground dark:border-white/10 dark:bg-secondary dark:hover:bg-secondary"
                  : "border-transparent text-muted-foreground hover:bg-background/60 hover:text-foreground dark:hover:bg-card/50",
              )}
              onClick={() => setTab(item)}
            >
              {t(tabMessage[item])}
            </Button>
          );
        })}
      </div>
      <div
        role="tabpanel"
        id={`${tabsId}-panel-${tab}`}
        aria-labelledby={`${tabsId}-tab-${tab}`}
        className="grid gap-4"
      >
        {tab === "brief" ? <BriefAnswers groups={brief} /> : null}
        {tab === "estimate" ? (
          <>
            <PricingReview
              projectId={project.id}
              generation={assessment.generation}
              findings={assessment.findings}
              diff={assessment.diff}
              stamp={assessment.stamp}
            />
            <EstimateLines
              projectId={project.id}
              lines={lines}
              totals={totals}
              differsFromApproved={differsFromApproved}
              requirements={requirements}
              catalog={catalog}
            />
          </>
        ) : null}
        {tab === "proposals" ? (
          <ProposalRevisions
            projectId={project.id}
            revisions={revisions}
            jobs={jobs}
            recipient={project.contactEmail}
            viewerIsAdmin={viewerIsAdmin}
            estimateChanged={differsFromApproved}
            lineCount={lines.length}
            visibleLineCount={lines.filter((line) => line.showOnProposal).length}
          />
        ) : null}
        {tab === "activity" ? (
          <ActivityPanel projectId={project.id} items={activity} viewerIsAdmin={viewerIsAdmin} stageLabel={stageLabel} />
        ) : null}
      </div>
      <div>
        <Button variant="ghost" size="sm" asChild>
          <Link href="/staff">{t("backToInbox")}</Link>
        </Button>
      </div>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1">
      <dt className="text-muted-foreground">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function BriefAnswers({ groups }: { groups: BriefStepGroup[] }) {
  return (
    <div className="grid max-w-4xl gap-4">
      {groups.map((group) => (
        <section key={group.id} className="grid gap-3 rounded-xl border bg-card p-4">
          <h2 className="text-sm font-medium">{group.title}</h2>
          <dl className="grid gap-3">
            {group.answers.map((answer) => (
              <div key={answer.questionId} className="grid gap-1 text-sm">
                <dt className="text-muted-foreground">{answer.label}</dt>
                <dd className={answer.unanswered ? "text-muted-foreground" : undefined}>{answer.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}
