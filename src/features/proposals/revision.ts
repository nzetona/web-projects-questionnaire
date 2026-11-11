export const REVISION_STATUSES = ["submitted", "returned", "approved"] as const;

export type RevisionStatus = (typeof REVISION_STATUSES)[number];

export type ProposalRevisionView = {
  id: string;
  number: number;
  status: RevisionStatus;
  returnNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  submittedByName: string;
  totals: { cadence: "once" | "monthly" | "yearly"; party: "effective" | "provider"; amount: string }[];
};
