"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FileText, Inbox, Tags, Users } from "lucide-react";
import { useTranslations, NextIntlClientProvider } from "next-intl";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DirectionProvider } from "@/components/ui/direction";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarInput,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import arForm from "@/messages/form/ar.json";
import enForm from "@/messages/form/en.json";
import arStaff from "@/messages/ar.json";
import enStaff from "@/messages/en.json";
import type { Locale } from "@/features/questionnaire/types";
import { authClient } from "./auth-client";
import { ThemeToggle } from "./theme";

const messages = {
  en: { ...enForm, ...enStaff },
  ar: { ...arForm, ...arStaff },
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => part[0] ?? "");
  return letters.join("").toUpperCase() || "?";
}

export function StaffShell({
  user,
  newInboxCount = 0,
  children,
}: {
  user: { name: string; email: string; role: string };
  newInboxCount?: number;
  children: ReactNode;
}) {
  const [locale, setLocale] = useState<Locale>("en");

  useEffect(() => {
    const root = document.documentElement;
    const previousLang = root.lang;
    const previousDir = root.dir;
    root.lang = locale;
    root.dir = locale === "ar" ? "rtl" : "ltr";
    return () => {
      root.lang = previousLang;
      root.dir = previousDir;
    };
  }, [locale]);

  return (
        <NextIntlClientProvider locale={locale} messages={messages[locale]} timeZone="Asia/Dubai">
      <DirectionProvider dir={locale === "ar" ? "rtl" : "ltr"}>
        <TooltipProvider>
          <SidebarProvider>
            <StaffFrame user={user} locale={locale} onLocaleChange={setLocale} initialNewInboxCount={newInboxCount}>
              {children}
            </StaffFrame>
          </SidebarProvider>
        </TooltipProvider>
      </DirectionProvider>
    </NextIntlClientProvider>
  );
}

