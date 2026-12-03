import { readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "drizzle-kit";
import { mysqlConnection } from "./src/server/db/mysql-connection.ts";

function databaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const file = readFileSync(path.join(process.cwd(), ".env.local"), "utf8");
  const line = file.split("\n").find((item) => item.startsWith("DATABASE_URL="));
  const value = line?.slice("DATABASE_URL=".length).trim();
  if (!value) throw new Error("DATABASE_URL is not set");
  return value;
}

const connection = mysqlConnection(databaseUrl());

export default defineConfig({
  dialect: "mysql",
  schema: "./src/server/db/schema.ts",
  out: "./db/migrations",
  dbCredentials: {
    host: connection.host,
    port: connection.port,
    user: connection.user,
    password: connection.password,
    database: connection.database,
    ...(connection.ssl ? { ssl: connection.ssl } : {}),
  },
});
