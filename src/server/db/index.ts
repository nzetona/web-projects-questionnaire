import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { assertIsolatedDatabase } from "./isolation.ts";
import * as schema from "./schema.ts";

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  assertIsolatedDatabase(url);
  return url;
}

const pool = mysql.createPool(databaseUrl());

export const db = drizzle(pool, { schema, mode: "default" });

export async function closeDatabase() {
  await pool.end();
}
