import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { assertIsolatedDatabase } from "./isolation.ts";
import { mysqlConnection } from "./mysql-connection.ts";
import * as schema from "./schema.ts";

function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  assertIsolatedDatabase(url);
  return url;
}

const connection = mysqlConnection(databaseUrl());
const pool = mysql.createPool({
  host: connection.host,
  port: connection.port,
  user: connection.user,
  password: connection.password,
  database: connection.database,
  ssl: connection.ssl,
  connectionLimit: connection.connectionLimit,
  enableKeepAlive: connection.enableKeepAlive,
  waitForConnections: true,
});

export const db = drizzle(pool, { schema, mode: "default" });

export async function closeDatabase() {
  await pool.end();
}
