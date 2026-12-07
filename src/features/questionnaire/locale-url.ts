import type { Locale } from "./types";

export function localeFromPathname(pathname: string): Locale | null {
  if (pathname === "/ar" || pathname.startsWith("/ar/")) return "ar";
  if (pathname === "/" || pathname.startsWith("/s/")) return "en";
  return null;
}

export function localizePublicPathname(pathname: string, locale: Locale): string {
  const basePath =
    pathname === "/ar" ? "/" : pathname.startsWith("/ar/") ? pathname.slice(3) : pathname;
  if (basePath !== "/" && !basePath.startsWith("/s/")) return pathname;
  if (locale === "en") return basePath;
  return basePath === "/" ? "/ar" : `/ar${basePath}`;
}

export function syncPublicLocaleUrl(locale: Locale): void {
  if (typeof window === "undefined") return;
  const nextPathname = localizePublicPathname(window.location.pathname, locale);
  if (nextPathname === window.location.pathname) return;
  window.history.replaceState(
    window.history.state,
    "",
    `${nextPathname}${window.location.search}${window.location.hash}`,
  );
}
