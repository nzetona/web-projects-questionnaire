"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Check, Copy, Link2, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
  stageBadgeVariant,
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

function CountGroup({ title, items }: { title: string; items: { label: string; count: number }[] }) {
  return (
    <section className="min-w-0">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h2>
      <ul className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        {items.map((item) => (
          <li key={item.label} className="flex items-baseline gap-1.5 text-sm">
            <span className="text-muted-foreground">{item.label}</span>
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
  owners: { id: string; name: string; deactivated?: boolean }[];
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
  const [prevFiltersQ, setPrevFiltersQ] = useState(filters.q || "");
  const [query, setQuery] = useState(filters.q || "");
  const [isPending, startTransition] = useTransition();
  const requestSeq = useRef(0);

  if (prevFiltersQ !== (filters.q || "")) {
    setPrevFiltersQ(filters.q || "");
    setQuery(filters.q || "");
  }

  useEffect(() => {
    const currentQ = searchParams.get("q") ?? "";
    if (query === currentQ) return;

    const timeout = window.setTimeout(() => {
      const thisReq = ++requestSeq.current;
      const next = new URLSearchParams(searchParams.toString());
      const trimmed = query.trim();
      if (trimmed) next.set("q", trimmed);
      else next.delete("q");
      const target = next.toString() ? `/staff?${next.toString()}` : "/staff";
      startTransition(() => {
        if (thisReq === requestSeq.current) {
          router.replace(target, { scroll: false });
        }
      });
    }, 300);

    return () => window.clearTimeout(timeout);
  }, [query, router, searchParams]);

  function handleClearSearch() {
    setQuery("");
    setPrevFiltersQ("");
    const thisReq = ++requestSeq.current;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("q");
    const target = next.toString() ? `/staff?${next.toString()}` : "/staff";
    startTransition(() => {
      if (thisReq === requestSeq.current) {
        router.replace(target, { scroll: false });
      }
    });
  }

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
    const currentQ = query.trim();
    if (currentQ) next.set("q", currentQ);
    else next.delete("q");
    if (!value || value === "all") next.delete(key);
    else next.set(key, value);
    const target = next.toString() ? `/staff?${next.toString()}` : "/staff";
    const thisReq = ++requestSeq.current;
    startTransition(() => {
      if (thisReq === requestSeq.current) {
        router.replace(target, { scroll: false });
      }
    });
  }

  function formatDay(value: string) {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeZone: "Asia/Dubai",
    }).format(new Date(value));
  }

  function formatTime(value: string) {
    return new Intl.DateTimeFormat(undefined, {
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid gap-1">
          <h1 className="text-xl font-bold tracking-tight lg:text-2xl">{t("inbox")}</h1>
          <p className="text-sm text-muted-foreground">
            {viewerIsAdmin ? t("inboxLead") : t("inboxOwn")}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!publicLinks.hasPublishedQuestionnaire}
          onClick={() => setLinksOpen(true)}
        >
          <Link2 className="size-4" data-icon="inline-start" />
          {t("liveLinksButton")}
        </Button>
      </div>

      {counts ? (
        <div className="grid gap-x-6 gap-y-3 rounded-xl border bg-card px-4 py-3 shadow-sm md:grid-cols-3">
          <CountGroup
            title={concept}
            items={typeKeys.map((type) => ({
              label: typeLabel(type),
              count: counts.serviceId[type] ?? 0,
            }))}
          />
          <CountGroup
            title={t("byLanguage")}
            items={[
              { label: t("languageEnglish"), count: counts.locale.en },
              { label: t("languageArabic"), count: counts.locale.ar },
            ]}
          />
          <CountGroup
            title={t("byStage")}
            items={INBOX_STAGES.map((stage) => ({
              label: stageLabel(stage),
              count: counts.stage[stage],
            }))}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-md sm:flex-1">
          <label htmlFor="inbox-search" className="sr-only">
            {t("searchInbox")}
          </label>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="inbox-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchInboxPlaceholder")}
            aria-label={t("searchInbox")}
            className="ps-8 pe-8"
          />
          {query ? (
            <button
              type="button"
              onClick={handleClearSearch}
              className="absolute end-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={t("clearSearch")}
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={filters.stage || "all"} onValueChange={(value) => apply("stage", value)}>
            <SelectTrigger className="w-full sm:w-44" aria-label={t("stage")}>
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
            <SelectTrigger className="w-full sm:w-44" aria-label={concept}>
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
              <SelectTrigger className="w-full sm:w-44" aria-label={t("owner")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("allOwners")}</SelectItem>
                <SelectItem value="unassigned">{t("unassigned")}</SelectItem>
                {owners.map((owner) => (
                  <SelectItem key={owner.id} value={owner.id}>
                    {owner.deactivated
                      ? `${owner.name} (${t("statusDeactivated")})`
                      : owner.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
      </div>

      <div className={`overflow-hidden rounded-xl border bg-card shadow-sm transition-opacity duration-150 ${isPending ? "opacity-60" : "opacity-100"}`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("project")}</TableHead>
              <TableHead>{t("contact")}</TableHead>
              <TableHead className="hidden lg:table-cell">{concept}</TableHead>
              <TableHead>{t("stage")}</TableHead>
              <TableHead>{t("received")}</TableHead>
              <TableHead className="w-px pe-4">
                <span className="sr-only">{t("actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="py-12 text-center text-muted-foreground">
                  {filters.q ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-4">
                      <p className="text-sm font-medium text-foreground">
                        {t("noSearchResults", { query: filters.q })}
                      </p>
                      <p className="max-w-sm text-xs text-muted-foreground">
                        {t("noSearchResultsHint")}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleClearSearch}
                        className="mt-2"
                      >
                        {t("clearSearch")}
                      </Button>
                    </div>
                  ) : (
                    t("empty")
                  )}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    <div className="grid max-w-[200px] gap-0.5 sm:max-w-[260px] xl:max-w-[340px]">
                      <span
                        className="truncate font-medium"
                        title={row.projectName || row.contactName || t("unnamed")}
                      >
                        {row.projectName || row.contactName || t("unnamed")}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="font-mono text-xs tabular-nums text-muted-foreground" dir="ltr">
                          {row.publicReference}
                        </span>
                        <Badge
                          variant="outline"
                          className="px-1.5 py-0 text-[10px]"
                          title={row.locale === "ar" ? t("languageArabic") : t("languageEnglish")}
                        >
                          <span aria-hidden="true">{row.locale === "ar" ? "AR" : "EN"}</span>
                          <span className="sr-only">
                            {t("language")}: {row.locale === "ar" ? t("languageArabic") : t("languageEnglish")}
                          </span>
                        </Badge>
                      </span>
                      <span
                        className="truncate text-xs text-muted-foreground lg:hidden"
                        title={typeLabel(row.serviceId)}
                      >
                        {typeLabel(row.serviceId)}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="grid max-w-[180px] xl:max-w-[240px]">
                      <span className="truncate" title={row.contactName || t("unnamed")}>{row.contactName || t("unnamed")}</span>
                      <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]" dir="ltr">{row.contactEmail}</span>
                    </div>
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <span
                      className="block max-w-[180px] truncate xl:max-w-[240px]"
                      title={typeLabel(row.serviceId)}
                    >
                      {typeLabel(row.serviceId)}
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={stageBadgeVariant(row.stage)}>{stageLabel(row.stage)}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <div className="grid">
                      <span className="tabular-nums">{formatDay(row.createdAt)}</span>
                      <span className="text-xs tabular-nums text-muted-foreground">{formatTime(row.createdAt)}</span>
                    </div>
                  </TableCell>
                  <TableCell className="w-px whitespace-nowrap pe-4 text-end">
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
                  <span className="min-w-0 font-mono text-xs [overflow-wrap:anywhere]" dir="ltr">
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
                        <Check className="size-3.5" data-icon="inline-start" />
                        {t("liveLinkCopied")}
                      </>
                    ) : (
                      <>
                        <Copy className="size-3.5" data-icon="inline-start" />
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
                        <span className="min-w-0 font-mono text-xs text-muted-foreground [overflow-wrap:anywhere]" dir="ltr">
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
                            <Check className="size-3.5" data-icon="inline-start" />
                            {t("liveLinkCopied")}
                          </>
                        ) : (
                          <>
                            <Copy className="size-3.5" data-icon="inline-start" />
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
