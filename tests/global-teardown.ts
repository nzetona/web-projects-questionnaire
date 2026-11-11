import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { applicationFingerprint, fingerprintPath } from "./application-fingerprint.ts";
import { prepareTestEnvironment } from "./test-env.ts";

export async function confirmApplicationUntouched() {
  prepareTestEnvironment();
  const before = JSON.parse(readFileSync(fingerprintPath(tmpdir()), "utf8"));
  const after = await applicationFingerprint();
  const changed = (Object.keys(after) as (keyof typeof after)[]).filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  if (changed.length > 0) {
    throw new Error(`Tests changed the application database: ${changed.join(", ")}.`);
  }
}
