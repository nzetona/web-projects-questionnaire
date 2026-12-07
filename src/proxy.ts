import { NextResponse, type NextRequest } from "next/server";
import { isValidServiceSlug } from "./features/questionnaire/slugs";
import { buildServiceLiveUrl, explicitPublicAppUrl } from "./server/config/public-url";
import { resolvePublicServiceSlug } from "./server/questionnaire/service-slugs";

export async function proxy(request: NextRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return NextResponse.next();
  }

  const pathname = request.nextUrl.pathname;
  const prefix = pathname.startsWith("/ar/s/") ? "/ar/s/" : "/s/";
  if (!pathname.startsWith(prefix)) {
    return NextResponse.next();
  }

  const isArabic = prefix === "/ar/s/";
  const rawSegment = pathname.slice(prefix.length);
  if (!rawSegment || rawSegment.includes("/")) {
    return NextResponse.next();
  }

  let slug: string;
  try {
    slug = decodeURIComponent(rawSegment);
  } catch {
    return NextResponse.next();
  }

  if (!isValidServiceSlug(slug)) {
    return NextResponse.next();
  }

  const resolved = await resolvePublicServiceSlug(slug);
  if (resolved.kind !== "redirect") {
    return NextResponse.next();
  }

  const locale = isArabic ? "ar" : "en";
  const base = explicitPublicAppUrl();
  const target = base
    ? new URL(buildServiceLiveUrl(resolved.targetSlug, base, locale))
    : new URL(`${isArabic ? "/ar" : ""}/s/${encodeURIComponent(resolved.targetSlug)}`, request.url);
  target.search = request.nextUrl.search;
  return NextResponse.redirect(target, {
    status: 308,
    headers: { "Cache-Control": "no-store" },
  });
}

export const config = {
  matcher: ["/s/:slug", "/ar/s/:slug"],
};

