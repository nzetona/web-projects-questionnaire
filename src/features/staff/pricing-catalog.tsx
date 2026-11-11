"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { MoreHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { catalogPriceSummary, type CatalogPriceSummary, type CatalogRuleReference } from "@/features/estimates/catalog-display";
import { formatAed } from "@/features/estimates/money";
import type { CatalogSnapshot } from "@/features/estimates/suggest";
import type { Localized } from "@/features/questionnaire/types";
import { OptionSelect } from "@/features/staff/option-select";
import { RecordTable, pageSlice } from "@/features/staff/questionnaire-table";

type Draft = CatalogSnapshot;
type Section = "details" | "pricing" | "settings";

const rowClass = "group h-14";
const cellClass = "py-2 whitespace-normal";

function blank(): Draft {
  return {
    id: "",
    revision: 0,
    internalName: "",
    description: { en: "", ar: "" },
    serviceIds: [],
    active: true,
    archived: false,
    pricingMethod: "fixed",
    defaultHours: null,
    hourlyRateOverride: null,
    fixedAmount: null,
    billingFrequency: "once",
    billingParty: "effective",
    showOnProposal: true,
    internalNotes: null,
  };
}

function copy(value: Localized, locale: "en" | "ar") {
  return value[locale] || value.en;
}

