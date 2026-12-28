export const EMAIL_JOB_STATUSES = ["queued", "sending", "accepted", "failed", "bounced"] as const;

export type EmailJobStatus = (typeof EMAIL_JOB_STATUSES)[number];

export const BRIEF_EMAIL_JOB_TYPES = ["brief_receipt", "brief_notification"] as const;

export type BriefEmailJobType = (typeof BRIEF_EMAIL_JOB_TYPES)[number];

export type EmailJobView = {
  id: string;
  revisionId: string;
  recipient: string;
  status: EmailJobStatus;
  uncertain: boolean;
  /** True while a provider call may still be in flight for this job. */
  dispatchActive: boolean;
};

export type BriefEmailJobView = {
  id: string;
  jobType: BriefEmailJobType;
  recipient: string;
  status: EmailJobStatus;
  error: string | null;
  uncertain: boolean;
  /** True while a provider call may still be in flight for this job. */
  dispatchActive: boolean;
};
