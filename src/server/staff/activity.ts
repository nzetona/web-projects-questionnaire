import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { ACTIVITY_KINDS, type ActivityItem, type ActivityKind } from "../../features/staff/activity.ts";
import { db } from "../db/index.ts";
import { projectActivity, submissionNote, user } from "../db/schema.ts";

type ActivityDetail = ActivityItem["detail"];

const emptyDetail: ActivityDetail = {
  from: null,
  to: null,
  revisionNumber: null,
  recipient: null,
  body: null,
};

function isKind(value: string): value is Exclude<ActivityKind, "note"> {
  return ACTIVITY_KINDS.some((kind) => kind === value && kind !== "note");
}

function asDetail(value: unknown): ActivityDetail {
  const row = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const text = (key: keyof ActivityDetail) => (typeof row[key] === "string" ? row[key] : null);
  return {
    from: text("from"),
    to: text("to"),
    revisionNumber: text("revisionNumber"),
    recipient: text("recipient"),
    body: text("body"),
  };
}

export async function recordProjectActivity(
  writer: Pick<typeof db, "insert">,
  input: {
    submissionId: string;
    actorId: string | null;
    kind: Exclude<ActivityKind, "note">;
    detail?: Partial<ActivityDetail>;
    createdAt?: Date;
  },
) {
  await writer.insert(projectActivity).values({
    id: randomUUID(),
    submissionId: input.submissionId,
    actorId: input.actorId,
    kind: input.kind,
    detail: { ...emptyDetail, ...input.detail },
    createdAt: input.createdAt ?? new Date(),
  });
}

export async function loadProjectActivity(submissionId: string): Promise<ActivityItem[]> {
  const rows = await db
    .select({
      id: projectActivity.id,
      kind: projectActivity.kind,
      actorName: user.name,
      detail: projectActivity.detail,
      createdAt: projectActivity.createdAt,
    })
    .from(projectActivity)
    .leftJoin(user, eq(user.id, projectActivity.actorId))
    .where(eq(projectActivity.submissionId, submissionId))
    .orderBy(asc(projectActivity.createdAt));

  const notes = await db
    .select({
      id: submissionNote.id,
      body: submissionNote.body,
      actorName: user.name,
      createdAt: submissionNote.createdAt,
    })
    .from(submissionNote)
    .innerJoin(user, eq(user.id, submissionNote.authorId))
    .where(eq(submissionNote.submissionId, submissionId));

  const events: ActivityItem[] = rows.flatMap((row) => {
    if (!isKind(row.kind)) return [];
    const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    return [
      {
        id: row.id,
        kind: row.kind,
        actorName: row.actorName,
        at: createdAt.toISOString(),
        detail: asDetail(row.detail),
      },
    ];
  });

  for (const note of notes) {
    const createdAt = note.createdAt instanceof Date ? note.createdAt : new Date(note.createdAt);
    events.push({
      id: note.id,
      kind: "note",
      actorName: note.actorName,
      at: createdAt.toISOString(),
      detail: { ...emptyDetail, body: note.body },
    });
  }

  return events.sort((left, right) => right.at.localeCompare(left.at));
}
