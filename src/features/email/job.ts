export const EMAIL_JOB_STATUSES = ["queued", "sending", "accepted", "failed", "bounced"] as const;

export type EmailJobStatus = (typeof EMAIL_JOB_STATUSES)[number];

export type EmailJobView = {
  id: string;
  revisionId: string;
  recipient: string;
  status: EmailJobStatus;
  uncertain: boolean;
  /** True while a provider call may still be in flight for this job. */
  dispatchActive: boolean;
};
