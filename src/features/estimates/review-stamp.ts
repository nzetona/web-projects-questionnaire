export type EstimateReviewStamp = {
  estimateRevision: number;
  catalogRevisions: { itemId: string; revision: number }[];
  hourlyRate: string | null;
};
