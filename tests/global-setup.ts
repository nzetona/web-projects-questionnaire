import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import mysql from "mysql2/promise";
import { mysqlTarget } from "../src/server/db/isolation.ts";
import { applicationFingerprint, fingerprintPath } from "./application-fingerprint.ts";
import { prepareTestEnvironment } from "./test-env.ts";
import { confirmApplicationUntouched } from "./global-teardown.ts";

export default async function setupTestDatabase() {
  prepareTestEnvironment();
  const testUrl = process.env.TEST_DATABASE_URL ?? "";
  const target = mysqlTarget(testUrl);
  if (!/^[A-Za-z0-9_]+$/.test(target.database)) throw new Error("Test database name contains unsupported characters.");
  try {
    const probe = await mysql.createConnection(testUrl);
    await probe.end();
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code !== "ER_BAD_DB_ERROR") throw error;
    const server = new URL(testUrl);
    server.pathname = "/";
    const admin = await mysql.createConnection(server.toString());
    try {
      await admin.query(
        `CREATE DATABASE IF NOT EXISTS \`${target.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      );
    } catch (createError) {
      const createCode = createError && typeof createError === "object" && "code" in createError ? String(createError.code) : "";
      if (createCode === "ER_DBACCESS_DENIED_ERROR" || createCode === "ER_ACCESS_DENIED_ERROR") {
        throw new Error("Create the TEST_DATABASE_URL database before running tests. Tests will not create or write the application database.");
      }
      throw createError;
    } finally {
      await admin.end();
    }
  }

  const pool = mysql.createPool(testUrl);
  try {
    const [rows] = await pool.query("SELECT DATABASE() AS name");
    const name = Array.isArray(rows) && rows[0] && typeof rows[0] === "object" && "name" in rows[0] ? String(rows[0].name) : "";
    if (name !== target.database || name === mysqlTarget(process.env.APPLICATION_DATABASE_URL ?? "").database) {
      throw new Error("Refusing to migrate a database that is not the isolated test database.");
    }
    await migrate(drizzle(pool), { migrationsFolder: path.join(process.cwd(), "db/migrations") });
  } finally {
    await pool.end();
  }

  const { db, closeDatabase } = await import("../src/server/db/index.ts");
  const { questionnairePublication } = await import("../src/server/db/schema.ts");
  const { questionnaireSeed } = await import("../src/features/questionnaire/seed.ts");
  const { publishQuestionnaire } = await import("../src/server/questionnaire/publish.ts");
  const [current] = await db.select({ id: questionnairePublication.id }).from(questionnairePublication).limit(1);
  if (!current) await publishQuestionnaire(questionnaireSeed, "test-fixture");
  await closeDatabase();

  const fingerprint = await applicationFingerprint();
  writeFileSync(fingerprintPath(tmpdir()), JSON.stringify(fingerprint));
}

export async function teardown() {
  await confirmApplicationUntouched();
}