function itemBody(input: Draft) {
  return {
    internalName: input.internalName,
    descriptionEn: input.description.en,
    descriptionAr: input.description.ar,
    serviceIds: input.serviceIds,
    active: input.active,
    showOnProposal: input.showOnProposal,
    pricingMethod: input.pricingMethod,
    billingFrequency: input.billingFrequency,
    billingParty: input.billingParty,
    defaultHours: input.pricingMethod === "hourly" ? input.defaultHours : null,
    hourlyRateOverride: input.pricingMethod === "hourly" && input.hourlyRateOverride?.trim() ? input.hourlyRateOverride : null,
    fixedAmount: input.pricingMethod === "fixed" ? input.fixedAmount : null,
    internalNotes: input.internalNotes?.trim() ? input.internalNotes : null,
  };
}

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-medium">
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </span>
      {children}
      {hint ? <span className="text-sm text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

function RowMenu({ children }: { children: ReactNode }) {
  const t = useTranslations("staff");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("rowActions")}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PricingCatalog({
  hourlyRate,
  items,
  services,
  rules,
}: {
  hourlyRate: string | null;
  items: CatalogSnapshot[];
  services: { id: string; label: Localized }[];
  rules: CatalogRuleReference[];
}) {
  const t = useTranslations("staff");
  const locale = useLocale() === "ar" ? "ar" : "en";
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [serviceId, setServiceId] = useState("all");
  const [status, setStatus] = useState("default");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [rate, setRate] = useState(hourlyRate ?? "");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [section, setSection] = useState<Section>("details");
  const [inspect, setInspect] = useState<CatalogSnapshot | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<CatalogSnapshot | null>(null);
  const [archiveImpact, setArchiveImpact] = useState<{
    loading: boolean;
    canArchive?: boolean;
    liveRules?: { ruleId: string; serviceId: string; questionId: string }[];
    draftRules?: { ruleId: string; serviceId: string; questionId: string }[];
    estimateCount?: number;
    error?: string;
  }>({ loading: false });
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [rateNotice, setRateNotice] = useState("");

  const rulesByItem = useMemo(() => {
    const grouped = new Map<string, CatalogRuleReference[]>();
    for (const rule of rules) {
      const list = grouped.get(rule.catalogItemId) ?? [];
      list.push(rule);
      grouped.set(rule.catalogItemId, list);
    }
    return grouped;
  }, [rules]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      const matchesQuery = !needle || [item.internalName, item.description.en, item.description.ar].join(" ").toLowerCase().includes(needle);
      const matchesService = serviceId === "all" || item.serviceIds.includes(serviceId);
      const matchesStatus =
        status === "all"
          ? true
          : status === "active"
            ? item.active && !item.archived
            : status === "inactive"
              ? !item.active && !item.archived
              : status === "archived"
                ? item.archived
                : !item.archived;
      return matchesQuery && matchesService && matchesStatus;
    });
  }, [items, query, serviceId, status]);
  const visible = pageSlice(filtered, page, pageSize);

  function serviceName(id: string) {
    const service = services.find((item) => item.id === id);
    return service ? copy(service.label, locale) : id;
  }

  function ruleCountLabel(count: number) {
    return count === 1 ? t("catalogRuleOne") : t("catalogRuleMany", { count });
  }

  function openCreate() {
    setSection("details");
    setNotice("");
    setDraft(blank());
  }

  function openEdit(item: CatalogSnapshot) {
    setSection("details");
    setNotice("");
    setDraft(item);
  }

  async function saveRate() {
    setPending(true);
    setRateNotice("");
    const response = await fetch("/api/staff/pricing/settings", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hourlyRate: rate }),
    });
    setPending(false);
    if (!response.ok) {
      setRateNotice(t("saveFailed"));
      return;
    }
    const body = (await response.json()) as { hourlyRate: string | null };
    setRate(body.hourlyRate ?? "");
    setRateNotice(t("rateSaved"));
    router.refresh();
  }

  async function saveItem() {
    if (!draft) return;
    if (!draft.internalName.trim() || !draft.description.en.trim() || !draft.description.ar.trim() || draft.serviceIds.length === 0) {
      setSection("details");
      setNotice(t("catalogRequired"));
      return;
    }
    if (draft.pricingMethod === "hourly" && draft.hourlyRateOverride !== null && !draft.hourlyRateOverride.trim()) {
      setSection("pricing");
      setNotice(t("catalogCustomRateRequired"));
      return;
    }
    setPending(true);
    setNotice("");
    const response = await fetch(draft.id ? `/api/staff/pricing/${draft.id}` : "/api/staff/pricing", {
      method: draft.id ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(itemBody(draft)),
    });
    setPending(false);
    if (!response.ok) {
      setNotice(t("saveFailed"));
      return;
    }
    setDraft(null);
    router.refresh();
  }

  async function duplicate(id: string) {
    setPending(true);
    await fetch(`/api/staff/pricing/${id}/duplicate`, { method: "POST" });
    setPending(false);
    router.refresh();
  }

  async function setActive(item: CatalogSnapshot, active: boolean) {
    setPending(true);
    await fetch(`/api/staff/pricing/${item.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(itemBody({ ...item, active })),
    });
    setPending(false);
    router.refresh();
  }

  async function openArchive(item: CatalogSnapshot) {
    setArchiveTarget(item);
    setArchiveImpact({ loading: true });
    try {
      const res = await fetch(`/api/staff/pricing/${item.id}/impact`);
      if (!res.ok) {
        setArchiveImpact({ loading: false, error: t("impactLoadFailed") });
        return;
      }
      const data = await res.json();
      setArchiveImpact({
        loading: false,
        canArchive: data.canArchive,
        liveRules: data.liveRules,
        draftRules: data.draftRules,
        estimateCount: data.estimateCount,
      });
    } catch {
      setArchiveImpact({ loading: false, error: t("impactLoadFailed") });
    }
  }

  async function confirmArchive() {
    if (!archiveTarget) return;
    setPending(true);
    try {
      const res = await fetch(`/api/staff/pricing/${archiveTarget.id}/archive`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: archiveTarget.revision }),
      });
      setPending(false);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.reason === "stale_revision") {
          setArchiveImpact((curr) => ({ ...curr, error: t("staleRevisionError") }));
        } else if (data?.reason === "referenced_by_rules") {
          setArchiveImpact((curr) => ({
            ...curr,
            canArchive: false,
            liveRules: data.liveRules ?? curr.liveRules,
            draftRules: data.draftRules ?? curr.draftRules,
            error: t("archiveImpactBlocked"),
          }));
        } else if (data?.reason === "item_active") {
          setArchiveImpact((curr) => ({ ...curr, error: t("archiveItemActiveError") }));
        } else {
          setArchiveImpact((curr) => ({ ...curr, error: t("saveFailed") }));
        }
        return;
      }
      setArchiveTarget(null);
      setNotice(t("archiveCatalogSuccess"));
      router.refresh();
    } catch {
      setPending(false);
      setArchiveImpact((curr) => ({ ...curr, error: t("saveFailed") }));
    }
  }

  async function restoreItem(item: CatalogSnapshot) {
    setPending(true);
    setNotice("");
    try {
      const res = await fetch(`/api/staff/pricing/${item.id}/restore`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedRevision: item.revision }),
      });
      setPending(false);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.reason === "stale_revision") {
          setNotice(t("staleRevisionError"));
        } else {
          setNotice(t("saveFailed"));
        }
        return;
      }
      setNotice(t("restoreCatalogSuccess"));
      router.refresh();
    } catch {
      setPending(false);
      setNotice(t("saveFailed"));
    }
  }

  const summary = draft ? catalogPriceSummary(draft, hourlyRate) : null;
  const inspectedRules = inspect ? (rulesByItem.get(inspect.id) ?? []) : [];

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("pricingCatalog")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("pricingCatalogHelp")}</p>
        <p className="text-sm text-muted-foreground">{t("catalogNotConnected")}</p>
      </div>
      <div className="rounded-xl border p-4">
        <p className="text-sm font-medium">{t("defaultHourlyRate")}</p>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">{t("defaultHourlyRateHelp")}</p>
        <div className="mt-3 flex items-center gap-2">
          <Input
            className="w-28"
            aria-label={t("defaultHourlyRate")}
            value={rate}
            inputMode="decimal"
            onChange={(event) => {
              setRate(event.target.value);
              setRateNotice("");
            }}
          />
          <Button onClick={saveRate} disabled={pending}>{t("save")}</Button>
        </div>
        {rateNotice ? <p className="mt-2 text-sm" role="status">{rateNotice}</p> : null}
        {!hourlyRate ? <p className="mt-2 text-sm text-muted-foreground">{t("rateMissing")}</p> : null}
      </div>
      <div className="flex justify-end">
        <Button onClick={openCreate}>{t("addCatalogItem")}</Button>
      </div>
      <RecordTable
        page={page}
        pageSize={pageSize}
        total={filtered.length}
        onPage={setPage}
        onPageSize={(size) => {
          setPageSize(size);
          setPage(1);
        }}
        filters={
          <>
            <Input
              className="h-8 max-w-56"
              value={query}
              placeholder={t("searchCatalog")}
              aria-label={t("searchCatalog")}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
            <OptionSelect
              label={t("allServices")}
              value={serviceId}
              onValueChange={(value) => {
                setServiceId(value);
                setPage(1);
              }}
              options={[{ value: "all", label: t("allServices") }, ...services.map((service) => ({ value: service.id, label: copy(service.label, locale) }))]}
            />
            <OptionSelect
              label={t("allStatuses")}
              value={status}
              onValueChange={(value) => {
                setStatus(value);
                setPage(1);
              }}
              options={[
                { value: "default", label: t("allActiveInactive") },
                { value: "active", label: t("active") },
                { value: "inactive", label: t("inactive") },
                { value: "archived", label: t("statusArchived") },
                { value: "all", label: t("allStatuses") },
              ]}
            />
          </>
        }
      >
        <Table className="min-w-[980px]">
          <TableHeader>
            <TableRow className="bg-muted/30 hover:bg-muted/30">
              <TableHead className="w-[24%]">{t("catalogColumnItem")}</TableHead>
              <TableHead>{t("catalogColumnServices")}</TableHead>
              <TableHead>{t("catalogColumnPricing")}</TableHead>
              <TableHead>{t("lineAmount")}</TableHead>
              <TableHead>{t("catalogColumnFrequency")}</TableHead>
              <TableHead>{t("status")}</TableHead>
              <TableHead className="sticky end-0 bg-muted">{t("actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((item) => {
              const price = catalogPriceSummary(item, hourlyRate);
              const itemRules = rulesByItem.get(item.id) ?? [];
              const liveRules = itemRules.filter((rule) => rule.scope === "live");
              return (
                <TableRow key={item.id} className={rowClass}>
                  <TableCell className={`w-[24%] ${cellClass}`}>
                    <p className="line-clamp-2 font-medium">{item.internalName}</p>
                    <p className="line-clamp-2 text-sm text-muted-foreground">{copy(item.description, locale)}</p>
                    <Button type="button" size="sm" variant="link" className="h-auto px-0" onClick={() => setInspect(item)}>
                      {ruleCountLabel(liveRules.length)}
                    </Button>
                  </TableCell>
                  <TableCell className={cellClass}>
                    <div className="flex flex-wrap gap-1">
                      {item.serviceIds.map((id) => (
                        <Badge key={id} variant="outline">{serviceName(id)}</Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell className={cellClass}>
                    <div className="grid gap-1">
                      <span>{item.pricingMethod === "hourly" ? t("pricingHourly") : t("pricingFixed")}</span>
                      {price.kind === "hourly" ? (
                        <Badge variant="secondary">{price.custom ? t("customRate") : t("defaultRate")}</Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  <TableCell className={cellClass}>
                    <PriceCell summary={price} />
                  </TableCell>
                  <TableCell className={cellClass}>{t(item.billingFrequency === "once" ? "frequencyOnce" : item.billingFrequency === "monthly" ? "frequencyMonthly" : "frequencyYearly")}</TableCell>
                  <TableCell className={cellClass}>
                    {item.archived ? (
                      <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-400">
                        {t("statusArchived")}
                      </Badge>
                    ) : (
                      <Badge variant={item.active ? "default" : "secondary"}>{item.active ? t("active") : t("inactive")}</Badge>
                    )}
                  </TableCell>
                  <TableCell className={`sticky end-0 bg-card group-hover:bg-muted/50 ${cellClass}`}>
                    <div className="flex items-center justify-end gap-1">
                      {item.archived ? (
                        <Button size="sm" variant="outline" disabled={pending} onClick={() => void restoreItem(item)}>
                          {t("restoreItem")}
                        </Button>
                      ) : (
                        <>
                          <Button size="sm" variant="outline" onClick={() => openEdit(item)}>{t("edit")}</Button>
                          <RowMenu>
                            <DropdownMenuItem disabled={pending} onSelect={() => duplicate(item.id)}>{t("duplicate")}</DropdownMenuItem>
                            <DropdownMenuItem disabled={pending} onSelect={() => setActive(item, !item.active)}>
                              {item.active ? t("deactivate") : t("activate")}
                            </DropdownMenuItem>
                            {!item.active ? (
                              <DropdownMenuItem disabled={pending} onSelect={() => void openArchive(item)}>
                                {t("archiveItem")}
                              </DropdownMenuItem>
                            ) : null}
                          </RowMenu>
                        </>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {filtered.length === 0 ? <p className="px-3 py-6 text-sm text-muted-foreground">{t("catalogEmpty")}</p> : null}
      </RecordTable>
      <Dialog open={draft !== null} onOpenChange={(open) => { if (!open) { setDraft(null); setNotice(""); } }}>
        <DialogContent className="sm:max-w-xl" persistent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("editCatalogItem") : t("addCatalogItem")}</DialogTitle>
            {draft?.id ? <p className="text-sm text-muted-foreground" dir="ltr">{t("catalogIdentity", { id: draft.id, revision: draft.revision })}</p> : null}
          </DialogHeader>
          {draft ? (
            <>
              <div className="flex flex-wrap gap-1" role="tablist">
                {(["details", "pricing", "settings"] as const).map((tab) => (
                  <Button key={tab} type="button" size="sm" variant={section === tab ? "default" : "outline"} role="tab" aria-selected={section === tab} onClick={() => setSection(tab)}>
                    {t(tab === "details" ? "detailsTab" : tab === "pricing" ? "pricingTab" : "settingsTab")}
                  </Button>
                ))}
              </div>
              <div className="grid max-h-[50vh] gap-3 overflow-y-auto pe-1">
                {section === "details" ? (
                  <>
                    <Field label={t("internalName")} required>
                      <Input value={draft.internalName} onChange={(event) => setDraft({ ...draft, internalName: event.target.value })} />
                    </Field>
                    <Field label={t("descriptionEnglish")} required>
                      <Textarea dir="ltr" rows={3} value={draft.description.en} onChange={(event) => setDraft({ ...draft, description: { ...draft.description, en: event.target.value } })} />
                    </Field>
                    <Field label={t("descriptionArabic")} required>
                      <Textarea dir="rtl" rows={3} value={draft.description.ar} onChange={(event) => setDraft({ ...draft, description: { ...draft.description, ar: event.target.value } })} />
                    </Field>
                    <fieldset className="grid gap-2">
                      <legend className="text-sm font-medium">{t("applicableServices")} <span className="text-destructive">*</span></legend>
                      {services.map((service) => (
                        <label key={service.id} className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={draft.serviceIds.includes(service.id)}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                serviceIds: event.target.checked ? [...draft.serviceIds, service.id] : draft.serviceIds.filter((id) => id !== service.id),
                              })
                            }
                          />
                          {copy(service.label, locale)}
                        </label>
                      ))}
                    </fieldset>
                    <p className="text-sm text-muted-foreground">{t("catalogNotConnected")}</p>
                  </>
                ) : null}
                {section === "pricing" ? (
                  <>
                    <Field label={t("pricingMethod")}>
                      <OptionSelect
                        label={t("pricingMethod")}
                        value={draft.pricingMethod}
                        onValueChange={(value) => setDraft({ ...draft, pricingMethod: value as Draft["pricingMethod"], hourlyRateOverride: null })}
                        options={[
                          { value: "fixed", label: t("pricingFixed") },
                          { value: "hourly", label: t("pricingHourly") },
                        ]}
                      />
                    </Field>
                    {draft.pricingMethod === "hourly" ? (
                      <>
                        <Field label={t("estimatedHours")}>
                          <Input value={draft.defaultHours ?? ""} inputMode="decimal" onChange={(event) => setDraft({ ...draft, defaultHours: event.target.value })} />
                        </Field>
                        <label className="flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={draft.hourlyRateOverride === null}
                            onChange={(event) => setDraft({ ...draft, hourlyRateOverride: event.target.checked ? null : "" })}
                          />
                          {t("useDefaultRate")}
                        </label>
                        {draft.hourlyRateOverride === null ? (
                          <p className="text-sm text-muted-foreground">{hourlyRate ? t("currentDefaultRate", { rate: formatAed(hourlyRate) }) : t("rateMissing")}</p>
                        ) : (
                          <Field label={t("customHourlyRate")}>
                            <Input value={draft.hourlyRateOverride} inputMode="decimal" onChange={(event) => setDraft({ ...draft, hourlyRateOverride: event.target.value })} />
                          </Field>
                        )}
                      </>
                    ) : (
                      <Field label={t("amountAed")}>
                        <Input value={draft.fixedAmount ?? ""} inputMode="decimal" onChange={(event) => setDraft({ ...draft, fixedAmount: event.target.value })} />
                      </Field>
                    )}
                    <PricePreview summary={summary} />
                    <p className="text-sm text-muted-foreground">{t("missingPriceHelp")}</p>
                    <Field label={t("billingFrequency")}>
                      <OptionSelect
                        label={t("billingFrequency")}
                        value={draft.billingFrequency}
                        onValueChange={(value) => setDraft({ ...draft, billingFrequency: value as Draft["billingFrequency"] })}
                        options={[
                          { value: "once", label: t("frequencyOnce") },
                          { value: "monthly", label: t("frequencyMonthly") },
                          { value: "yearly", label: t("frequencyYearly") },
                        ]}
                      />
                    </Field>
                    <Field label={t("billingParty")}>
                      <OptionSelect
                        label={t("billingParty")}
                        value={draft.billingParty}
                        onValueChange={(value) => setDraft({ ...draft, billingParty: value as Draft["billingParty"] })}
                        options={[
                          { value: "effective", label: t("partyEffective") },
                          { value: "provider", label: t("partyProvider") },
                        ]}
                      />
                    </Field>
                  </>
                ) : null}
                {section === "settings" ? (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4" checked={draft.showOnProposal} onChange={(event) => setDraft({ ...draft, showOnProposal: event.target.checked })} />
                      {t("showOnProposal")}
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} />
                      {t("active")}
                    </label>
                    <Field label={t("internalNotes")}>
                      <Textarea rows={4} value={draft.internalNotes ?? ""} onChange={(event) => setDraft({ ...draft, internalNotes: event.target.value })} />
                    </Field>
                  </>
                ) : null}
              </div>
            </>
          ) : null}
          {notice ? <p className="text-sm text-destructive" role="status">{notice}</p> : null}
          <DialogFooter className="gap-2 sm:justify-between">
            <div />
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => { setDraft(null); setNotice(""); }}>{t("cancel")}</Button>
              <Button onClick={saveItem} disabled={pending || !draft}>{draft?.id ? t("saveChanges") : t("addCatalogItem")}</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={archiveTarget !== null} onOpenChange={(open) => { if (!open) setArchiveTarget(null); }}>
        <DialogContent className="sm:max-w-lg" persistent>
          <DialogHeader>
            <DialogTitle>{t("archiveDialogTitle")}</DialogTitle>
            {archiveTarget ? (
              <p className="text-sm text-muted-foreground" dir="ltr">
                {archiveTarget.internalName} (ID {archiveTarget.id} · Rev {archiveTarget.revision})
              </p>
            ) : null}
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <p className="text-sm text-muted-foreground">{t("archiveDialogBody")}</p>
            {archiveImpact.loading ? (
              <p className="text-sm text-muted-foreground">{t("archiveImpactLoading")}</p>
            ) : (
              <div className="grid gap-3">
                <div className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">
                    {t("archiveImpactEstimateCount", { count: archiveImpact.estimateCount ?? 0 })}
                  </p>
                </div>
                {archiveImpact.liveRules && archiveImpact.liveRules.length > 0 ? (
                  <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                    <p className="font-medium">{t("archiveImpactLiveRules")}</p>
                    <ul className="mt-1 list-disc ps-5 space-y-1">
                      {archiveImpact.liveRules.map((r) => (
                        <li key={r.ruleId}>Question: {r.questionId} (Rule {r.ruleId.slice(0, 8)})</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {archiveImpact.draftRules && archiveImpact.draftRules.length > 0 ? (
                  <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">
                    <p className="font-medium">{t("archiveImpactDraftRules")}</p>
                    <ul className="mt-1 list-disc ps-5 space-y-1">
                      {archiveImpact.draftRules.map((r) => (
                        <li key={r.ruleId}>Question: {r.questionId} (Rule {r.ruleId.slice(0, 8)})</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {archiveImpact.canArchive ? (
                  <p className="text-xs text-muted-foreground">{t("archiveImpactNoRules")}</p>
                ) : null}
                {archiveImpact.error ? (
                  <p className="text-sm text-destructive" role="alert">{archiveImpact.error}</p>
                ) : null}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setArchiveTarget(null)}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={pending || archiveImpact.loading || !archiveImpact.canArchive}
              onClick={() => void confirmArchive()}
            >
              {t("confirmArchive")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={inspect !== null} onOpenChange={(open) => !open && setInspect(null)}>
        <DialogContent className="sm:max-w-xl" persistent>
          <DialogHeader>
            <DialogTitle>{t("catalogRulesTitle", { name: inspect?.internalName ?? "" })}</DialogTitle>
          </DialogHeader>
          <div className="grid max-h-[50vh] gap-4 overflow-y-auto">
            <RuleScope title={t("catalogScopeLive")} rules={inspectedRules.filter((rule) => rule.scope === "live")} empty={t("catalogRulesEmpty")} locale={locale} />
            <RuleScope title={t("catalogScopeDraft")} rules={inspectedRules.filter((rule) => rule.scope === "draft")} empty={t("catalogScopeDraftEmpty")} note={t("catalogScopeDraftNote")} locale={locale} />
            <RuleScope title={t("catalogScopeHistory")} rules={inspectedRules.filter((rule) => rule.scope === "history")} empty={t("catalogScopeHistoryEmpty")} locale={locale} />
          </div>
          <p className="text-sm text-muted-foreground">{t("catalogNotConnected")}</p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInspect(null)}>{t("cancel")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RuleScope({
  title,
  rules,
  empty,
  note,
  locale,
}: {
  title: string;
  rules: CatalogRuleReference[];
  empty: string;
  note?: string;
  locale: "en" | "ar";
}) {
  const t = useTranslations("staff");
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {rules.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : (
        <ul className="grid gap-2">
          {rules.map((rule) => (
            <li key={`${rule.scope}-${rule.versionNumber ?? "current"}-${rule.ruleId}`} className="rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                {rule.versionNumber ? <Badge variant="outline">{t("catalogVersion", { version: rule.versionNumber })}</Badge> : null}
                <span className="font-medium">{copy(rule.questionLabel, locale)}</span>
                <Badge variant="outline">{copy(rule.serviceLabel, locale)}</Badge>
                {rule.enabled ? null : <Badge variant="secondary">{t("inactive")}</Badge>}
              </div>
              <p className="mt-1 text-muted-foreground">{t(`operator_${rule.operator}`)}{rule.detail[locale] ? ` · ${copy(rule.detail, locale)}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
    </section>
  );
}

function PriceCell({ summary }: { summary: CatalogPriceSummary }) {
  const t = useTranslations("staff");
  if (summary.kind === "missing") return <Badge variant="destructive">{t("needsPricing")}</Badge>;
  if (summary.kind === "fixed") return <span>{summary.amount}</span>;
  return <span>{t("hourlySummary", { hours: summary.hours, rate: summary.rate, amount: summary.amount })}</span>;
}

function PricePreview({ summary }: { summary: CatalogPriceSummary | null }) {
  const t = useTranslations("staff");
  if (!summary) return null;
  const reason = summary.kind === "missing"
    ? t(summary.reason === "missing_hours" ? "missingHoursHelp" : summary.reason === "missing_rate" ? "missingRateHelp" : "missingAmountHelp")
    : "";
  return (
    <div className="rounded-lg border bg-muted/30 p-3 text-sm">
      <p className="font-medium">{t("calculatedPrice")}</p>
      <div className="mt-1">
        <PriceCell summary={summary} />
      </div>
      {reason ? <p className="mt-1 text-muted-foreground">{reason}</p> : null}
    </div>
  );
}
