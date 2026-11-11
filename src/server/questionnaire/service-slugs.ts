import { eq, inArray } from "drizzle-orm";
import { PublishError, validateDefinition } from "../../features/questionnaire/publish.ts";
import {
  isValidServiceSlug,
  resolvedServiceSlugMap,
  type PublishedLinksSummary,
  type PublishedServiceLink,
  type ServiceSlugRecord,
} from "../../features/questionnaire/slugs.ts";
import type { Definition } from "../../features/questionnaire/types.ts";
import {
  adaptToV2,
  defaultServiceLabel,
  isQuestionnaireV2,
  parseQuestionnaireV2,
  projectToRuntime,
  type QuestionnaireV2,
  type ServiceDefinition,
} from "../../features/questionnaire/v2.ts";
import { buildServiceLiveUrl, publicBaseUrl } from "../config/public-url.ts";
import { db } from "../db/index.ts";
import { questionnairePublication, questionnaireVersion, serviceSlug } from "../db/schema.ts";

export type {
  PublishedLinksSummary,
  PublishedServiceLink,
  ServiceSlugRecord,
};

export type PublicServiceResolution =
  | {
      kind: "active";
      versionId: string;
      service: ServiceDefinition;
      canonicalSlug: string;
      definition: Definition;
    }
  | {
      kind: "redirect";
      serviceId: string;
      targetSlug: string;
    }
  | {
      kind: "inactive";
      serviceId: string;
    }
  | {
      kind: "unavailable";
    };

