import { and, eq } from "drizzle-orm";
import { PublishError } from "../../features/questionnaire/publish.ts";
import {
  assignMissingServiceSlugs,
  isValidServiceSlug,
  normalizeServiceSlug,
  slugifyServiceName,
  type RestoreSlugConflict,
  type ServiceSlugRecord,
} from "../../features/questionnaire/slugs.ts";
import type { Localized } from "../../features/questionnaire/types.ts";
import type { QuestionnaireV2 } from "../../features/questionnaire/v2.ts";
import { estimateRulesOf } from "../../features/questionnaire/rules.ts";
import { ensureServiceOwned } from "../../features/questionnaire/ownership.ts";
import {
  adaptToV2,
  isQuestionnaireV2,
  parseQuestionnaireV2,
  publishReadiness,
  validateQuestionnaireV2,
} from "../../features/questionnaire/v2.ts";
import { db } from "../db/index.ts";
import { questionnaireDraft } from "../db/schema.ts";
import { assertCatalogReferences } from "../staff/catalog.ts";
import { loadPublishedSource, loadVersionSource, publishValidatedInTx } from "./publish.ts";
import {
  assertDraftSlugsAvailable,
  ensureLiveSlugsRegisteredTx,
  listServiceSlugRecords,
  loadPublishedServiceLinksTx,
} from "./service-slugs.ts";

const DRAFT_ID = "current";

type TxClient = Parameters<Parameters<typeof db.transaction>[0]>[0];

export type DraftActor = { id: string; role: string };

export type DraftRecord = {
  definition: QuestionnaireV2;
  revision: number;
  baseVersionId: string | null;
  restoredFromVersionId: string | null;
  updatedAt: string;
};

export type { RestoreSlugConflict };

function stamp(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function admin(actor: DraftActor) {
  return actor.role === "admin";
}

function jsonValue(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

function mysqlErrorCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && typeof (current as { code?: unknown }).code === "string") {
      return (current as { code: string }).code;
    }
    current = "cause" in current ? (current as { cause?: unknown }).cause : null;
  }
  return null;
}

function hydrateMissingSlugsWithRecords(
  definition: QuestionnaireV2,
  records: ServiceSlugRecord[],
): { definition: QuestionnaireV2; changed: boolean } {
  if (definition.services.every((service) => service.slug !== undefined)) {
    return { definition, changed: false };
  }
  const serviceIds = new Set(definition.services.map((service) => service.id));
  const preferred = new Map<string, string>();
  const reserved = new Set<string>();
  for (const record of records) {
    if (record.isCurrent && serviceIds.has(record.serviceId)) {
      preferred.set(record.serviceId, record.slug);
    } else {
      reserved.add(record.slug);
    }
  }
  return {
    definition: {
      ...definition,
      services: assignMissingServiceSlugs(definition.services, {
        preferredByServiceId: preferred,
        reserved,
      }),
    },
    changed: true,
  };
}

async function readDraftInTx(
  tx: TxClient,
  actorId: string | null,
  options?: { expectedRevision?: number; persistConversion?: boolean },
): Promise<
  | { kind: "not_found" }
  | { kind: "conflict" }
  | { kind: "ok"; draft: DraftRecord; converted: boolean }
