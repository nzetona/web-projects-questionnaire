import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  datetime,
  decimal,
  index,
  int,
  json,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import { account, session, user, verification } from "./auth-schema.ts";
import { pricingAudit, pricingCatalogItem, pricingCatalogRevision, pricingSetting } from "./pricing-tables.ts";

export { pricingAudit, pricingCatalogItem, pricingCatalogRevision, pricingSetting };

export { account, session, user, verification };

export const questionnaireVersion = mysqlTable("questionnaire_version", {
  id: varchar("id", { length: 36 }).primaryKey(),
  versionNumber: int("version_number").notNull(),
  label: varchar("label", { length: 64 }).notNull(),
  definition: json("definition").notNull(),
  changeSummary: varchar("change_summary", { length: 500 }),
  publishedBy: varchar("published_by", { length: 36 }),
  basedOnVersionId: varchar("based_on_version_id", { length: 36 }),
  restoredFromVersionId: varchar("restored_from_version_id", { length: 36 }),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
}, (table) => [uniqueIndex("questionnaire_version_number_uid").on(table.versionNumber)]);

export const questionnairePublication = mysqlTable(
  "questionnaire_publication",
  {
    id: varchar("id", { length: 16 }).primaryKey(),
    versionId: varchar("version_id", { length: 36 })
      .notNull()
      .references(() => questionnaireVersion.id),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [check("questionnaire_publication_singleton", sql`${table.id} = 'current'`)],
);

export const questionnaireDraft = mysqlTable(
  "questionnaire_draft",
  {
    id: varchar("id", { length: 16 }).primaryKey(),
    definition: json("definition").notNull(),
    revision: int("revision").notNull(),
    baseVersionId: varchar("base_version_id", { length: 36 }),
    restoredFromVersionId: varchar("restored_from_version_id", { length: 36 }),
    updatedBy: varchar("updated_by", { length: 36 }),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    check("questionnaire_draft_singleton", sql`${table.id} = 'current'`),
    check("questionnaire_draft_revision_positive", sql`${table.revision} > 0`),
  ],
);

export const submission = mysqlTable(
  "submission",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    publicReference: varchar("public_reference", { length: 16 }).notNull().unique(),
    versionId: varchar("version_id", { length: 36 })
      .notNull()
      .references(() => questionnaireVersion.id),
    locale: varchar("locale", { length: 2 }).notNull(),
    serviceId: varchar("service_id", { length: 32 }).notNull(),
    answers: json("answers").notNull(),
    stage: varchar("stage", { length: 32 }).notNull(),
    ownerId: varchar("owner_id", { length: 36 }).references(() => user.id),
    estimateRevision: int("estimate_revision").notNull().default(0),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    check(
      "submission_stage_known",
      sql`${table.stage} in ('New Discovery', 'Call Scheduled', 'Proposal Sent', 'Onboarded')`,
    ),
  ],
);

export const submissionNote = mysqlTable(
  "submission_note",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id),
    authorId: varchar("author_id", { length: 36 })
      .notNull()
      .references(() => user.id),
    body: text("body").notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [index("submission_note_submission_idx").on(table.submissionId)],
);

export const projectActivity = mysqlTable(
  "project_activity",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id, { onDelete: "cascade" }),
    actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    detail: json("detail").notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    index("project_activity_submission_idx").on(table.submissionId, table.createdAt),
    check(
      "project_activity_kind_known",
      sql`${table.kind} in ('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'email_resend_confirmed', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed')`,
    ),
  ],
);

export const estimateGeneration = mysqlTable("estimate_generation", {
  submissionId: varchar("submission_id", { length: 36 })
    .primaryKey()
    .references(() => submission.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 16 }).notNull(),
  error: varchar("error", { length: 500 }),
  note: varchar("note", { length: 32 }),
  hourlyRate: decimal("hourly_rate", { precision: 12, scale: 2 }),
  versionId: varchar("version_id", { length: 36 }).notNull(),
  catalogRevisions: json("catalog_revisions").notNull(),
  attemptedAt: datetime("attempted_at", { mode: "date", fsp: 3 }).notNull(),
  actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
}, (table) => [check("estimate_generation_status_known", sql`${table.status} in ('ok', 'failed')`)]);

export const estimateDismissal = mysqlTable(
  "estimate_dismissal",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id, { onDelete: "cascade" }),
    catalogItemId: varchar("catalog_item_id", { length: 36 }).notNull(),
    actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [uniqueIndex("estimate_dismissal_uid").on(table.submissionId, table.catalogItemId)],
);

