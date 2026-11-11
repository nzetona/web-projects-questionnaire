import { eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { submission } from "../db/schema.ts";

type Executor = Pick<typeof db, "select" | "update">;

export async function lockEstimateRevision(tx: Executor, submissionId: string) {
  const [row] = await tx
    .select({ estimateRevision: submission.estimateRevision })
    .from(submission)
    .where(eq(submission.id, submissionId))
    .for("update")
    .limit(1);
  return row?.estimateRevision ?? null;
}

export async function bumpEstimateRevision(tx: Executor, submissionId: string) {
  await tx
    .update(submission)
    .set({ estimateRevision: sql`${submission.estimateRevision} + 1` })
    .where(eq(submission.id, submissionId));
}
