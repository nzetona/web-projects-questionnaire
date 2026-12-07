import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import {
  isBillingFrequency,
  isBillingParty,
  isPricingMethod,
  roundHours,
  roundMoney,
  type BillingFrequency,
  type BillingParty,
  type PricingMethod,
} from "../../features/estimates/money.ts";
import type { CatalogSnapshot } from "../../features/estimates/suggest.ts";
import { estimateRulesOf } from "../../features/questionnaire/rules.ts";
import { db } from "../db/index.ts";
import { user } from "../db/auth-schema.ts";
import { pricingAudit, pricingCatalogItem, pricingCatalogRevision, pricingSetting } from "../db/pricing-tables.ts";
import {
  estimateLine,
  questionnaireDraft,
  questionnairePublication,
  questionnaireVersion,
} from "../db/schema.ts";

const NOTE_MAX = 2000;

export type CatalogActor = { id: string; role: "admin" | "staff" };

export type CatalogInput = {
  internalName: string;
  descriptionEn: string;
  descriptionAr: string;
  serviceIds?: string[];
  active: boolean;
  pricingMethod: PricingMethod;
  defaultHours?: string | null;
  hourlyRateOverride?: string | null;
  fixedAmount?: string | null;
  billingFrequency: BillingFrequency;
  billingParty: BillingParty;
  showOnProposal: boolean;
  internalNotes?: string | null;
};

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

export function catalogSnapshot(row: {
  id: string;
  revisionNumber: number;
  internalName: string;
  descriptionEn: string;
  descriptionAr: string;
  serviceIds: unknown;
  active: boolean;
  archived?: boolean | null;
  pricingMethod: string;
  defaultHours: unknown;
  hourlyRateOverride: unknown;
  fixedAmount: unknown;
  billingFrequency: string;
  billingParty: string;
  showOnProposal: boolean;
  internalNotes: string | null;
}): CatalogSnapshot | null {
  if (!isPricingMethod(row.pricingMethod) || !isBillingFrequency(row.billingFrequency) || !isBillingParty(row.billingParty)) {
    return null;
  }
  const serviceIds = Array.isArray(row.serviceIds) ? row.serviceIds.filter((item) => typeof item === "string") : [];
  return {
    id: row.id,
    revision: row.revisionNumber,
    internalName: row.internalName,
    description: { en: row.descriptionEn, ar: row.descriptionAr },
    serviceIds,
    active: row.active,
    archived: Boolean(row.archived),
    pricingMethod: row.pricingMethod,
    defaultHours: text(row.defaultHours),
    hourlyRateOverride: text(row.hourlyRateOverride),
    fixedAmount: text(row.fixedAmount),
    billingFrequency: row.billingFrequency,
    billingParty: row.billingParty,
    showOnProposal: row.showOnProposal,
    internalNotes: row.internalNotes,
  };
}

function prepared(input: CatalogInput) {
  const internalName = input.internalName.trim();
  const descriptionEn = input.descriptionEn.trim();
  const descriptionAr = input.descriptionAr.trim();
  const notes = input.internalNotes?.trim() ?? "";
  const serviceIds = [...new Set((input.serviceIds ?? []).map((item) => item.trim()).filter(Boolean))];
  if (
    internalName.length === 0 ||
    internalName.length > 120 ||
    descriptionEn.length === 0 ||
    descriptionEn.length > 255 ||
    descriptionAr.length === 0 ||
    descriptionAr.length > 255 ||
    notes.length > NOTE_MAX
  ) {
    return { kind: "invalid" as const };
  }
  const hours = input.pricingMethod === "hourly" ? roundHours(input.defaultHours ?? "") : null;
  const override = input.pricingMethod === "hourly" && input.hourlyRateOverride ? roundMoney(input.hourlyRateOverride) : null;
  const fixed = input.pricingMethod === "fixed" ? roundMoney(input.fixedAmount ?? "") : null;
  if (input.pricingMethod === "hourly" && input.defaultHours && !hours) return { kind: "invalid" as const };
  if (input.pricingMethod === "hourly" && input.hourlyRateOverride && !override) return { kind: "invalid" as const };
  if (input.pricingMethod === "fixed" && input.fixedAmount && !fixed) return { kind: "invalid" as const };
  return {
    kind: "ok" as const,
    values: {
      internalName,
      descriptionEn,
      descriptionAr,
      serviceIds,
      active: input.active,
      pricingMethod: input.pricingMethod,
      defaultHours: hours,
      hourlyRateOverride: override,
      fixedAmount: fixed,
      billingFrequency: input.billingFrequency,
      billingParty: input.billingParty,
      showOnProposal: input.showOnProposal,
      internalNotes: notes || null,
    },
  };
}