export const estimateReview = mysqlTable(
  "estimate_review",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id, { onDelete: "cascade" }),
    questionId: varchar("question_id", { length: 64 }).notNull(),
    reviewedBy: varchar("reviewed_by", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    reviewedAt: datetime("reviewed_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [uniqueIndex("estimate_review_uid").on(table.submissionId, table.questionId)],
);

export const estimateLine = mysqlTable(
  "estimate_line",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id),
    description: varchar("description", { length: 255 }).notNull(),
    pricingMethod: varchar("pricing_method", { length: 16 }).notNull().default("fixed"),
    hours: decimal("hours", { precision: 10, scale: 2 }),
    hourlyRate: decimal("hourly_rate", { precision: 12, scale: 2 }),
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    billingFrequency: varchar("billing_frequency", { length: 16 }).notNull().default("once"),
    billingParty: varchar("billing_party", { length: 16 }).notNull().default("effective"),
    showOnProposal: boolean("show_on_proposal").notNull().default(true),
    internalNotes: varchar("internal_notes", { length: 2000 }),
    questionId: varchar("question_id", { length: 64 }),
    origin: varchar("origin", { length: 32 }).notNull().default("manual"),
    catalogItemId: varchar("catalog_item_id", { length: 36 }),
    catalogRevision: int("catalog_revision"),
    ruleIds: json("rule_ids"),
    sources: json("sources"),
    generatedAt: datetime("generated_at", { mode: "date", fsp: 3 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    index("estimate_line_submission_idx").on(table.submissionId),
    uniqueIndex("estimate_line_catalog_uid").on(table.submissionId, table.catalogItemId),
    check("estimate_line_origin_known", sql`${table.origin} in ('generated', 'manual', 'manual_override')`),
    check("estimate_line_amount_nonnegative", sql`${table.amount} >= 0`),
    check("estimate_line_pricing_method_known", sql`${table.pricingMethod} in ('hourly', 'fixed')`),
    check("estimate_line_billing_frequency_known", sql`${table.billingFrequency} in ('once', 'monthly', 'yearly')`),
    check("estimate_line_billing_party_known", sql`${table.billingParty} in ('effective', 'provider')`),
    check(
      "estimate_line_hourly_shape",
      sql`(${table.pricingMethod} = 'fixed' and ${table.hours} is null and ${table.hourlyRate} is null) or (${table.pricingMethod} = 'hourly' and ${table.hours} is not null and ${table.hourlyRate} is not null and ${table.hours} >= 0 and ${table.hourlyRate} >= 0)`,
    ),
  ],
);

export const proposalRevision = mysqlTable(
  "proposal_revision",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 })
      .notNull()
      .references(() => submission.id),
    revisionNumber: int("revision_number").notNull(),
    status: varchar("status", { length: 32 }).notNull(),
    snapshot: json("snapshot").notNull(),
    pricingSnapshot: json("pricing_snapshot"),
    returnNote: text("return_note"),
    storageKey: varchar("storage_key", { length: 255 }),
    submittedBy: varchar("submitted_by", { length: 36 })
      .notNull()
      .references(() => user.id),
    reviewedBy: varchar("reviewed_by", { length: 36 }).references(() => user.id),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    reviewedAt: datetime("reviewed_at", { mode: "date", fsp: 3 }),
  },
  (table) => [
    uniqueIndex("proposal_revision_submission_number_uid").on(table.submissionId, table.revisionNumber),
    index("proposal_revision_submission_idx").on(table.submissionId),
    check("proposal_revision_status_known", sql`${table.status} in ('submitted', 'returned', 'approved')`),
    check(
      "proposal_revision_storage_approved",
      sql`(${table.status} = 'approved' and ${table.storageKey} is not null) or (${table.status} <> 'approved' and ${table.storageKey} is null)`,
    ),
  ],
);