> {
  const [row] = await tx
    .select({
      definition: questionnaireDraft.definition,
      revision: questionnaireDraft.revision,
      baseVersionId: questionnaireDraft.baseVersionId,
      restoredFromVersionId: questionnaireDraft.restoredFromVersionId,
      updatedBy: questionnaireDraft.updatedBy,
      updatedAt: questionnaireDraft.updatedAt,
    })
    .from(questionnaireDraft)
    .where(eq(questionnaireDraft.id, DRAFT_ID))
    .for("update")
    .limit(1);

  if (!row) return { kind: "not_found" };
  if (options?.expectedRevision !== undefined && row.revision !== options.expectedRevision) {
    return { kind: "conflict" };
  }

  const raw = jsonValue(row.definition);
  const isLegacyV1 = !isQuestionnaireV2(raw);
  const ownership = ensureServiceOwned(adaptToV2(raw));
  const needsSlugHydration = ownership.definition.services.some((service) => service.slug === undefined);

  let hydratedDefinition = ownership.definition;
  let slugChanged = false;
  if (needsSlugHydration) {
    await ensureLiveSlugsRegisteredTx(tx);
    const records = await listServiceSlugRecords(tx);
    const hydrated = hydrateMissingSlugsWithRecords(ownership.definition, records);
    hydratedDefinition = hydrated.definition;
    slugChanged = hydrated.changed;
  }

  const converted = isLegacyV1 || ownership.changed || slugChanged;
  if (converted && options?.persistConversion !== false) {
    const nextRevision = row.revision + 1;
    const now = new Date();
    const updated = await tx
      .update(questionnaireDraft)
      .set({
        definition: hydratedDefinition,
        revision: nextRevision,
        updatedBy: actorId ?? row.updatedBy,
        updatedAt: now,
      })
      .where(and(eq(questionnaireDraft.id, DRAFT_ID), eq(questionnaireDraft.revision, row.revision)));
    if (updated[0].affectedRows !== 1) return { kind: "conflict" };
    return {
      kind: "ok",
      converted: true,
      draft: {
        definition: hydratedDefinition,
        revision: nextRevision,
        baseVersionId: row.baseVersionId,
        restoredFromVersionId: row.restoredFromVersionId,
        updatedAt: now.toISOString(),
      },
    };
  }

  return {
    kind: "ok",
    converted,
    draft: {
      definition: hydratedDefinition,
      revision: row.revision,
      baseVersionId: row.baseVersionId,
      restoredFromVersionId: row.restoredFromVersionId,
      updatedAt: stamp(row.updatedAt),
    },
  };
}

export async function loadQuestionnaireDraft(actor: DraftActor) {
  if (!admin(actor)) return { kind: "forbidden" as const };
  return db.transaction(async (tx) => {
    const res = await readDraftInTx(tx, actor.id);
    if (res.kind !== "ok") return { kind: "not_found" as const };
    await ensureLiveSlugsRegisteredTx(tx);
    const slugRecords = await listServiceSlugRecords(tx);
    const publishedLinks = await loadPublishedServiceLinksTx(tx);
    return { kind: "ok" as const, draft: res.draft, slugRecords, publishedLinks };
  });
}

export async function cloneQuestionnaireDraft(actor: DraftActor) {
  if (!admin(actor)) return { kind: "forbidden" as const };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await db.transaction(async (tx) => {
        const [probe] = await tx
          .select({ id: questionnaireDraft.id })
          .from(questionnaireDraft)
          .where(eq(questionnaireDraft.id, DRAFT_ID))
          .limit(1);
        if (probe) {
          const loaded = await readDraftInTx(tx, actor.id);
          if (loaded.kind !== "ok") return { kind: "not_found" as const };
          await ensureLiveSlugsRegisteredTx(tx);
          const slugRecords = await listServiceSlugRecords(tx);
          const publishedLinks = await loadPublishedServiceLinksTx(tx);
          return { kind: "ok" as const, draft: loaded.draft, created: false, slugRecords, publishedLinks };
        }

        await ensureLiveSlugsRegisteredTx(tx);
        const published = await loadPublishedSource(tx);
        if (!published) return { kind: "not_found" as const };
        const ownership = ensureServiceOwned(adaptToV2(published.definition));
        const records = await listServiceSlugRecords(tx);
        const { definition } = hydrateMissingSlugsWithRecords(ownership.definition, records);
        const now = new Date();
        await tx.insert(questionnaireDraft).values({
          id: DRAFT_ID,
          definition,
          revision: 1,
          baseVersionId: published.versionId,
          restoredFromVersionId: null,
          updatedBy: actor.id,
          updatedAt: now,
        });
        const slugRecords = await listServiceSlugRecords(tx);
        const publishedLinks = await loadPublishedServiceLinksTx(tx);
        return {
          kind: "ok" as const,
          draft: {
            definition,
            revision: 1,
            baseVersionId: published.versionId,
            restoredFromVersionId: null,
            updatedAt: now.toISOString(),
          },
          created: true,
          slugRecords,
          publishedLinks,
        };
      });
    } catch (error) {
      const code = mysqlErrorCode(error);
      if ((code === "ER_DUP_ENTRY" || code === "ER_LOCK_DEADLOCK") && attempt < 4) {
        continue;
      }
      throw error;
    }
  }
  return { kind: "not_found" as const };
}