async function audit(
  actorId: string,
  kind: "catalog_created" | "catalog_updated" | "catalog_deactivated" | "catalog_duplicated" | "catalog_archived" | "catalog_restored" | "rate_changed",
  itemId: string | null,
  detail: Record<string, unknown>,
  client: Pick<typeof db, "insert"> = db,
) {
  await client.insert(pricingAudit).values({
    id: randomUUID(),
    actorId,
    kind,
    itemId,
    detail,
    createdAt: new Date(),
  });
}

async function writeRevision(itemId: string, revision: number, actorId: string, client: Pick<typeof db, "select" | "insert"> = db) {
  const [row] = await client.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, itemId)).limit(1);
  if (!row) return;
  const snapshot = catalogSnapshot(row);
  await client.insert(pricingCatalogRevision).values({
    id: randomUUID(),
    itemId,
    revisionNumber: revision,
    snapshot,
    actorId,
    createdAt: new Date(),
  });
}

export async function listCatalog() {
  const items = await db.select().from(pricingCatalogItem).orderBy(asc(pricingCatalogItem.internalName));
  const [setting] = await db.select().from(pricingSetting).where(eq(pricingSetting.id, "default")).limit(1);
  return {
    hourlyRate: setting?.hourlyRate === null || setting?.hourlyRate === undefined ? null : String(setting.hourlyRate),
    items: items.flatMap((row) => catalogSnapshot(row) ?? []),
  };
}

export async function setDefaultHourlyRate(actor: CatalogActor, hourlyRate: string | null) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const rate = hourlyRate === null || hourlyRate.trim() === "" ? null : roundMoney(hourlyRate);
  if (hourlyRate && hourlyRate.trim() !== "" && !rate) return { kind: "invalid" as const };
  const now = new Date();
  await db
    .insert(pricingSetting)
    .values({ id: "default", hourlyRate: rate, updatedAt: now, updatedBy: actor.id })
    .onDuplicateKeyUpdate({ set: { hourlyRate: rate, updatedAt: now, updatedBy: actor.id } });
  await audit(actor.id, "rate_changed", null, { hourlyRate: rate });
  return { kind: "ok" as const, hourlyRate: rate };
}

export async function createCatalogItem(actor: CatalogActor, input: CatalogInput) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const next = prepared(input);
  if (next.kind !== "ok") return next;
  const id = randomUUID();
  const now = new Date();
  await db.insert(pricingCatalogItem).values({ id, ...next.values, archived: false, revisionNumber: 1, createdAt: now, updatedAt: now });
  await writeRevision(id, 1, actor.id);
  await audit(actor.id, "catalog_created", id, { internalName: next.values.internalName });
  const item = catalogSnapshot({
    id,
    revisionNumber: 1,
    ...next.values,
    archived: false,
  });
  return { kind: "ok" as const, id, item };
}

export async function updateCatalogItem(actor: CatalogActor, itemId: string, input: CatalogInput, expectedRevision?: number) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const next = prepared(input);
  if (next.kind !== "ok") return next;
  const [existing] = await db.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, itemId)).limit(1);
  if (!existing) return { kind: "not_found" as const };
  if (existing.archived) return { kind: "conflict" as const, reason: "item_archived" as const };
  if (expectedRevision !== undefined && existing.revisionNumber !== expectedRevision) {
    return { kind: "conflict" as const, reason: "stale_revision" as const };
  }
  const revision = existing.revisionNumber + 1;
  await db
    .update(pricingCatalogItem)
    .set({ ...next.values, revisionNumber: revision, updatedAt: new Date() })
    .where(eq(pricingCatalogItem.id, itemId));
  await writeRevision(itemId, revision, actor.id);
  await audit(actor.id, next.values.active ? "catalog_updated" : "catalog_deactivated", itemId, {
    internalName: next.values.internalName,
    revision,
  });
  return { kind: "ok" as const, id: itemId, revision };
}

