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

const { questionnaireSeed } = await import("../src/features/questionnaire/seed.ts");
const { publishQuestionnaire } = await import("../src/server/questionnaire/publish.ts");
const { closeDatabase } = await import("../src/server/db/index.ts");

try {
  const published = await publishQuestionnaire(questionnaireSeed);
  console.log(`Published ${published.label} as ${published.versionId}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeDatabase();
}
