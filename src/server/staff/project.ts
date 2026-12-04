import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import type { Answers, Locale } from "../../features/questionnaire/types.ts";
import { INBOX_STAGES, type InboxRow, type InboxStage } from "../../features/staff/inbox-model.ts";
import { briefFields, chargeableQuestionIds } from "../../features/questionnaire/v2.ts";
import { groupBriefAnswers, selectedServiceName, type BriefStepGroup } from "../../features/staff/brief.ts";
import { db } from "../db/index.ts";
import { questionnaireVersion, submission, submissionNote, user } from "../db/schema.ts";
import { interpretStoredDefinition } from "../questionnaire/publish.ts";
import { recordProjectActivity } from "./activity.ts";

const NOTE_MAX = 2000;

export type ProjectActor = { id: string; role: "admin" | "staff" };

export type ProjectNote = {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
};

export type ProjectPatch = {
  stage?: string;
  ownerId?: string | null;
};

function knownStage(value: string): value is InboxStage {
  return INBOX_STAGES.some((stage) => stage === value);
}

function answersOf(value: unknown): Answers {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as Answers;
}

function asLocale(value: string): Locale | null {
  return value === "en" || value === "ar" ? value : null;
}

export type AccessibleBrief = {
  project: InboxRow;
  versionId: string;
  versionNumber: number;
  serviceName: string;
  brief: BriefStepGroup[];
  locale: Locale;
  answers: Answers;
};

export async function loadAccessibleProject(actor: ProjectActor, submissionId: string) {
  const [row] = await db
    .select({
      id: submission.id,
      publicReference: submission.publicReference,
      locale: submission.locale,
      serviceId: submission.serviceId,
      stage: submission.stage,
      ownerId: submission.ownerId,
      ownerName: user.name,
      createdAt: submission.createdAt,
      answers: submission.answers,
      versionId: submission.versionId,
      versionNumber: questionnaireVersion.versionNumber,
      definition: questionnaireVersion.definition,
    })
    .from(submission)
    .innerJoin(questionnaireVersion, eq(questionnaireVersion.id, submission.versionId))
    .leftJoin(user, eq(user.id, submission.ownerId))
    .where(eq(submission.id, submissionId))
    .limit(1);

  if (!row) return { kind: "not_found" as const };
  if (actor.role !== "admin" && row.ownerId !== actor.id) return { kind: "forbidden" as const };

  const locale = asLocale(row.locale);
  const stage = knownStage(row.stage) ? row.stage : "New Discovery";
  if (!locale) return { kind: "not_found" as const };
  const answers = answersOf(row.answers);
  const brief = briefFields(row.definition, answers);
  const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
  const project: InboxRow = {
    id: row.id,
    publicReference: row.publicReference,
    locale,
    serviceId: row.serviceId,
    stage,
    ownerId: row.ownerId,
    ownerName: row.ownerName,
    createdAt: createdAt.toISOString(),
    contactName: brief.contactName,
    contactEmail: brief.contactEmail,
    projectName: brief.projectName,
  };
  const definition = interpretStoredDefinition(row.definition);
  const chargeable = chargeableQuestionIds(row.definition);
  const grouped = groupBriefAnswers(definition, answers, locale, locale === "ar" ? "لم تتم الإجابة" : "Not answered").map((group) => ({
    ...group,
    answers: group.answers.map((answer) => ({ ...answer, billable: chargeable.has(answer.questionId) })),
  }));
  return {
    kind: "ok" as const,
    project,
    versionId: row.versionId,
    versionNumber: row.versionNumber,
    serviceName: selectedServiceName(definition, answers, locale),
    brief: grouped,
    locale,
    answers,
  } satisfies { kind: "ok" } & AccessibleBrief;
}

export async function updateProject(actor: ProjectActor, submissionId: string, patch: ProjectPatch) {
  if (actor.role !== "admin") return { kind: "forbidden" as const };
  if (patch.stage !== undefined && !knownStage(patch.stage)) return { kind: "invalid" as const };

  const ownerId = patch.ownerId === "" ? null : patch.ownerId;
  const values: { stage?: InboxStage; ownerId?: string | null } = {};
  if (patch.stage !== undefined && knownStage(patch.stage)) values.stage = patch.stage;
  if (patch.ownerId !== undefined) values.ownerId = ownerId ?? null;
  if (Object.keys(values).length === 0) return { kind: "invalid" as const };

  return db.transaction(async (tx) => {
    if (ownerId) {
      const [owner] = await tx.select({ id: user.id, status: user.status }).from(user).where(eq(user.id, ownerId)).for("update").limit(1);
      if (!owner || owner.status !== "active") return { kind: "invalid" as const };
    }

    const [existing] = await tx
      .select({ id: submission.id, stage: submission.stage, ownerId: submission.ownerId })
      .from(submission)
      .where(eq(submission.id, submissionId))
      .for("update")
      .limit(1);
    if (!existing) return { kind: "not_found" as const };

    await tx.update(submission).set(values).where(eq(submission.id, submissionId));

    if (values.stage && values.stage !== existing.stage) {
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: "stage_changed",
        detail: { from: existing.stage, to: values.stage },
      });
    }
    if (values.ownerId !== undefined && values.ownerId !== existing.ownerId) {
      const ids = [existing.ownerId, values.ownerId].filter((id): id is string => Boolean(id));
      const names = ids.length
        ? await tx.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids))
        : [];
      const nameOf = (id: string | null) => names.find((item) => item.id === id)?.name ?? null;
      await recordProjectActivity(tx, {
        submissionId,
        actorId: actor.id,
        kind: "owner_changed",
        detail: { from: nameOf(existing.ownerId), to: nameOf(values.ownerId ?? null) },
      });
    }
    return { kind: "ok" as const };
  });
}

export async function addProjectNote(actor: ProjectActor, submissionId: string, rawBody: string) {
  const access = await loadAccessibleProject(actor, submissionId);
  if (access.kind !== "ok") return access;
  const body = rawBody.trim();
  if (body.length === 0 || body.length > NOTE_MAX) return { kind: "invalid" as const };

  const createdAt = new Date();
  const note = {
    id: randomUUID(),
    submissionId,
    authorId: actor.id,
    body,
    createdAt,
  };
  await db.insert(submissionNote).values(note);
  const [author] = await db.select({ name: user.name }).from(user).where(eq(user.id, actor.id)).limit(1);
  return {
    kind: "ok" as const,
    note: {
      id: note.id,
      body,
      authorName: author?.name ?? "",
      createdAt: createdAt.toISOString(),
    } satisfies ProjectNote,
  };
}

export async function loadProjectNotes(submissionId: string): Promise<ProjectNote[]> {
  const rows = await db
    .select({
      id: submissionNote.id,
      body: submissionNote.body,
      authorName: user.name,
      createdAt: submissionNote.createdAt,
    })
    .from(submissionNote)
    .innerJoin(user, eq(user.id, submissionNote.authorId))
    .where(eq(submissionNote.submissionId, submissionId))
    .orderBy(desc(submissionNote.createdAt));

  return rows.map((row) => ({
    id: row.id,
    body: row.body,
    authorName: row.authorName,
    createdAt: row.createdAt.toISOString(),
  }));
}