function jsonValue(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function runtimeFromStored(value: unknown): Definition {
  const parsed = jsonValue(value);
  if (isQuestionnaireV2(parsed)) return projectToRuntime(parseQuestionnaireV2(parsed));
  return validateDefinition(parsed);
}

type TxClient = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SelectClient = Pick<typeof db, "select">;

export async function readCurrentPublicationRow(client: SelectClient = db) {
  const [row] = await client
    .select({
      versionId: questionnaireVersion.id,
      versionNumber: questionnaireVersion.versionNumber,
      definition: questionnaireVersion.definition,
    })
    .from(questionnairePublication)
    .innerJoin(questionnaireVersion, eq(questionnaireVersion.id, questionnairePublication.versionId))
    .where(eq(questionnairePublication.id, "current"))
    .limit(1);
  return row ?? null;
}

export async function listServiceSlugRecords(client: SelectClient = db): Promise<ServiceSlugRecord[]> {
  return client
    .select({
      slug: serviceSlug.slug,
      serviceId: serviceSlug.serviceId,
      isCurrent: serviceSlug.isCurrent,
    })
    .from(serviceSlug);
}

export async function syncPublishedServiceSlugs(
  tx: TxClient,
  definition: QuestionnaireV2,
  now: Date,
): Promise<Map<string, string>> {
  const targetMap = resolvedServiceSlugMap(definition.services);
  for (const service of definition.services) {
    const slug = targetMap.get(service.id);
    if (!isValidServiceSlug(slug)) {
      throw new PublishError([`Service "${service.label.en || service.id}" needs a valid URL slug.`]);
    }
  }

  const existingRows = await tx.select().from(serviceSlug).for("update");
  const bySlug = new Map(existingRows.map((row) => [row.slug, row]));

  for (const [serviceId, targetSlug] of targetMap) {
    const existing = bySlug.get(targetSlug);
    if (existing && existing.serviceId !== serviceId) {
      throw new PublishError([`URL slug "${targetSlug}" is already reserved by another service.`]);
    }
  }

  for (const row of existingRows) {
    if (!row.isCurrent) continue;
    const expectedSlug = targetMap.get(row.serviceId);
    if (expectedSlug !== row.slug) {
      await tx
        .update(serviceSlug)
        .set({ isCurrent: false, updatedAt: now })
        .where(eq(serviceSlug.slug, row.slug));
    }
  }

  for (const [serviceId, targetSlug] of targetMap) {
    const existing = bySlug.get(targetSlug);
    if (!existing) {
      await tx.insert(serviceSlug).values({
        slug: targetSlug,
        serviceId,
        isCurrent: true,
        createdAt: now,
        updatedAt: now,
      });
    } else if (!existing.isCurrent) {
      await tx
        .update(serviceSlug)
        .set({ isCurrent: true, updatedAt: now })
        .where(eq(serviceSlug.slug, targetSlug));
    }
  }

  return targetMap;
}

export async function ensureLiveSlugsRegisteredTx(tx: TxClient): Promise<void> {
  const quickPub = await readCurrentPublicationRow(tx);
  if (!quickPub) return;
  const quickV2 = adaptToV2(jsonValue(quickPub.definition));
  const quickSlugs = await listServiceSlugRecords(tx);
  const quickCurrent = new Set(quickSlugs.filter((entry) => entry.isCurrent).map((entry) => entry.serviceId));
  if (!quickV2.services.some((service) => !quickCurrent.has(service.id))) {
    return;
  }

  const [pub] = await tx
    .select({ versionId: questionnairePublication.versionId })
    .from(questionnairePublication)
    .where(eq(questionnairePublication.id, "current"))
    .for("update")
    .limit(1);
  if (!pub) return;

  const [lockedVersion] = await tx
    .select({ definition: questionnaireVersion.definition })
    .from(questionnaireVersion)
    .where(eq(questionnaireVersion.id, pub.versionId))
    .limit(1);
  if (!lockedVersion) return;

  const lockedV2 = adaptToV2(jsonValue(lockedVersion.definition));
  const lockedSlugs = await tx.select().from(serviceSlug).for("update");
  const lockedCurrent = new Set<string>();
  const lockedTakenByOther = new Map<string, string>();
  for (const entry of lockedSlugs) {
    if (entry.isCurrent) lockedCurrent.add(entry.serviceId);
    lockedTakenByOther.set(entry.slug, entry.serviceId);
  }
  const needServices = lockedV2.services.filter((service) => !lockedCurrent.has(service.id));
  if (needServices.length === 0) return;

  const preferred = new Map<string, string>();
  for (const entry of lockedSlugs) {
    if (entry.isCurrent) preferred.set(entry.serviceId, entry.slug);
  }
  const reservedForOthers = new Set(lockedSlugs.map((entry) => entry.slug));
  for (const service of lockedV2.services) {
    if (preferred.has(service.id)) reservedForOthers.delete(preferred.get(service.id)!);
  }
  const resolved = resolvedServiceSlugMap(lockedV2.services, {
    preferredByServiceId: preferred,
    reserved: reservedForOthers,
  });

  const now = new Date();
  for (const service of needServices) {
    const slug = resolved.get(service.id);
    if (!slug) continue;
    const existingOwner = lockedTakenByOther.get(slug);
    if (existingOwner && existingOwner !== service.id) continue;
    if (!existingOwner) {
      await tx.insert(serviceSlug).values({
        slug,
        serviceId: service.id,
        isCurrent: true,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      await tx
        .update(serviceSlug)
        .set({ isCurrent: true, updatedAt: now })
        .where(eq(serviceSlug.slug, slug));
    }
  }
}

/**
 * Lazily registers slugs for a currently published pre-slug questionnaire version
 * without mutating any stored `questionnaire_version` JSON.
 */
export async function ensureLiveSlugsRegistered(): Promise<void> {
  const row = await readCurrentPublicationRow();
  if (!row) return;
  const v2 = adaptToV2(jsonValue(row.definition));
  const currentRows = await listServiceSlugRecords();
  const currentByService = new Set(currentRows.filter((entry) => entry.isCurrent).map((entry) => entry.serviceId));

  const missing = v2.services.some((service) => !currentByService.has(service.id));
  if (!missing) return;

  await db.transaction(async (tx) => {
    await ensureLiveSlugsRegisteredTx(tx);
  });
}

export async function assertDraftSlugsAvailable(
  tx: Pick<typeof db, "select">,
  definition: QuestionnaireV2,
): Promise<string[]> {
  const issues: string[] = [];
  const slugs: string[] = [];
  for (const service of definition.services) {
    if (!isValidServiceSlug(service.slug)) {
      issues.push(
        `Service "${service.label.en || service.id}" needs a valid URL slug (lowercase letters, numbers, and hyphens).`,
      );
    } else {
      slugs.push(service.slug);
    }
  }
  if (slugs.length === 0) return issues;

  const existing = await tx
    .select({
      slug: serviceSlug.slug,
      serviceId: serviceSlug.serviceId,
    })
    .from(serviceSlug)
    .where(inArray(serviceSlug.slug, slugs));
  const ownerBySlug = new Map(existing.map((row) => [row.slug, row.serviceId]));

  for (const service of definition.services) {
    if (!isValidServiceSlug(service.slug)) continue;
    const owner = ownerBySlug.get(service.slug);
    if (owner && owner !== service.id) {
      issues.push(`URL slug "${service.slug}" is already reserved by another service.`);
    }
  }
  return issues;
}

export async function resolvePublicServiceSlug(rawSlug: string): Promise<PublicServiceResolution> {
  if (!isValidServiceSlug(rawSlug)) return { kind: "unavailable" };

  await ensureLiveSlugsRegistered();

  const row = await readCurrentPublicationRow();
  if (!row) return { kind: "unavailable" };

  const stored = jsonValue(row.definition);
  const v2 = adaptToV2(stored);
  const slugRows = await listServiceSlugRecords();
  const preferred = new Map<string, string>();
  const matched = slugRows.find((entry) => entry.slug === rawSlug);
  for (const entry of slugRows) {
    if (entry.isCurrent) preferred.set(entry.serviceId, entry.slug);
  }
  const canonicalSlugs = resolvedServiceSlugMap(v2.services, { preferredByServiceId: preferred });

  let serviceId: string | null = matched?.serviceId ?? null;
  if (!serviceId) {
    for (const [id, slug] of canonicalSlugs) {
      if (slug === rawSlug) {
        serviceId = id;
        break;
      }
    }
  }
  if (!serviceId) return { kind: "unavailable" };

  const liveService = v2.services.find((service) => service.id === serviceId);
  if (!liveService || !liveService.active) {
    return { kind: "inactive", serviceId };
  }

  const canonicalSlug = canonicalSlugs.get(liveService.id);
  if (!canonicalSlug) return { kind: "unavailable" };
  if (canonicalSlug !== rawSlug) {
    return { kind: "redirect", serviceId: liveService.id, targetSlug: canonicalSlug };
  }

  const runtime = runtimeFromStored(stored);
  return {
    kind: "active",
    versionId: row.versionId,
    service: { ...liveService, slug: canonicalSlug },
    canonicalSlug,
    definition: runtime,
  };
}

export async function loadPublishedServiceLinksTx(client: SelectClient): Promise<PublishedLinksSummary> {
  const baseUrl = publicBaseUrl();
  const row = await readCurrentPublicationRow(client);
  if (!row) {
    return {
      publicBaseUrl: baseUrl,
      hasPublishedQuestionnaire: false,
      generalUrl: null,
      serviceLabel: defaultServiceLabel,
      services: [],
    };
  }

  const v2 = adaptToV2(jsonValue(row.definition));
  const slugRows = await listServiceSlugRecords(client);
  const preferred = new Map<string, string>();
  for (const entry of slugRows) {
    if (entry.isCurrent) preferred.set(entry.serviceId, entry.slug);
  }
  const canonicalSlugs = resolvedServiceSlugMap(v2.services, { preferredByServiceId: preferred });
  const sorted = [...v2.services].sort((left, right) => left.order - right.order || left.id.localeCompare(right.id));

  return {
    publicBaseUrl: baseUrl,
    hasPublishedQuestionnaire: true,
    generalUrl: baseUrl,
    serviceLabel: v2.serviceLabel,
    services: sorted.map((service) => {
      const slug = canonicalSlugs.get(service.id) ?? "";
      return {
        serviceId: service.id,
        slug,
        active: service.active,
        label: service.label,
        url: service.active && slug ? buildServiceLiveUrl(slug, baseUrl) : null,
      };
    }),
  };
}

export async function loadPublishedServiceLinks(): Promise<PublishedLinksSummary> {
  await ensureLiveSlugsRegistered();
  return loadPublishedServiceLinksTx(db);
}
