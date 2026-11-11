import { readFileSync } from "node:fs";

function loadLocalEnv() {
  const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of file.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator);
    if (process.env[key]) continue;
    process.env[key] = trimmed.slice(separator + 1);
  }
}

loadLocalEnv();

const { bootstrapFirstAdmin, deactivateStaff, revokeStaffSessions } = await import(
  "../src/server/auth/staff.ts"
);
const { closeDatabase } = await import("../src/server/db/index.ts");

const [command, email, name] = process.argv.slice(2).filter((arg) => arg !== "--");
const password = process.env.STAFF_BOOTSTRAP_PASSWORD ?? "";

try {
  if (command === "bootstrap") {
    if (!email || !name) throw new Error("Usage: pnpm staff:bootstrap -- email \"Name\"");
    const created = await bootstrapFirstAdmin({ email, name, password });
    console.log(`Created admin ${created.email}`);
  } else if (command === "deactivate") {
    if (!email) throw new Error("Usage: pnpm staff:deactivate -- email");
    await deactivateStaff(email);
    console.log(`Deactivated ${email.trim().toLowerCase()} and revoked sessions.`);
  } else if (command === "revoke") {
    if (!email) throw new Error("Usage: pnpm staff:revoke -- email");
    await revokeStaffSessions(email);
    console.log(`Revoked sessions for ${email.trim().toLowerCase()}.`);
  } else {
    throw new Error("Use bootstrap, deactivate, or revoke.");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
