"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Check, Copy, Link2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PublishedLinksSummary } from "@/features/questionnaire/slugs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  INBOX_STAGES,
  type InboxCounts,
  type InboxFilters,
  type InboxRow,
  type InboxStage,
} from "./inbox-model";

const stageMessage = {
  "New Discovery": "stageNew",
  "Call Scheduled": "stageCall",
  "Proposal Sent": "stageProposal",
  Onboarded: "stageOnboarded",
} as const;

function CountCard({ title, items }: { title: string; items: { label: string; count: number }[] }) {
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className="mt-3 grid gap-2">
        {items.map((item) => (
          <li key={item.label} className="flex items-center justify-between gap-3 text-sm">
            <span>{item.label}</span>
            <span className="font-semibold tabular-nums">{item.count}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function InboxScreen({
  rows,
  counts,
  owners,
  viewerIsAdmin,
  filters,
  serviceLabel,
  services,
  publicLinks,
}: {
  rows: InboxRow[];
  counts: InboxCounts | null;
  owners: { id: string; name: string }[];
  viewerIsAdmin: boolean;
  filters: InboxFilters;
  serviceLabel: { en: string; ar: string };
  services: { id: string; label: { en: string; ar: string } }[];
  publicLinks: PublishedLinksSummary;
}) {
  const t = useTranslations("staff");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const concept = serviceLabel[locale] || serviceLabel.en;
  const router = useRouter();
  const searchParams = useSearchParams();
  const [linksOpen, setLinksOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function copyUrl(key: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      // Ignore clipboard write restrictions outside secure/focused contexts.
    }
  }

  function stageLabel(stage: InboxStage) {
    return t(stageMessage[stage]);
  }

  function apply(key: keyof InboxFilters, value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    const query = next.toString();
    router.replace(query ? `/staff?${query}` : "/staff");
  }

  function formatDate(value: string) {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Dubai",
    }).format(new Date(value));
  }

  function typeLabel(value: string) {
    const match = services.find((item) => item.id === value);
    if (!match) return value;
    return match.label[locale] || match.label.en;
  }

  const typeKeys = [...new Set([...services.map((item) => item.id), ...Object.keys(counts?.serviceId ?? {})])];
  const activeServiceLinks = publicLinks.services.filter((item) => item.active && item.url);

  return (
    <div className="flex w-full flex-col gap-4 lg:gap-6">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid gap-1">
          <h1 className="text-xl font-bold tracking-tight lg:text-2xl">{t("inbox")}</h1>
          <p className="text-sm text-muted-foreground">
            {viewerIsAdmin ? t("inboxLead") : t("inboxOwn")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={!publicLinks.hasPublishedQuestionnaire}
            onClick={() => setLinksOpen(true)}
          >
            <Link2 className="size-4 inline-start" />
            {t("liveLinksButton")}
          </Button>
          <Select value={filters.stage || "all"} onValueChange={(value) => apply("stage", value)}>
            <SelectTrigger className="w-44" aria-label={t("stage")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("allStages")}</SelectItem>
              {INBOX_STAGES.map((stage) => (
                <SelectItem key={stage} value={stage}>
                  {stageLabel(stage)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={filters.serviceId || "all"}
            onValueChange={(value) => apply("serviceId", value)}
          >
            <SelectTrigger className="w-44" aria-label={concept}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("allTypes")}</SelectItem>
              {typeKeys.map((type) => (
                <SelectItem key={type} value={type}>
                  {typeLabel(type)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {viewerIsAdmin ? (
            <Select value={filters.owner || "all"} onValueChange={(value) => apply("owner", value)}>
              <SelectTrigger className="w-44" aria-label={t("owner")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allOwners")}</SelectItem>
                <SelectItem value="unassigned">{t("unassigned")}</SelectItem>
                {owners.map((owner) => (
                  <SelectItem key={owner.id} value={owner.id}>
                    {owner.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
      </div>

      {counts ? (
        <div className="grid gap-4 md:grid-cols-3">
          <CountCard
            title={concept}
            items={typeKeys.map((type) => ({
              label: typeLabel(type),
              count: counts.serviceId[type] ?? 0,
            }))}
          />
          <CountCard
            title={t("byLanguage")}
            items={[
              { label: t("languageEnglish"), count: counts.locale.en },
              { label: t("languageArabic"), count: counts.locale.ar },
            ]}
          />
          <CountCard
            title={t("byStage")}
            items={INBOX_STAGES.map((stage) => ({
              label: stageLabel(stage),
              count: counts.stage[stage],
            }))}
          />
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("reference")}</TableHead>
              <TableHead>{t("project")}</TableHead>
              <TableHead>{t("contact")}</TableHead>
              <TableHead>{concept}</TableHead>
              <TableHead>{t("language")}</TableHead>
              <TableHead>{t("stage")}</TableHead>
              <TableHead>{t("received")}</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-muted-foreground">
                  {t("empty")}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.publicReference}</TableCell>
                  <TableCell>{row.projectName || t("unnamed")}</TableCell>
                  <TableCell>
                    <div className="grid">
                      <span>{row.contactName || t("unnamed")}</span>
                      <span className="text-xs text-muted-foreground">{row.contactEmail}</span>
                    </div>
                  </TableCell>
                  <TableCell>{typeLabel(row.serviceId)}</TableCell>
                  <TableCell>{row.locale === "ar" ? t("languageArabic") : t("languageEnglish")}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{stageLabel(row.stage)}</Badge>
                  </TableCell>
                  <TableCell>{formatDate(row.createdAt)}</TableCell>
                  <TableCell className="text-end">
                    <Button variant="outline" size="sm" asChild>
                      <Link href={`/staff/projects/${row.id}`}>{t("view")}</Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Dialog open={linksOpen} onOpenChange={setLinksOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("liveLinksTitle")}</DialogTitle>
            <DialogDescription>{t("liveLinksDescription")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid gap-2">
              <p className="text-xs font-medium text-muted-foreground">{t("generalQuestionnaireLink")}</p>
              {publicLinks.generalUrl ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border bg-muted/30 p-3">
                  <span className="min-w-0 truncate font-mono text-xs" dir="ltr">
                    {publicLinks.generalUrl}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="shrink-0"
                    onClick={() => void copyUrl("general", publicLinks.generalUrl!)}
                  >
                    {copiedKey === "general" ? (
                      <>
                        <Check className="size-3.5 inline-start" />
                        {t("liveLinkCopied")}
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5 inline-start" />
                        {t("copyLiveLink")}
                      </>
                    )}
                  </Button>
                </div>
              ) : null}
            </div>

            <div className="grid gap-2">
              <p className="text-xs font-medium text-muted-foreground">{t("directServiceLinks")}</p>
              {activeServiceLinks.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("liveLinkUnavailable")}</p>
              ) : (
                <ul className="grid gap-2">
                  {activeServiceLinks.map((service) => (
                    <li
                      key={service.serviceId}
                      className="flex items-center justify-between gap-3 rounded-lg border bg-card p-3"
                    >
                      <div className="min-w-0 grid gap-0.5">
                        <span className="truncate font-medium">
                          {service.label[locale] || service.label.en}
                        </span>
                        <span className="truncate font-mono text-xs text-muted-foreground" dir="ltr">
                          {service.url}
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="shrink-0"
                        onClick={() => void copyUrl(service.serviceId, service.url!)}
                      >
                        {copiedKey === service.serviceId ? (
                          <>
                            <Check className="size-3.5 inline-start" />
                            {t("liveLinkCopied")}
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5 inline-start" />
                            {t("copyLiveLink")}
                          </>
                        )}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
