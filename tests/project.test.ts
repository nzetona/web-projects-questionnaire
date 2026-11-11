import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

function loadLocalEnv() {
  const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of file.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator);
    if (!process.env[key]) process.env[key] = trimmed.slice(separator + 1);
  }
}

describe("project updates", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { submission, submissionNote, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(submissionNote).where(inArray(submissionNote.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  it("keeps answers unchanged when an admin assigns, restages, and notes a brief", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, submissionNote, user } = await import(
      "../src/server/db/schema"
    );
    const { addProjectNote, updateProject } = await import("../src/server/staff/project");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const adminId = randomUUID();
    const staffId = randomUUID();
    userIds.push(adminId, staffId);
    await db.insert(user).values([
      {
        id: adminId,
        name: "Project Admin",
        email: `project-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: staffId,
        name: "Project Staff",
        email: `project-staff-${staffId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const answers = { contact_name: "Ada", b_name: "Acme" };
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers,
      stage: "New Discovery",
      createdAt: now,
    });

    const staff = { id: staffId, role: "staff" as const };
    const admin = { id: adminId, role: "admin" as const };
    expect(await updateProject(staff, submissionId, { stage: "Call Scheduled" })).toMatchObject({
      kind: "forbidden",
    });
    expect(await addProjectNote(staff, submissionId, "hidden")).toMatchObject({ kind: "forbidden" });

    expect(
      await updateProject(admin, submissionId, { stage: "Call Scheduled", ownerId: staffId }),
    ).toMatchObject({ kind: "ok" });
    expect(await addProjectNote(admin, submissionId, "  Call the client tomorrow.  ")).toMatchObject({
      kind: "ok",
    });
    expect(await addProjectNote(admin, submissionId, "   ")).toMatchObject({ kind: "invalid" });

    const [saved] = await db.select().from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(saved?.answers).toEqual(answers);
    expect(saved?.stage).toBe("Call Scheduled");
    expect(saved?.ownerId).toBe(staffId);

    const notes = await db
      .select({ body: submissionNote.body })
      .from(submissionNote)
      .where(eq(submissionNote.submissionId, submissionId));
    expect(notes).toEqual([{ body: "Call the client tomorrow." }]);

    const { projectActivity } = await import("../src/server/db/schema");
    const { loadProjectActivity } = await import("../src/server/staff/activity");
    const events = await db
      .select({ kind: projectActivity.kind })
      .from(projectActivity)
      .where(eq(projectActivity.submissionId, submissionId));
    expect(events.map((event) => event.kind).sort()).toEqual(["owner_changed", "stage_changed"]);
    const activity = await loadProjectActivity(submissionId);
    expect(activity.map((item) => item.kind).sort()).toEqual(["note", "owner_changed", "stage_changed"]);
    expect(activity.find((item) => item.kind === "owner_changed")?.detail).toMatchObject({
      from: null,
      to: "Project Staff",
    });
    expect(activity.find((item) => item.kind === "stage_changed")?.actorName).toBe("Project Admin");
    expect(saved?.answers).toEqual(answers);
  });
});