export async function saveQuestionnaireDraft(actor: DraftActor, input: unknown, revision: number) {
  if (!admin(actor)) return { kind: "forbidden" as const };
  if (!Number.isInteger(revision) || revision < 1) return { kind: "conflict" as const };

  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ revision: questionnaireDraft.revision })
        .from(questionnaireDraft)
        .where(eq(questionnaireDraft.id, DRAFT_ID))
        .for("update")
        .limit(1);
      if (!row) return { kind: "not_found" as const };
      if (row.revision !== revision) return { kind: "conflict" as const };

      const owned = ensureServiceOwned(adaptToV2(input));
      if (owned.definition.services.some((service) => service.slug === undefined)) {
        await ensureLiveSlugsRegisteredTx(tx);
      }
      const slugRecords = await listServiceSlugRecords(tx);
      const { definition: hydrated } = hydrateMissingSlugsWithRecords(owned.definition, slugRecords);
      const issues = validateQuestionnaireV2(hydrated);
      const slugIssues = await assertDraftSlugsAvailable(tx, hydrated);
      if (issues.length > 0 || slugIssues.length > 0) {
        return { kind: "invalid" as const, issues: [...issues, ...slugIssues] };
      }
      const definition = parseQuestionnaireV2(hydrated);

      const next = row.revision + 1;
      const updated = await tx
        .update(questionnaireDraft)
        .set({ definition, revision: next, updatedBy: actor.id, updatedAt: new Date(), restoredFromVersionId: null })
        .where(and(eq(questionnaireDraft.id, DRAFT_ID), eq(questionnaireDraft.revision, row.revision)));
      if (updated[0].affectedRows !== 1) return { kind: "conflict" as const };

      const publishedLinks = await loadPublishedServiceLinksTx(tx);
      return { kind: "ok" as const, revision: next, definition, slugRecords, publishedLinks };
    });
  } catch (error) {
    if (error instanceof PublishError) return { kind: "invalid" as const, issues: error.issues };
    throw error;
  }
}

export async function publishQuestionnaireDraft(actor: DraftActor, changeSummary?: string, revision?: number) {
  if (!admin(actor)) return { kind: "forbidden" as const };
  if (!changeSummary?.trim()) return { kind: "invalid" as const, issues: ["Write a change summary before publishing."] };
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) return { kind: "conflict" as const };

  try {
    return await db.transaction(async (tx) => {
      const draftRes = await readDraftInTx(tx, actor.id, { expectedRevision: revision, persistConversion: false });
      if (draftRes.kind === "not_found") return { kind: "not_found" as const };
      if (draftRes.kind === "conflict") return { kind: "conflict" as const };
      const { draft, converted } = draftRes;

      const v2Issues = validateQuestionnaireV2(draft.definition);
      const readiness = publishReadiness(draft.definition);
      const catalogIssues = await assertCatalogReferences(
        estimateRulesOf(draft.definition).map((rule) => rule.catalogItemId),
        tx,
      );
      const slugIssues = await assertDraftSlugsAvailable(tx, draft.definition);
      if (v2Issues.length > 0 || readiness.length > 0 || catalogIssues.length > 0 || slugIssues.length > 0) {
        return { kind: "invalid" as const, issues: [...v2Issues, ...readiness, ...catalogIssues, ...slugIssues] };
      }

      const validated = parseQuestionnaireV2(draft.definition);
      if (converted) {
        await tx
          .update(questionnaireDraft)
          .set({ definition: validated, revision: draft.revision + 1, updatedBy: actor.id, updatedAt: new Date() })
          .where(and(eq(questionnaireDraft.id, DRAFT_ID), eq(questionnaireDraft.revision, draft.revision)));
      }

      const published = await publishValidatedInTx(tx, validated, undefined, {
        publishedBy: actor.id,
        changeSummary,
        basedOnVersionId: draft.baseVersionId ?? undefined,
        restoredFromVersionId: draft.restoredFromVersionId ?? undefined,
      });
      const slugRecords = await listServiceSlugRecords(tx);
      const publishedLinks = await loadPublishedServiceLinksTx(tx);
      return {
        kind: "ok" as const,
        versionId: published.versionId,
        versionNumber: published.versionNumber,
        slugRecords,
        publishedLinks,
      };
    });
  } catch (error) {
    if (error instanceof PublishError) return { kind: "invalid" as const, issues: error.issues };
    throw error;
  }
}

