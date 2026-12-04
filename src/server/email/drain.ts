import { after } from "next/server";
import { proposalStorage } from "../proposals/storage.ts";
import { currentEmailMode, isLiveEmailConfigured } from "./mode.ts";
import { BRIEF_PDF_JOB_TYPES, runEmailWorker } from "./outbox.ts";
import { configuredSender } from "./transport.ts";

export async function drainLiveEmailOutbox(options?: { includeBriefPdf?: boolean }) {
  if (currentEmailMode() !== "live" || !isLiveEmailConfigured()) {
    return { claimed: 0, accepted: 0, failed: 0 };
  }
  try {
    return await runEmailWorker({
      mode: "live",
      transport: configuredSender("live"),
      storage: proposalStorage(),
      excludeJobTypes: options?.includeBriefPdf ? undefined : BRIEF_PDF_JOB_TYPES,
    });
  } catch (error) {
    console.error("Live email outbox drain failed:", error instanceof Error ? error.message : error);
    return { claimed: 0, accepted: 0, failed: 0 };
  }
}

export function scheduleLiveEmailDrain(options?: { includeBriefPdf?: boolean }) {
  if (currentEmailMode() !== "live" || !isLiveEmailConfigured()) return;
  try {
    after(async () => {
      await drainLiveEmailOutbox(options);
    });
  } catch {
    // Route invoked directly in unit tests outside a Next.js request scope.
  }
}
