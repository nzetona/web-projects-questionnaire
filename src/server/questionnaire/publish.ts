import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { validateDefinition } from "../../features/questionnaire/publish.ts";
import { assignMissingServiceSlugs } from "../../features/questionnaire/slugs.ts";
import type { Definition } from "../../features/questionnaire/types.ts";
import { adaptToV2, isQuestionnaireV2, parseQuestionnaireV2, projectToRuntime, type QuestionnaireV2 } from "../../features/questionnaire/v2.ts";
import { db } from "../db/index.ts";
import { questionnairePublication, questionnaireVersion, user } from "../db/schema.ts";
import { listServiceSlugRecords, syncPublishedServiceSlugs } from "./service-slugs.ts";

type TxClient = Parameters<Parameters<typeof db.transaction>[0]>[0];
type SelectClient = Pick<typeof db, "select">;

function jsonValue(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

export function interpretStoredDefinition(value: unknown, options?: { includeInactive?: boolean }): Definition {
  const parsed = jsonValue(value);
  if (isQuestionnaireV2(parsed)) return projectToRuntime(parseQuestionnaireV2(parsed), options);
  return validateDefinition(parsed);
}

async function allocateNextVersionNumber(tx: TxClient) {
  await tx
    .select({ id: questionnairePublication.id })
    .from(questionnairePublication)
    .where(eq(questionnairePublication.id, "current"))
    .for("update")
    .limit(1);
  const [row] = await tx
    .select({ versionNumber: questionnaireVersion.versionNumber })
    .from(questionnaireVersion)
    .orderBy(desc(questionnaireVersion.versionNumber))
    .limit(1)
    .for("update");
  return (row?.versionNumber ?? 0) + 1;
}

export async function publishValidatedInTx(
  tx: TxClient,
  input: unknown,
  label?: string,
  meta?: { publishedBy?: string; changeSummary?: string; basedOnVersionId?: string; restoredFromVersionId?: string },
) {
  const adapted = adaptToV2(input);
  const existingSlugs = await listServiceSlugRecords(tx);
  const serviceIds = new Set(adapted.services.map((service) => service.id));
  const preferred = new Map<string, string>();
  const reserved = new Set<string>();
  for (const record of existingSlugs) {
    if (record.isCurrent && serviceIds.has(record.serviceId)) {
      preferred.set(record.serviceId, record.slug);
    } else {
      reserved.add(record.slug);
    }
  }
  const source: QuestionnaireV2 = {
    ...adapted,
    services: assignMissingServiceSlugs(adapted.services, {
      preferredByServiceId: preferred,
      reserved,
    }),
  };
  const versionLabel = (label ?? source.id).slice(0, 64);
  const versionId = randomUUID();
  const now = new Date();
  const versionNumber = await allocateNextVersionNumber(tx);

  await tx.insert(questionnaireVersion).values({
    id: versionId,
    versionNumber,
    label: versionLabel,
    definition: source,
    changeSummary: meta?.changeSummary ?? null,
    publishedBy: meta?.publishedBy ?? null,
    basedOnVersionId: meta?.basedOnVersionId ?? null,
    restoredFromVersionId: meta?.restoredFromVersionId ?? null,
    createdAt: now,
  });
  await tx
    .insert(questionnairePublication)
    .values({ id: "current", versionId, updatedAt: now })
    .onDuplicateKeyUpdate({ set: { versionId, updatedAt: now } });
  await syncPublishedServiceSlugs(tx, source, now);

  return { versionId, label: versionLabel, versionNumber };
}

export async function publishQuestionnaire(
  input: unknown,
  label?: string,
  meta?: { publishedBy?: string; changeSummary?: string; basedOnVersionId?: string; restoredFromVersionId?: string },
) {
  const result = await db.transaction(async (tx) => publishValidatedInTx(tx, input, label, meta));
  return { versionId: result.versionId, label: result.label };
}

export async function loadPublishedQuestionnaire() {
  const [row] = await db
    .select({
      versionId: questionnaireVersion.id,
      definition: questionnaireVersion.definition,
    })
    .from(questionnairePublication)
    .innerJoin(questionnaireVersion, eq(questionnaireVersion.id, questionnairePublication.versionId))
    .where(eq(questionnairePublication.id, "current"))
    .limit(1);

  if (!row) return null;
  return { versionId: row.versionId, definition: interpretStoredDefinition(row.definition) };
}

export async function loadPublishedSource(client: SelectClient = db) {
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
  if (!row) return null;
  return {
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    definition: adaptToV2(jsonValue(row.definition)),
  };
}

export async function loadQuestionnaireVersion(versionId: string, client: SelectClient = db) {
  const [row] = await client
    .select({ definition: questionnaireVersion.definition })
    .from(questionnaireVersion)
    .where(eq(questionnaireVersion.id, versionId))
    .limit(1);
  if (!row) return null;
  return interpretStoredDefinition(row.definition);
}

export async function listQuestionnaireVersions() {
  const [current] = await db
    .select({ versionId: questionnairePublication.versionId })
    .from(questionnairePublication)
    .where(eq(questionnairePublication.id, "current"))
    .limit(1);
  const rows = await db
    .select({
      id: questionnaireVersion.id,
      versionNumber: questionnaireVersion.versionNumber,
      label: questionnaireVersion.label,
      changeSummary: questionnaireVersion.changeSummary,
      publishedBy: questionnaireVersion.publishedBy,
      publisherName: user.name,
      restoredFromVersionId: questionnaireVersion.restoredFromVersionId,
      createdAt: questionnaireVersion.createdAt,
    })
    .from(questionnaireVersion)
    .leftJoin(user, eq(user.id, questionnaireVersion.publishedBy))
    .orderBy(desc(questionnaireVersion.versionNumber));
  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : new Date(row.createdAt).toISOString(),
    live: row.id === current?.versionId,
  }));
}

export async function listStoredQuestionnaireSources() {
  const rows = await db
    .select({
      id: questionnaireVersion.id,
      versionNumber: questionnaireVersion.versionNumber,
      definition: questionnaireVersion.definition,
    })
    .from(questionnaireVersion)
    .orderBy(desc(questionnaireVersion.versionNumber));
  return rows.map((row) => ({
    id: row.id,
    versionNumber: row.versionNumber,
    definition: adaptToV2(jsonValue(row.definition)),
  }));
}

export async function loadVersionSource(versionId: string, client: SelectClient = db) {
  const [row] = await client
    .select({
      id: questionnaireVersion.id,
      versionNumber: questionnaireVersion.versionNumber,
      definition: questionnaireVersion.definition,
    })
    .from(questionnaireVersion)
    .where(eq(questionnaireVersion.id, versionId))
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    versionNumber: row.versionNumber,
    definition: adaptToV2(jsonValue(row.definition)),
  };
}
