import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { mysqlTarget } from "../src/server/db/isolation.ts";

function readEnvFile() {
  const values = new Map<string, string>();
  const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of file.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    values.set(trimmed.slice(0, separator), trimmed.slice(separator + 1));
  }
  return values;
}

export function prepareTestEnvironment() {
  const file = readEnvFile();
  const application = file.get("DATABASE_URL");
  if (!application) throw new Error("DATABASE_URL is missing from .env.local.");
  const testUrl = process.env.TEST_DATABASE_URL || file.get("TEST_DATABASE_URL");
  if (!testUrl) throw new Error("TEST_DATABASE_URL is required for database tests.");
  process.env.APPLICATION_DATABASE_URL = application;
  process.env.TEST_DATABASE_URL = testUrl;
  process.env.DATABASE_URL = testUrl;
  for (const [key, value] of file) {
    if (key === "DATABASE_URL" || key === "TEST_DATABASE_URL") continue;
    if (!process.env[key]) process.env[key] = value;
  }
  const current = mysqlTarget(testUrl);
  const app = mysqlTarget(application);
  if (current.database === app.database || (current.host === app.host && current.port === app.port && current.database === app.database)) {
    throw new Error("Refusing to run tests against the application database.");
  }
  if (!current.database.endsWith("_test")) throw new Error("The test database name must end with _test.");
}

export async function assertConnectedTestDatabase() {
  prepareTestEnvironment();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("TEST_DATABASE_URL is required for database tests.");
  const expected = mysqlTarget(url);
  const connection = await mysql.createConnection(url);
  try {
    await connection.query("SET SESSION transaction_read_only = 1");
    const [rows] = await connection.query("SELECT DATABASE() AS name");
    const name = Array.isArray(rows) && rows[0] && typeof rows[0] === "object" && "name" in rows[0] ? String(rows[0].name) : "";
    if (name !== expected.database) throw new Error("Connected to an unexpected database.");
  } finally {
    await connection.end();
  }
}
