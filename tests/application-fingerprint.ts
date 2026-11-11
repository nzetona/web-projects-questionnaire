import { tmpdir } from "node:os";
import path from "node:path";
import mysql from "mysql2/promise";

const queries = {
  user: "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', status, ':', email, ':', role))), 0) AS sig FROM user",
  submission:
    "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', public_reference, ':', stage, ':', MD5(CAST(answers AS CHAR))))), 0) AS sig FROM submission",
  estimate:
    "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', origin, ':', amount))), 0) AS sig FROM estimate_line",
  catalog:
    "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', revision_number, ':', active, ':', IFNULL(fixed_amount, ''), ':', IFNULL(hourly_rate_override, '')))), 0) AS sig FROM pricing_catalog_item",
  rate: "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', IFNULL(hourly_rate, '')))), 0) AS sig FROM pricing_setting",
  publication: "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', version_id))), 0) AS sig FROM questionnaire_publication",
  version: "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', version_number))), 0) AS sig FROM questionnaire_version",
  proposal:
    "SELECT COUNT(*) AS n, COALESCE(BIT_XOR(CRC32(CONCAT(id, ':', status, ':', IFNULL(storage_key, '')))), 0) AS sig FROM proposal_revision",
} as const;

export type ApplicationFingerprint = Record<keyof typeof queries, { n: number; sig: string }>;

export function fingerprintPath(root = tmpdir()) {
  return path.join(root, "questionnaire-app-fingerprint.json");
}

export async function applicationFingerprint(): Promise<ApplicationFingerprint> {
  const url = process.env.APPLICATION_DATABASE_URL;
  if (!url) throw new Error("APPLICATION_DATABASE_URL is not set.");
  const connection = await mysql.createConnection(url);
  try {
    await connection.query("SET SESSION transaction_read_only = 1");
    const fingerprint = {} as ApplicationFingerprint;
    for (const [name, query] of Object.entries(queries) as [keyof typeof queries, string][]) {
      const [rows] = await connection.query(query);
      const row = Array.isArray(rows) ? rows[0] : null;
      if (!row || typeof row !== "object" || !("n" in row) || !("sig" in row)) {
        throw new Error("Application fingerprint could not be read.");
      }
      fingerprint[name] = { n: Number(row.n), sig: String(row.sig) };
    }
    return fingerprint;
  } finally {
    await connection.end();
  }
}
