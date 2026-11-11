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

const { currentEmailMode } = await import("../src/server/email/mode.ts");
const { runEmailWorker } = await import("../src/server/email/outbox.ts");
const { mailpitSender } = await import("../src/server/email/transport.ts");
const { localProposalStorage } = await import("../src/server/proposals/storage.ts");
const { closeDatabase } = await import("../src/server/db/index.ts");

try {
  const mode = currentEmailMode();
  if (mode === "disabled") {
    console.log("Email is disabled.");
  } else if (mode === "live") {
    console.log("Live email is unavailable.");
  } else {
    const result = await runEmailWorker({ transport: mailpitSender(), storage: localProposalStorage() });
    console.log(`Accepted ${result.accepted}, failed ${result.failed}.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
