import type { Localized } from "./types";

export const SERVICE_SLUG_MAX_LENGTH = 100;
export const SERVICE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export type ServiceSlugRecord = {
  slug: string;
  serviceId: string;
  isCurrent: boolean;
};

export type PublishedServiceLink = {
  serviceId: string;
  slug: string;
  active: boolean;
  label: Localized;
  url: string | null;
};

export type PublishedLinksSummary = {
  publicBaseUrl: string;
  hasPublishedQuestionnaire: boolean;
  generalUrl: string | null;
  serviceLabel: Localized;
  services: PublishedServiceLink[];
};

export type RestoreSlugConflict = {
  serviceId: string;
  serviceLabel: Localized;
  requestedSlug: string;
  reason: "invalid" | "reserved" | "duplicate";
  ownerServiceId: string | null;
  ownerServiceLabel: Localized | null;
  suggestedSlug: string;
};

export function normalizeServiceSlug(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SERVICE_SLUG_MAX_LENGTH)
    .replace(/-+$/g, "");
}

export function isValidServiceSlug(slug: unknown): slug is string {
  return (
    typeof slug === "string" &&
    slug.length >= 1 &&
    slug.length <= SERVICE_SLUG_MAX_LENGTH &&
    SERVICE_SLUG_PATTERN.test(slug)
  );
}

export function slugifyServiceName(englishName: string, reserved: Iterable<string> = []): string {
  const taken = new Set(Array.from(reserved, (item) => item.toLowerCase()));
  const base = normalizeServiceSlug(englishName) || "service";
  if (!taken.has(base)) return base;

  for (let suffix = 2; suffix < 10_000; suffix += 1) {
    const ending = `-${suffix}`;
    const clipped = base.slice(0, Math.max(1, SERVICE_SLUG_MAX_LENGTH - ending.length)).replace(/-+$/g, "") || "service";
    const candidate = `${clipped}${ending}`;
    if (!taken.has(candidate)) return candidate;
  }

  return `${base.slice(0, 64).replace(/-+$/g, "") || "service"}-${Date.now().toString(36)}`;
}

export type SlugServiceLike = {
  id: string;
  label: { en: string };
  order: number;
  slug?: string;
};

export function resolvedServiceSlugMap(
  services: readonly SlugServiceLike[],
  options?: {
    preferredByServiceId?: ReadonlyMap<string, string>;
    reserved?: Iterable<string>;
  },
): Map<string, string> {
  const sorted = [...services].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));
  const used = new Set(Array.from(options?.reserved ?? [], (item) => item.toLowerCase()));
  const resolved = new Map<string, string>();

  for (const service of sorted) {
    if (isValidServiceSlug(service.slug)) {
      resolved.set(service.id, service.slug);
      used.add(service.slug);
    }
  }

  for (const service of sorted) {
    if (resolved.has(service.id)) continue;
    const preferred = options?.preferredByServiceId?.get(service.id);
    if (isValidServiceSlug(preferred) && !used.has(preferred)) {
      resolved.set(service.id, preferred);
      used.add(preferred);
    }
  }

  for (const service of sorted) {
    if (resolved.has(service.id)) continue;
    const derived = slugifyServiceName(service.label.en, used);
    resolved.set(service.id, derived);
    used.add(derived);
  }

  return resolved;
}

/**
 * Populate slugs ONLY for services whose `slug` property is undefined (pre-slug JSON).
 * Never alters an explicit slug (including invalid edits typed in drafts).
 */
export function assignMissingServiceSlugs<T extends SlugServiceLike>(
  services: readonly T[],
  options?: {
    preferredByServiceId?: ReadonlyMap<string, string>;
    reserved?: Iterable<string>;
  },
): T[] {
  const resolved = resolvedServiceSlugMap(services, options);
  return services.map((service) => {
    if (service.slug !== undefined) return service;
    return { ...service, slug: resolved.get(service.id) ?? slugifyServiceName(service.label.en) };
  });
}