export async function restoreQuestionnaireDraft(
  actor: DraftActor,
  versionId: string,
  revision: number | null,
  confirm: boolean,
  options?: { slugOverrides?: Record<string, string> },
) {
  if (!admin(actor)) return { kind: "forbidden" as const };

  try {
    return await db.transaction(async (tx) => {
      const [probe] = await tx
        .select({ id: questionnaireDraft.id })
        .from(questionnaireDraft)
        .where(eq(questionnaireDraft.id, DRAFT_ID))
        .limit(1);

      let existing: DraftRecord | null = null;
      if (probe) {
        const locked = await readDraftInTx(tx, actor.id, { persistConversion: false });
        if (locked.kind === "ok") existing = locked.draft;
      }

      if (!existing && revision !== null) return { kind: "conflict" as const };
      if (existing && !confirm) return { kind: "confirm" as const };
      if (existing && existing.revision !== revision) return { kind: "conflict" as const };

      await ensureLiveSlugsRegisteredTx(tx);
      const source = await loadVersionSource(versionId, tx);
      if (!source) return { kind: "not_found" as const };

      const baseDefinition = ensureServiceOwned(adaptToV2(source.definition)).definition;
      const slugRecords = await listServiceSlugRecords(tx);
      const live = await loadPublishedSource(tx);
      const publishedLinks = await loadPublishedServiceLinksTx(tx);

      const ownerBySlug = new Map<string, string>();
      const currentByService = new Map<string, string>();
      for (const record of slugRecords) {
        ownerBySlug.set(record.slug, record.serviceId);
        if (record.isCurrent) currentByService.set(record.serviceId, record.slug);
      }

      const labelByServiceId = new Map<string, Localized>();
      for (const item of baseDefinition.services) labelByServiceId.set(item.id, item.label);
      for (const item of existing?.definition.services ?? []) labelByServiceId.set(item.id, item.label);
      for (const item of live?.definition.services ?? []) labelByServiceId.set(item.id, item.label);

      const sortedServices = [...baseDefinition.services].sort(
        (left, right) => left.order - right.order || left.id.localeCompare(right.id),
      );
      const claimedInDraft = new Set<string>();
      const resolvedSlugs = new Map<string, string>();
      const rawConflicts: Omit<RestoreSlugConflict, "suggestedSlug">[] = [];

      for (const service of sortedServices) {
        const hasOverride = Boolean(
          options?.slugOverrides && Object.prototype.hasOwnProperty.call(options.slugOverrides, service.id),
        );
        const overrideValue = hasOverride ? (options?.slugOverrides?.[service.id] ?? "").trim() : undefined;
        const candidate =
          overrideValue !== undefined
            ? overrideValue
            : service.slug !== undefined
              ? service.slug
              : (currentByService.get(service.id) ?? (normalizeServiceSlug(service.label.en) || "service"));

        if (!isValidServiceSlug(candidate)) {
          rawConflicts.push({
            serviceId: service.id,
            serviceLabel: service.label,
            requestedSlug: candidate,
            reason: "invalid",
            ownerServiceId: null,
            ownerServiceLabel: null,
          });
          continue;
        }

        const owner = ownerBySlug.get(candidate);
        if (owner && owner !== service.id) {
          rawConflicts.push({
            serviceId: service.id,
            serviceLabel: service.label,
            requestedSlug: candidate,
            reason: "reserved",
            ownerServiceId: owner,
            ownerServiceLabel: labelByServiceId.get(owner) ?? null,
          });
          continue;
        }

        if (claimedInDraft.has(candidate)) {
          rawConflicts.push({
            serviceId: service.id,
            serviceLabel: service.label,
            requestedSlug: candidate,
            reason: "duplicate",
            ownerServiceId: null,
            ownerServiceLabel: null,
          });
          continue;
        }

        claimedInDraft.add(candidate);
        resolvedSlugs.set(service.id, candidate);
      }

      if (rawConflicts.length > 0) {
        const taken = new Set<string>([...ownerBySlug.keys(), ...claimedInDraft]);
        const conflicts: RestoreSlugConflict[] = rawConflicts.map((conflict) => {
          const suggestedSlug = slugifyServiceName(conflict.serviceLabel.en, taken);
          taken.add(suggestedSlug);
          return { ...conflict, suggestedSlug };
        });
        return { kind: "slug_conflict" as const, conflicts };
      }

      const definition: QuestionnaireV2 = {
        ...baseDefinition,
        services: baseDefinition.services.map((service) => ({
          ...service,
          slug: resolvedSlugs.get(service.id) ?? service.slug,
        })),
      };

      const now = new Date();
      if (!existing) {
        await tx.insert(questionnaireDraft).values({
          id: DRAFT_ID,
          definition,
          revision: 1,
          baseVersionId: source.id,
          restoredFromVersionId: source.id,
          updatedBy: actor.id,
          updatedAt: now,
        });
        return {
          kind: "ok" as const,
          draft: {
            definition,
            revision: 1,
            baseVersionId: source.id,
            restoredFromVersionId: source.id,
            updatedAt: now.toISOString(),
          },
          slugRecords,
          publishedLinks,
        };
      }

      const nextRevision = existing.revision + 1;
      const updated = await tx
        .update(questionnaireDraft)
        .set({
          definition,
          revision: nextRevision,
          baseVersionId: source.id,
          restoredFromVersionId: source.id,
          updatedBy: actor.id,
          updatedAt: now,
        })
        .where(and(eq(questionnaireDraft.id, DRAFT_ID), eq(questionnaireDraft.revision, existing.revision)));
      if (updated[0].affectedRows !== 1) return { kind: "conflict" as const };
      return {
        kind: "ok" as const,
        draft: {
          definition,
          revision: nextRevision,
          baseVersionId: source.id,
          restoredFromVersionId: source.id,
          updatedAt: now.toISOString(),
        },
        slugRecords,
        publishedLinks,
      };
    });
  } catch (error) {
    const code = mysqlErrorCode(error);
    if (code === "ER_DUP_ENTRY" || code === "ER_LOCK_DEADLOCK") {
      return { kind: "conflict" as const };
    }
    throw error;
  }
}

export async function discardQuestionnaireDraft(actor: DraftActor, revision?: number) {
  if (!admin(actor)) return { kind: "forbidden" as const };
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1) {
    return { kind: "conflict" as const };
  }
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: questionnaireDraft.id, revision: questionnaireDraft.revision })
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, DRAFT_ID))
      .for("update")
      .limit(1);
    if (!row) return { kind: "not_found" as const };
    if (row.revision !== revision) return { kind: "conflict" as const };
    const deleted = await tx
      .delete(questionnaireDraft)
      .where(and(eq(questionnaireDraft.id, DRAFT_ID), eq(questionnaireDraft.revision, revision)));
    if (deleted[0].affectedRows !== 1) return { kind: "conflict" as const };
    return { kind: "ok" as const };
  });
}
