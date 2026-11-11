export const ACTIVITY_KINDS = [
  "owner_changed",
  "stage_changed",
  "revision_submitted",
  "revision_approved",
  "revision_returned",
  "email_queued",
  "email_accepted",
  "email_failed",
  "email_bounced",
  "email_resend_confirmed",
  "estimate_generated",
  "estimate_regenerated",
  "estimate_line_added",
  "estimate_overridden",
  "estimate_line_removed",
  "estimate_review_completed",
  "note",
] as const;

export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export type ActivityItem = {
  id: string;
  kind: ActivityKind;
  actorName: string | null;
  at: string;
  detail: {
    from: string | null;
    to: string | null;
    revisionNumber: string | null;
    recipient: string | null;
    body: string | null;
  };
};
