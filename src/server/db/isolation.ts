export type MysqlTarget = {
  host: string;
  port: string;
  database: string;
};

function normalizeHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  const unbracketed = lower.startsWith("[") && lower.endsWith("]") ? lower.slice(1, -1) : lower;
  if (unbracketed === "127.0.0.1" || unbracketed === "::1") return "localhost";
  return lower;
}

export function mysqlTarget(url: string): MysqlTarget {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Database URL is not valid.");
  }
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!parsed.hostname || !database) throw new Error("Database URL must include a host and database name.");
  return { host: normalizeHost(parsed.hostname), port: parsed.port || "3306", database };
}

export function sameDatabase(left: MysqlTarget, right: MysqlTarget) {
  return left.host === right.host && left.port === right.port && left.database === right.database;
}

export function assertIsolatedDatabase(url: string) {
  if (!process.env.VITEST && process.env.NODE_ENV !== "test") return;
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error("TEST_DATABASE_URL is required for database tests.");
  const current = mysqlTarget(url);
  const test = mysqlTarget(testUrl);
  if (!sameDatabase(current, test)) throw new Error("Database tests must use TEST_DATABASE_URL.");
  if (!current.database.endsWith("_test")) throw new Error("The test database name must end with _test.");
  const application = process.env.APPLICATION_DATABASE_URL;
  if (!application) throw new Error("APPLICATION_DATABASE_URL is required so tests can avoid the application database.");
  if (sameDatabase(current, mysqlTarget(application))) {
    throw new Error("Refusing to run tests against the application database.");
  }
}
