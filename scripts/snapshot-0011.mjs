import { readFileSync, writeFileSync } from "node:fs";

const snap = JSON.parse(readFileSync("db/migrations/meta/0010_snapshot.json", "utf8"));

function col(name, type, notNull, extra = {}) {
  return { name, type, primaryKey: false, notNull, autoincrement: false, ...extra };
}
function table(name, columns, extra) {
  return {
    name,
    columns,
    indexes: extra.indexes ?? {},
    foreignKeys: extra.foreignKeys ?? {},
    compositePrimaryKeys: extra.compositePrimaryKeys,
    uniqueConstraints: extra.uniqueConstraints ?? {},
    checkConstraint: extra.checkConstraint ?? {},
  };
}
function pk(name) {
  return { [name]: { name, columns: name.endsWith("_id") && !name.includes("item") ? [name.replace(/_id$/, "").includes("submission") ? "submission_id" : "id"] : ["id"] } };
}
function fk(name, from, toTable, toCol, onDelete = "no action") {
  return {
    [name]: {
      name,
      tableFrom: from,
      tableTo: toTable,
      columnsFrom: [name.includes("submission_id") ? "submission_id" : name.includes("actor_id") ? "actor_id" : name.includes("updated_by") ? "updated_by" : name.includes("reviewed_by") ? "reviewed_by" : name.includes("item_id") ? "item_id" : "id"],
      columnsTo: [toCol],
      onDelete,
      onUpdate: "no action",
    },
  };
}

const id = () => col("id", "varchar(36)", true);
const created = () => col("created_at", "datetime(3)", true);

const tables = {
  estimate_dismissal: table(
    "estimate_dismissal",
    {
      id: id(),
      submission_id: col("submission_id", "varchar(36)", true),
      catalog_item_id: col("catalog_item_id", "varchar(36)", true),
      actor_id: col("actor_id", "varchar(36)", false),
      created_at: created(),
    },
    {
      indexes: { estimate_dismissal_uid: { name: "estimate_dismissal_uid", columns: ["submission_id", "catalog_item_id"], isUnique: true } },
      foreignKeys: {
        ...fk("estimate_dismissal_submission_id_submission_id_fk", "estimate_dismissal", "submission", "id", "cascade"),
        ...fk("estimate_dismissal_actor_id_user_id_fk", "estimate_dismissal", "user", "id", "set null"),
      },
      compositePrimaryKeys: { estimate_dismissal_id: { name: "estimate_dismissal_id", columns: ["id"] } },
    },
  ),
  estimate_generation: table(
    "estimate_generation",
    {
      submission_id: col("submission_id", "varchar(36)", true),
      status: col("status", "varchar(16)", true),
      error: col("error", "varchar(500)", false),
      note: col("note", "varchar(32)", false),
      hourly_rate: col("hourly_rate", "decimal(12,2)", false),
      version_id: col("version_id", "varchar(36)", true),
      catalog_revisions: col("catalog_revisions", "json", true),
      attempted_at: col("attempted_at", "datetime(3)", true),
      actor_id: col("actor_id", "varchar(36)", false),
    },
    {
      foreignKeys: {
        ...fk("estimate_generation_submission_id_submission_id_fk", "estimate_generation", "submission", "id", "cascade"),
        ...fk("estimate_generation_actor_id_user_id_fk", "estimate_generation", "user", "id", "set null"),
      },
      compositePrimaryKeys: { estimate_generation_submission_id: { name: "estimate_generation_submission_id", columns: ["submission_id"] } },
      checkConstraint: {
        estimate_generation_status_known: {
          name: "estimate_generation_status_known",
          value: "`estimate_generation`.`status` in ('ok', 'failed')",
        },
      },
    },
  ),
  estimate_review: table(
    "estimate_review",
    {
      id: id(),
      submission_id: col("submission_id", "varchar(36)", true),
      question_id: col("question_id", "varchar(64)", true),
      reviewed_by: col("reviewed_by", "varchar(36)", false),
      reviewed_at: col("reviewed_at", "datetime(3)", true),
    },
    {
      indexes: { estimate_review_uid: { name: "estimate_review_uid", columns: ["submission_id", "question_id"], isUnique: true } },
      foreignKeys: {
        ...fk("estimate_review_submission_id_submission_id_fk", "estimate_review", "submission", "id", "cascade"),
        ...fk("estimate_review_reviewed_by_user_id_fk", "estimate_review", "user", "id", "set null"),
      },
      compositePrimaryKeys: { estimate_review_id: { name: "estimate_review_id", columns: ["id"] } },
    },
  ),
  pricing_audit: table(
    "pricing_audit",
    {
      id: id(),
      actor_id: col("actor_id", "varchar(36)", false),
      kind: col("kind", "varchar(32)", true),
      item_id: col("item_id", "varchar(36)", false),
      detail: col("detail", "json", true),
      created_at: created(),
    },
    {
      indexes: { pricing_audit_created_idx: { name: "pricing_audit_created_idx", columns: ["created_at"], isUnique: false } },
      foreignKeys: { ...fk("pricing_audit_actor_id_user_id_fk", "pricing_audit", "user", "id", "set null") },
      compositePrimaryKeys: { pricing_audit_id: { name: "pricing_audit_id", columns: ["id"] } },
      checkConstraint: {
        pricing_audit_kind_known: {
          name: "pricing_audit_kind_known",
          value: "`pricing_audit`.`kind` in ('catalog_created', 'catalog_updated', 'catalog_deactivated', 'catalog_duplicated', 'rate_changed')",
        },
      },
    },
  ),
  pricing_catalog_item: table(
    "pricing_catalog_item",
    {
      id: id(),
      internal_name: col("internal_name", "varchar(120)", true),
      description_en: col("description_en", "varchar(255)", true),
      description_ar: col("description_ar", "varchar(255)", true),
      service_ids: col("service_ids", "json", true),
      active: col("active", "boolean", true, { default: true }),
      pricing_method: col("pricing_method", "varchar(16)", true),
      default_hours: col("default_hours", "decimal(10,2)", false),
      hourly_rate_override: col("hourly_rate_override", "decimal(12,2)", false),
      fixed_amount: col("fixed_amount", "decimal(12,2)", false),
      billing_frequency: col("billing_frequency", "varchar(16)", true),
      billing_party: col("billing_party", "varchar(16)", true),
      show_on_proposal: col("show_on_proposal", "boolean", true, { default: true }),
      internal_notes: col("internal_notes", "varchar(2000)", false),
      revision_number: col("revision_number", "int", true),
      created_at: created(),
      updated_at: col("updated_at", "datetime(3)", true),
    },
    {
      compositePrimaryKeys: { pricing_catalog_item_id: { name: "pricing_catalog_item_id", columns: ["id"] } },
      checkConstraint: {
        pricing_catalog_method_known: { name: "pricing_catalog_method_known", value: "`pricing_catalog_item`.`pricing_method` in ('hourly', 'fixed')" },
        pricing_catalog_frequency_known: { name: "pricing_catalog_frequency_known", value: "`pricing_catalog_item`.`billing_frequency` in ('once', 'monthly', 'yearly')" },
        pricing_catalog_party_known: { name: "pricing_catalog_party_known", value: "`pricing_catalog_item`.`billing_party` in ('effective', 'provider')" },
      },
    },
  ),
  pricing_catalog_revision: table(
    "pricing_catalog_revision",
    {
      id: id(),
      item_id: col("item_id", "varchar(36)", true),
      revision_number: col("revision_number", "int", true),
      snapshot: col("snapshot", "json", true),
      actor_id: col("actor_id", "varchar(36)", false),
      created_at: created(),
    },
    {
      indexes: { pricing_catalog_revision_uid: { name: "pricing_catalog_revision_uid", columns: ["item_id", "revision_number"], isUnique: true } },
      foreignKeys: {
        ...fk("pricing_catalog_revision_item_id_pricing_catalog_item_id_fk", "pricing_catalog_revision", "pricing_catalog_item", "id"),
        ...fk("pricing_catalog_revision_actor_id_user_id_fk", "pricing_catalog_revision", "user", "id", "set null"),
      },
      compositePrimaryKeys: { pricing_catalog_revision_id: { name: "pricing_catalog_revision_id", columns: ["id"] } },
    },
  ),
  pricing_setting: table(
    "pricing_setting",
    {
      id: col("id", "varchar(32)", true),
      hourly_rate: col("hourly_rate", "decimal(12,2)", false),
      updated_at: col("updated_at", "datetime(3)", true),
      updated_by: col("updated_by", "varchar(36)", false),
    },
    {
      foreignKeys: { ...fk("pricing_setting_updated_by_user_id_fk", "pricing_setting", "user", "id", "set null") },
      compositePrimaryKeys: { pricing_setting_id: { name: "pricing_setting_id", columns: ["id"] } },
    },
  ),
};

