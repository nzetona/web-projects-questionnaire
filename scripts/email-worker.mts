import { existsSync, readFileSync } from "node:fs";

function loadLocalEnv() {
  const fileUrl = new URL("../.env.local", import.meta.url);
  if (!existsSync(fileUrl)) return;
  const file = readFileSync(fileUrl, "utf8");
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

const { currentEmailMode, isLiveEmailConfigured } = await import("../src/server/email/mode.ts");
const { runEmailWorker } = await import("../src/server/email/outbox.ts");
const { configuredSender } = await import("../src/server/email/transport.ts");
const { proposalStorage } = await import("../src/server/proposals/storage.ts");
const { closeDatabase } = await import("../src/server/db/index.ts");

try {
  const mode = currentEmailMode();
  if (mode === "disabled") {
    console.log("Email is disabled.");
  } else if (mode === "live" && !isLiveEmailConfigured()) {
    console.log("Live email is not configured (set RESEND_API_KEY and EMAIL_FROM).");
  } else {
    const result = await runEmailWorker({ mode, transport: configuredSender(mode), storage: proposalStorage() });
    console.log(`Accepted ${result.accepted}, failed ${result.failed}.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
