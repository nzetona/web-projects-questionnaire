export type MysqlConnection = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl?: { rejectUnauthorized: true };
  connectionLimit: number;
  enableKeepAlive: boolean;
};

function localHost(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost";
}

export function mysqlConnection(url: string): MysqlConnection {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("Database URL is not valid.");
  }
  parsed.searchParams.delete("ssl");
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (!parsed.hostname || !database) throw new Error("Database URL must include a host and database name.");
  const local = localHost(parsed.hostname);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database,
    ssl: local ? undefined : { rejectUnauthorized: true },
    connectionLimit: local ? 10 : 1,
    enableKeepAlive: !local,
  };
}