const line = snap.tables.estimate_line;
const createdAt = line.columns.created_at;
delete line.columns.created_at;
Object.assign(line.columns, {
  origin: col("origin", "varchar(32)", true, { default: "'manual'" }),
  catalog_item_id: col("catalog_item_id", "varchar(36)", false),
  catalog_revision: col("catalog_revision", "int", false),
  rule_ids: col("rule_ids", "json", false),
  sources: col("sources", "json", false),
  generated_at: col("generated_at", "datetime(3)", false),
  created_at: createdAt,
});
line.indexes.estimate_line_catalog_uid = {
  name: "estimate_line_catalog_uid",
  columns: ["submission_id", "catalog_item_id"],
  isUnique: true,
};
line.checkConstraint.estimate_line_origin_known = {
  name: "estimate_line_origin_known",
  value: "`estimate_line`.`origin` in ('generated', 'manual', 'manual_override')",
};
snap.tables.project_activity.checkConstraint.project_activity_kind_known.value =
  "`project_activity`.`kind` in ('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed')";

const merged = {};
for (const [key, value] of Object.entries(snap.tables)) {
  if (key === "estimate_line") {
    merged.estimate_dismissal = tables.estimate_dismissal;
    merged.estimate_generation = tables.estimate_generation;
  }
  merged[key] = value;
  if (key === "estimate_line") merged.estimate_review = tables.estimate_review;
  if (key === "password_reset") {
    merged.pricing_audit = tables.pricing_audit;
    merged.pricing_catalog_item = tables.pricing_catalog_item;
    merged.pricing_catalog_revision = tables.pricing_catalog_revision;
    merged.pricing_setting = tables.pricing_setting;
  }
}
snap.tables = merged;
snap.prevId = snap.id;
snap.id = "a9d4e2c7-5b18-4f63-8c20-6d1a0e9b4f77";
writeFileSync("db/migrations/meta/0011_snapshot.json", JSON.stringify(snap, null, 2) + "\n");
const journal = JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8"));
journal.entries.push({ idx: 11, version: "5", when: 1793874000000, tag: "0011_pricing_catalog", breakpoints: true });
writeFileSync("db/migrations/meta/_journal.json", JSON.stringify(journal, null, 2) + "\n");
