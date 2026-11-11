import { and, desc, eq, sql } from "drizzle-orm";
import {
  filterInboxRows,
  inboxCounts,
  INBOX_STAGES,
  type InboxFilters,
  type InboxRow,
  type InboxStage,
} from "../../features/staff/inbox-model.ts";
import { defaultServiceLabel } from "../../features/questionnaire/v2.ts";
import { loadPublishedSource } from "../questionnaire/publish.ts";
import { loadPublishedServiceLinks } from "../questionnaire/service-slugs.ts";
import { db } from "../db/index.ts";
import { submission, user } from "../db/schema.ts";

/** Submissions still in New Discovery for the viewer's inbox (admins: all; staff: assigned). */
export async function countNewDiscoveries(viewer: { id: string; role: "admin" | "staff" }) {
  const [row] = await db
    .select({ total: sql<number>`count(*)` })
    .from(submission)
    .where(
      and(
        eq(submission.stage, "New Discovery"),
        viewer.role === "staff" ? eq(submission.ownerId, viewer.id) : undefined,
      ),
    );
  return Number(row?.total ?? 0);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function answersOf(value: unknown): Record<string, unknown> {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  return parsed as Record<string, unknown>;
}

function asStage(value: string): InboxStage {
  return INBOX_STAGES.find((stage) => stage === value) ?? "New Discovery";
}

function asServiceId(value: string): InboxRow["serviceId"] {
  return value.trim();
}

function asLocale(value: string): InboxRow["locale"] {
  return value === "ar" ? "ar" : "en";
}

export async function loadInbox(viewer: { id: string; role: "admin" | "staff" }, filters: InboxFilters) {
  const rows = await db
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
    })
    .from(submission)
    .leftJoin(user, eq(user.id, submission.ownerId))
    .where(viewer.role === "staff" ? eq(submission.ownerId, viewer.id) : undefined)
    .orderBy(desc(submission.createdAt));

  const visible: InboxRow[] = rows.map((row) => {
    const answers = answersOf(row.answers);
    const createdAt = row.createdAt instanceof Date ? row.createdAt : new Date(row.createdAt);
    return {
      id: row.id,
      publicReference: row.publicReference,
      locale: asLocale(row.locale),
      serviceId: asServiceId(row.serviceId),
      stage: asStage(row.stage),
      ownerId: row.ownerId,
      ownerName: row.ownerName,
      createdAt: createdAt.toISOString(),
      contactName: text(answers.contact_name),
      contactEmail: text(answers.contact_email),
      projectName: text(answers.b_name) || text(answers.e_name),
    };
  });

  const people =
    viewer.role === "admin"
      ? await db.select({ id: user.id, name: user.name }).from(user).orderBy(user.name)
      : [];

  const [published, publicLinks] = await Promise.all([
    loadPublishedSource(),
    loadPublishedServiceLinks(),
  ]);
  return {
    rows: filterInboxRows(visible, filters),
    counts: viewer.role === "admin" ? inboxCounts(visible) : null,
    owners: people,
    viewerIsAdmin: viewer.role === "admin",
    serviceLabel: published?.definition.serviceLabel ?? defaultServiceLabel,
    services: (published?.definition.services ?? []).map((item) => ({ id: item.id, label: item.label })),
    publicLinks,
  };
}