export async function duplicateCatalogItem(actor: CatalogActor, itemId: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const [existing] = await db.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, itemId)).limit(1);
  const snapshot = existing ? catalogSnapshot(existing) : null;
  if (!existing || !snapshot) return { kind: "not_found" as const };
  if (existing.archived) return { kind: "conflict" as const, reason: "item_archived" as const };
  const created = await createCatalogItem(actor, {
    internalName: `${snapshot.internalName} copy`.slice(0, 120),
    descriptionEn: snapshot.description.en,
    descriptionAr: snapshot.description.ar,
    serviceIds: snapshot.serviceIds,
    active: snapshot.active,
    pricingMethod: snapshot.pricingMethod,
    defaultHours: snapshot.defaultHours,
    hourlyRateOverride: snapshot.hourlyRateOverride,
    fixedAmount: snapshot.fixedAmount,
    billingFrequency: snapshot.billingFrequency,
    billingParty: snapshot.billingParty,
    showOnProposal: snapshot.showOnProposal,
    internalNotes: snapshot.internalNotes,
  });
  if (created.kind === "ok") await audit(actor.id, "catalog_duplicated", created.id, { sourceId: itemId });
  return created;
}

export async function deleteCatalogItem(actor: CatalogActor, itemId: string) {
  void itemId;
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  // Permanent deletion disabled on server; estimate references and revisions must never be nulled or removed.
  return { kind: "forbidden" as const, reason: "deletion_disabled" as const };
}

export type RuleImpactDetail = {
  ruleId: string;
  serviceId: string;
  questionId: string;
  scope: "live" | "draft";
};

export async function getCatalogArchiveImpact(actor: CatalogActor, itemId: string) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  const [item] = await db.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, itemId)).limit(1);
  if (!item) return { kind: "not_found" as const };

  const [draft] = await db
    .select({ definition: questionnaireDraft.definition })
    .from(questionnaireDraft)
    .where(eq(questionnaireDraft.id, "current"))
    .limit(1);
  const [pub] = await db
    .select({ versionId: questionnairePublication.versionId })
    .from(questionnairePublication)
    .where(eq(questionnairePublication.id, "current"))
    .limit(1);

  let liveDef: unknown = null;
  if (pub?.versionId) {
    const [version] = await db
      .select({ definition: questionnaireVersion.definition })
      .from(questionnaireVersion)
      .where(eq(questionnaireVersion.id, pub.versionId))
      .limit(1);
    liveDef = version?.definition ?? null;
  }

  const liveRules: RuleImpactDetail[] =
    liveDef && typeof liveDef === "object"
      ? estimateRulesOf(liveDef as Parameters<typeof estimateRulesOf>[0])
          .filter((r) => r.catalogItemId === itemId)
          .map((r) => ({ ruleId: r.id, serviceId: r.serviceId, questionId: r.questionId, scope: "live" as const }))
      : [];

  const draftRules: RuleImpactDetail[] =
    draft?.definition && typeof draft.definition === "object"
      ? estimateRulesOf(draft.definition as Parameters<typeof estimateRulesOf>[0])
          .filter((r) => r.catalogItemId === itemId)
          .map((r) => ({ ruleId: r.id, serviceId: r.serviceId, questionId: r.questionId, scope: "draft" as const }))
      : [];

  const estimateCountRows = await db
    .select({ id: estimateLine.id })
    .from(estimateLine)
    .where(eq(estimateLine.catalogItemId, itemId));

  const canArchive = !item.active && !item.archived && liveRules.length === 0 && draftRules.length === 0;

  return {
    kind: "ok" as const,
    item: catalogSnapshot(item),
    canArchive,
    liveRules,
    draftRules,
    estimateCount: estimateCountRows.length,
  };
}