export const emailJob = mysqlTable(
  "email_job",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    submissionId: varchar("submission_id", { length: 36 }).references(() => submission.id),
    revisionId: varchar("revision_id", { length: 36 }).references(() => proposalRevision.id),
    recipient: varchar("recipient", { length: 255 }).notNull(),
    jobType: varchar("job_type", { length: 32 }).notNull(),
    locale: varchar("locale", { length: 2 }),
    status: varchar("status", { length: 32 }).notNull(),
    error: varchar("error", { length: 500 }),
    claimExpiresAt: datetime("claim_expires_at", { mode: "date", fsp: 3 }),
    claimToken: varchar("claim_token", { length: 36 }),
    dispatchToken: varchar("dispatch_token", { length: 36 }),
    attempts: int("attempts").notNull().default(0),
    nextAttemptAt: datetime("next_attempt_at", { mode: "date", fsp: 3 }),
    deliveryUncertain: boolean("delivery_uncertain").notNull().default(false),
    recoveryRecipient: varchar("recovery_recipient", { length: 255 }).generatedAlwaysAs(
      () => sql`case when job_type = 'password_recovery' then recipient else null end`,
      { mode: "stored" },
    ),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    uniqueIndex("email_job_revision_recipient_uid").on(table.revisionId, table.recipient, table.jobType),
    uniqueIndex("email_job_recovery_recipient_uid").on(table.recoveryRecipient),
    index("email_job_status_idx").on(table.status),
    check("email_job_type_known", sql`${table.jobType} in ('proposal', 'brief_receipt', 'brief_notification', 'password_recovery', 'invitation', 'email_change', 'email_notice')`),
    check(
      "email_job_shape",
      sql`(
        (${table.jobType} = 'proposal' and ${table.submissionId} is not null and ${table.revisionId} is not null)
        or (${table.jobType} in ('brief_receipt', 'brief_notification') and ${table.submissionId} is not null and ${table.revisionId} is null and ${table.locale} in ('en', 'ar'))
        or (${table.jobType} in ('password_recovery', 'invitation', 'email_change', 'email_notice') and ${table.submissionId} is null and ${table.revisionId} is null and ${table.locale} in ('en', 'ar'))
      )`,
    ),
    check(
      "email_job_status_known",
      sql`${table.status} in ('queued', 'sending', 'accepted', 'failed', 'bounced')`,
    ),
    check("email_job_attempts_nonnegative", sql`${table.attempts} >= 0`),
  ],
);

export const accountToken = mysqlTable(
  "account_token",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: varchar("user_id", { length: 36 })
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    purpose: varchar("purpose", { length: 32 }).notNull(),
    secretHash: varchar("secret_hash", { length: 64 }).notNull().unique(),
    expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
    consumedAt: datetime("consumed_at", { mode: "date", fsp: 3 }),
    revokedAt: datetime("revoked_at", { mode: "date", fsp: 3 }),
    pendingEmail: varchar("pending_email", { length: 255 }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    index("account_token_user_purpose_idx").on(table.userId, table.purpose),
    check("account_token_purpose_known", sql`${table.purpose} in ('invitation', 'password_reset', 'email_change')`),
  ],
);

export const accountAudit = mysqlTable(
  "account_audit",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    actorLabel: varchar("actor_label", { length: 32 }).notNull(),
    targetUserId: varchar("target_user_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    event: varchar("event", { length: 64 }).notNull(),
    detail: json("detail").notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [index("account_audit_created_idx").on(table.createdAt)],
);

export const authRateLimit = mysqlTable("auth_rate_limit", {
  id: varchar("id", { length: 191 }).primaryKey(),
  windowStart: datetime("window_start", { mode: "date", fsp: 3 }).notNull(),
  attempts: int("attempts").notNull(),
});

// Legacy table created in 0005_password_reset.sql and replaced by account_token in 0012_account_access.sql.
// Retained because no migration drops it and tests/password-reset.test.ts asserts it stays empty.
export const passwordReset = mysqlTable("password_reset", {
  id: varchar("id", { length: 36 }).primaryKey(),
  userId: varchar("user_id", { length: 36 })
    .notNull()
    .unique()
    .references(() => user.id),
  secretHash: varchar("secret_hash", { length: 64 }).notNull().unique(),
  expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
});

export const attempt = mysqlTable("attempt", {
  id: varchar("id", { length: 36 }).primaryKey(),
  secretHash: varchar("secret_hash", { length: 64 }).notNull().unique(),
  versionId: varchar("version_id", { length: 36 })
    .notNull()
    .references(() => questionnaireVersion.id),
  lockedServiceId: varchar("locked_service_id", { length: 64 }),
  expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  payloadDigest: varchar("payload_digest", { length: 64 }),
  submissionId: varchar("submission_id", { length: 36 }).references(() => submission.id),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
});

export const serviceSlug = mysqlTable(
  "service_slug",
  {
    slug: varchar("slug", { length: 120 }).primaryKey(),
    serviceId: varchar("service_id", { length: 64 }).notNull(),
    isCurrent: boolean("is_current").notNull().default(false),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [index("service_slug_service_current_idx").on(table.serviceId, table.isCurrent)],
);

export const downloadGrant = mysqlTable("download_grant", {
  id: varchar("id", { length: 36 }).primaryKey(),
  submissionId: varchar("submission_id", { length: 36 })
    .notNull()
    .references(() => submission.id),
  secretHash: varchar("secret_hash", { length: 64 }).notNull().unique(),
  expiresAt: datetime("expires_at", { mode: "date", fsp: 3 }).notNull(),
  createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
});
