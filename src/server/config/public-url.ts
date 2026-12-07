const FALLBACK_PUBLIC_URL = "http://localhost:3000";

function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "localhost" ||
    lower.endsWith(".localhost") ||
    lower === "127.0.0.1" ||
    lower.startsWith("127.") ||
    lower === "::1" ||
    lower === "[::1]" ||
    lower === "0.0.0.0"
  );
}

function normalizeBaseUrl(
  raw: string,
  options: { requireHttps: boolean; rejectLocal: boolean },
): string | null {
  try {
    const url = new URL(raw);
    if (options.requireHttps) {
      if (url.protocol !== "https:") return null;
    } else if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (!url.hostname) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    if (options.rejectLocal && isLocalHostname(url.hostname)) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function requireProductionPublicAppUrl(): string {
  const configured = process.env.PUBLIC_APP_URL?.trim();
  if (!configured) {
    throw new Error("PUBLIC_APP_URL must be configured as a valid HTTPS public URL in production.");
  }
  const valid = normalizeBaseUrl(configured, {
    requireHttps: true,
    rejectLocal: true,
  });
  if (!valid) {
    throw new Error(
      "PUBLIC_APP_URL must be a valid HTTPS public URL (without localhost, credentials, query strings, or hash fragments) in production.",
    );
  }
  return valid;
}

export function publicBaseUrl(): string {
  if (isProduction()) {
    return requireProductionPublicAppUrl();
  }

  const configured = process.env.PUBLIC_APP_URL?.trim();
  if (configured) {
    const valid = normalizeBaseUrl(configured, {
      requireHttps: false,
      rejectLocal: false,
    });
    if (valid) return valid;
  }

  const authUrl = process.env.BETTER_AUTH_URL?.trim();
  if (authUrl) {
    const valid = normalizeBaseUrl(authUrl, {
      requireHttps: false,
      rejectLocal: false,
    });
    if (valid) return valid;
  }

  return FALLBACK_PUBLIC_URL;
}

export function explicitPublicAppUrl(): string | null {
  if (isProduction()) {
    return requireProductionPublicAppUrl();
  }

  const configured = process.env.PUBLIC_APP_URL?.trim();
  if (!configured) return null;
  return normalizeBaseUrl(configured, {
    requireHttps: false,
    rejectLocal: false,
  });
}

export function buildServiceLiveUrl(
  slug: string,
  baseUrl: string = publicBaseUrl(),
  locale: "en" | "ar" = "en",
): string {
  const prefix = locale === "ar" ? "/ar" : "";
  return `${baseUrl}${prefix}/s/${encodeURIComponent(slug)}`;
}

