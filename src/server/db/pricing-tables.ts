import { sql } from "drizzle-orm";
import { boolean, check, datetime, decimal, index, int, json, mysqlTable, uniqueIndex, varchar } from "drizzle-orm/mysql-core";
import { user } from "./auth-schema.ts";

export const pricingSetting = mysqlTable("pricing_setting", {
  id: varchar("id", { length: 32 }).primaryKey(),
  hourlyRate: decimal("hourly_rate", { precision: 12, scale: 2 }),
  updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  updatedBy: varchar("updated_by", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
});

export const pricingCatalogItem = mysqlTable(
  "pricing_catalog_item",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    internalName: varchar("internal_name", { length: 120 }).notNull(),
    descriptionEn: varchar("description_en", { length: 255 }).notNull(),
    descriptionAr: varchar("description_ar", { length: 255 }).notNull(),
    serviceIds: json("service_ids").notNull(),
    active: boolean("active").notNull().default(true),
    archived: boolean("archived").notNull().default(false),
    pricingMethod: varchar("pricing_method", { length: 16 }).notNull(),
    defaultHours: decimal("default_hours", { precision: 10, scale: 2 }),
    hourlyRateOverride: decimal("hourly_rate_override", { precision: 12, scale: 2 }),
    fixedAmount: decimal("fixed_amount", { precision: 12, scale: 2 }),
    billingFrequency: varchar("billing_frequency", { length: 16 }).notNull(),
    billingParty: varchar("billing_party", { length: 16 }).notNull(),
    showOnProposal: boolean("show_on_proposal").notNull().default(true),
    internalNotes: varchar("internal_notes", { length: 2000 }),
    revisionNumber: int("revision_number").notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
    updatedAt: datetime("updated_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    check("pricing_catalog_method_known", sql`${table.pricingMethod} in ('hourly', 'fixed')`),
    check("pricing_catalog_frequency_known", sql`${table.billingFrequency} in ('once', 'monthly', 'yearly')`),
    check("pricing_catalog_party_known", sql`${table.billingParty} in ('effective', 'provider')`),
  ],
);

export const pricingCatalogRevision = mysqlTable(
  "pricing_catalog_revision",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    itemId: varchar("item_id", { length: 36 })
      .notNull()
      .references(() => pricingCatalogItem.id),
    revisionNumber: int("revision_number").notNull(),
    snapshot: json("snapshot").notNull(),
    actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [uniqueIndex("pricing_catalog_revision_uid").on(table.itemId, table.revisionNumber)],
);

export const pricingAudit = mysqlTable(
  "pricing_audit",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    actorId: varchar("actor_id", { length: 36 }).references(() => user.id, { onDelete: "set null" }),
    kind: varchar("kind", { length: 32 }).notNull(),
    itemId: varchar("item_id", { length: 36 }),
    detail: json("detail").notNull(),
    createdAt: datetime("created_at", { mode: "date", fsp: 3 }).notNull(),
  },
  (table) => [
    index("pricing_audit_created_idx").on(table.createdAt),
    check(
      "pricing_audit_kind_known",
      sql`${table.kind} in ('catalog_created', 'catalog_updated', 'catalog_deactivated', 'catalog_duplicated', 'catalog_archived', 'catalog_restored', 'rate_changed')`,
    ),
  ],
);