export async function archiveCatalogItem(actor: CatalogActor, itemId: string, expectedRevision?: number) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };

  return await db.transaction(async (tx) => {
    // 1. Lock questionnaireDraft in consistent order (handles absent row safely)
    await tx
      .select({ id: questionnaireDraft.id })
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, "current"))
      .for("update");

    // 2. Lock questionnairePublication in consistent order (handles absent row safely)
    await tx
      .select({ id: questionnairePublication.id })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .for("update");

    // 3. Lock pricingCatalogItem
    const [existing] = await tx
      .select()
      .from(pricingCatalogItem)
      .where(eq(pricingCatalogItem.id, itemId))
      .for("update")
      .limit(1);

    if (!existing) return { kind: "not_found" as const };
    if (expectedRevision !== undefined && existing.revisionNumber !== expectedRevision) {
      return { kind: "conflict" as const, reason: "stale_revision" as const };
    }
    if (existing.archived) {
      return { kind: "conflict" as const, reason: "item_already_archived" as const };
    }
    if (existing.active) {
      return { kind: "conflict" as const, reason: "item_active" as const };
    }

    // Recheck live and draft references inside locked transaction
    const [draft] = await tx
      .select({ definition: questionnaireDraft.definition })
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, "current"))
      .limit(1);
    const [pub] = await tx
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    let liveDef: unknown = null;
    if (pub?.versionId) {
      const [version] = await tx
        .select({ definition: questionnaireVersion.definition })
        .from(questionnaireVersion)
        .where(eq(questionnaireVersion.id, pub.versionId))
        .limit(1);
      liveDef = version?.definition ?? null;
    }

    const liveRules: RuleImpactDetail[] =
      liveDef && typeof liveDef === "object"
        ? estimateRulesOf(liveDef as Parameters<typeof estimateRulesOf>[0])
            .filter((r) => r.catalogItemId === itemId)
            .map((r) => ({ ruleId: r.id, serviceId: r.serviceId, questionId: r.questionId, scope: "live" as const }))
        : [];

    const draftRules: RuleImpactDetail[] =
      draft?.definition && typeof draft.definition === "object"
        ? estimateRulesOf(draft.definition as Parameters<typeof estimateRulesOf>[0])
            .filter((r) => r.catalogItemId === itemId)
            .map((r) => ({ ruleId: r.id, serviceId: r.serviceId, questionId: r.questionId, scope: "draft" as const }))
        : [];

    if (liveRules.length > 0 || draftRules.length > 0) {
      return { kind: "conflict" as const, reason: "referenced_by_rules" as const, liveRules, draftRules };
    }

    const revision = existing.revisionNumber + 1;
    const now = new Date();
    await tx
      .update(pricingCatalogItem)
      .set({ archived: true, active: false, revisionNumber: revision, updatedAt: now })
      .where(eq(pricingCatalogItem.id, itemId));

    await writeRevision(itemId, revision, actor.id, tx);
    await audit(actor.id, "catalog_archived", itemId, {
      internalName: existing.internalName,
      revision,
    }, tx);

    return { kind: "ok" as const, id: itemId, revision };
  });
}

export async function restoreCatalogItem(actor: CatalogActor, itemId: string, expectedRevision?: number) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };

  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(pricingCatalogItem)
      .where(eq(pricingCatalogItem.id, itemId))
      .for("update")
      .limit(1);

    if (!existing) return { kind: "not_found" as const };
    if (expectedRevision !== undefined && existing.revisionNumber !== expectedRevision) {
      return { kind: "conflict" as const, reason: "stale_revision" as const };
    }
    if (!existing.archived) {
      return { kind: "conflict" as const, reason: "item_not_archived" as const };
    }

    const revision = existing.revisionNumber + 1;
    const now = new Date();
    await tx
      .update(pricingCatalogItem)
      .set({ archived: false, active: false, revisionNumber: revision, updatedAt: now })
      .where(eq(pricingCatalogItem.id, itemId));

    await writeRevision(itemId, revision, actor.id, tx);
    await audit(actor.id, "catalog_restored", itemId, {
      internalName: existing.internalName,
      revision,
    }, tx);

    return { kind: "ok" as const, id: itemId, revision };
  });
}

export async function assertCatalogReferences(ids: string[], client: Pick<typeof db, "select"> = db) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows = await client.select().from(pricingCatalogItem);
  const found = new Map(rows.map((row) => [row.id, row]));
  const issues: string[] = [];
  for (const id of unique) {
    const row = found.get(id);
    if (!row) issues.push(`Estimate rule references a missing catalog item "${id}".`);
    else if (row.archived) issues.push(`Estimate rule references archived catalog item "${row.internalName}".`);
    else if (!row.active) issues.push(`Estimate rule references inactive catalog item "${row.internalName}".`);
  }
  return issues;
}

export async function catalogActorName(actorId: string) {
  const [row] = await db.select({ name: user.name }).from(user).where(eq(user.id, actorId)).limit(1);
  return row?.name ?? null;
}