function StaffFrame({
  user,
  locale,
  onLocaleChange,
  initialNewInboxCount,
  children,
}: {
  user: { name: string; email: string; role: string };
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
  initialNewInboxCount: number;
  children: ReactNode;
}) {
  const t = useTranslations("staff");
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const urlQuery = searchParams.get("q") ?? "";
  const [prevUrlQuery, setPrevUrlQuery] = useState(urlQuery);
  const [query, setQuery] = useState(urlQuery);
  if (prevUrlQuery !== urlQuery) {
    setPrevUrlQuery(urlQuery);
    setQuery(urlQuery);
  }
  const [inboxBaseline, setInboxBaseline] = useState(initialNewInboxCount);
  const [polledInboxCount, setPolledInboxCount] = useState<number | null>(null);
  if (inboxBaseline !== initialNewInboxCount) {
    setInboxBaseline(initialNewInboxCount);
    setPolledInboxCount(null);
  }
  const newInboxCount = polledInboxCount ?? initialNewInboxCount;
  const side = locale === "ar" ? "right" : "left";

  useEffect(() => {
    let cancelled = false;
    async function refreshNewCount() {
      try {
        const response = await fetch("/api/staff/inbox/new", { cache: "no-store" });
        if (!response.ok) return;
        const body: unknown = await response.json();
        const count =
          body && typeof body === "object" && typeof (body as { count?: unknown }).count === "number"
            ? (body as { count: number }).count
            : null;
        if (!cancelled && count !== null) setPolledInboxCount(count);
      } catch {
        // Keep the last known count if the poll fails.
      }
    }
    const handle = window.setInterval(refreshNewCount, 45_000);
    const onFocus = () => {
      void refreshNewCount();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(handle);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  function submitSearch() {
    const next = new URLSearchParams(searchParams.toString());
    if (query.trim()) next.set("q", query.trim());
    else next.delete("q");
    const text = next.toString();
    router.push(text ? `/staff?${text}` : "/staff");
  }

  async function signOut() {
    setPending(true);
    setSignOutError("");
    try {
      const result = await authClient.signOut();
      if (result && typeof result === "object" && "error" in result && result.error) {
        setSignOutError(t("saveFailed"));
        return;
      }
      router.push("/sign-in");
      router.refresh();
    } catch {
      setSignOutError(t("networkError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <Sidebar
        side={side}
        variant="inset"
        className={side === "right" ? "border-s-0 border-e" : undefined}
      >
        <SidebarHeader className="gap-3 p-3">
          <div className="px-1 text-sm font-semibold tracking-tight">Effective</div>
          <SidebarInput
            value={query}
            placeholder={t("search")}
            aria-label={t("search")}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                submitSearch();
              }
            }}
          />
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton isActive={pathname === "/staff" || pathname.startsWith("/staff/projects")} asChild>
                    <Link
                      href="/staff"
                      aria-current={pathname === "/staff" || pathname.startsWith("/staff/projects") ? "page" : undefined}
                    >
                      <Inbox />
                      <span>{t("inbox")}</span>
                    </Link>
                  </SidebarMenuButton>
                  {newInboxCount > 0 ? (
                    <SidebarMenuBadge
                      className="min-w-5 rounded-full bg-primary/15 px-1.5 text-[11px] font-semibold tabular-nums text-primary"
                      title={t("inboxNew", { count: String(newInboxCount) })}
                      aria-label={t("inboxNew", { count: String(newInboxCount) })}
                    >
                      {newInboxCount > 99 ? "99+" : newInboxCount}
                    </SidebarMenuBadge>
                  ) : null}
                </SidebarMenuItem>
                {user.role === "admin" ? (
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive={pathname.startsWith("/staff/questionnaire")} asChild>
                      <Link
                        href="/staff/questionnaire"
                        aria-current={pathname.startsWith("/staff/questionnaire") ? "page" : undefined}
                      >
                        <FileText />
                        <span>{t("questionnaire")}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ) : null}
                {user.role === "admin" ? (
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive={pathname.startsWith("/staff/users")} asChild>
                      <Link
                        href="/staff/users"
                        aria-current={pathname.startsWith("/staff/users") ? "page" : undefined}
                      >
                        <Users />
                        <span>{t("usersAccess")}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ) : null}
                {user.role === "admin" ? (
                  <SidebarMenuItem>
                    <SidebarMenuButton isActive={pathname.startsWith("/staff/pricing")} asChild>
                      <Link
                        href="/staff/pricing"
                        aria-current={pathname.startsWith("/staff/pricing") ? "page" : undefined}
                      >
                        <Tags />
                        <span>{t("pricingCatalog")}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ) : null}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <div className="flex gap-1 px-2">
            {(["en", "ar"] as const).map((item) => (
              <Button
                key={item}
                type="button"
                size="sm"
                variant={locale === item ? "default" : "outline"}
                aria-pressed={locale === item}
                onClick={() => onLocaleChange(item)}
              >
                {item === "en" ? t("languageEnglish") : t("languageArabic")}
              </Button>
            ))}
          </div>
          <SidebarMenu>
            <SidebarMenuItem>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuButton size="lg" className="h-auto py-2">
                    <Avatar size="sm">
                      <AvatarFallback>{initials(user.name)}</AvatarFallback>
                    </Avatar>
                    <span className="grid min-w-0 text-start leading-tight">
                      <span className="truncate font-medium">{user.name}</span>
                      <span className="min-w-0 truncate text-xs text-muted-foreground [overflow-wrap:anywhere]" dir="ltr">{user.email}</span>
                    </span>
                  </SidebarMenuButton>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start">
                  <DropdownMenuItem onSelect={() => router.push("/staff/account")}>
                    {t("myAccount")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={pending} onSelect={signOut}>
                    {t("signOut")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="scroll-pt-16">
        <header className="sticky top-0 z-50 flex h-14 shrink-0 items-center gap-2 border-b bg-background/90 px-4 backdrop-blur-md md:rounded-t-xl">
          <SidebarTrigger />
          <div className="ms-auto flex items-center gap-2">
            <ThemeToggle />
          </div>
        </header>
        <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col p-6">
          {signOutError ? (
            <p className="mb-4 text-sm text-destructive" role="alert">
              {signOutError}
            </p>
          ) : null}
          {children}
        </div>
      </SidebarInset>
    </>
  );
}
