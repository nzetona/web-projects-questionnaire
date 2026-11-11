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

describe("project access", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { submission, user } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  it("lets staff open only an assigned project", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { questionnairePublication, submission, user } = await import("../src/server/db/schema");
    const { loadAccessibleProject } = await import("../src/server/staff/project");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const ownerId = randomUUID();
    const otherId = randomUUID();
    const adminId = randomUUID();
    userIds.push(ownerId, otherId, adminId);
    await db.insert(user).values([
      {
        id: ownerId,
        name: "Owner",
        email: `access-owner-${ownerId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: otherId,
        name: "Other",
        email: `access-other-${otherId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminId,
        name: "Admin",
        email: `access-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const ownedId = randomUUID();
    const openId = randomUUID();
    submissionIds.push(ownedId, openId);
    const answers = { contact_name: "Ada", b_name: "Acme" };
    await db.insert(submission).values([
      {
        id: ownedId,
        publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
        versionId: current.versionId,
        locale: "en",
        serviceId: "business",
        answers,
        stage: "Call Scheduled",
        ownerId,
        createdAt: now,
      },
      {
        id: openId,
        publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
        versionId: current.versionId,
        locale: "en",
        serviceId: "business",
        answers,
        stage: "New Discovery",
        createdAt: now,
      },
    ]);

    const owner = { id: ownerId, role: "staff" as const };
    const other = { id: otherId, role: "staff" as const };
    const admin = { id: adminId, role: "admin" as const };

    const own = await loadAccessibleProject(owner, ownedId);
    expect(own.kind).toBe("ok");
    if (own.kind === "ok") expect(own.answers).toEqual(answers);

    expect(await loadAccessibleProject(other, ownedId)).toMatchObject({ kind: "forbidden" });
    expect(await loadAccessibleProject(owner, openId)).toMatchObject({ kind: "forbidden" });
    expect((await loadAccessibleProject(admin, openId)).kind).toBe("ok");
    expect(await loadAccessibleProject(owner, randomUUID())).toMatchObject({ kind: "not_found" });
  });
});
