import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sql = readFileSync(new URL("../db/migrations/0000_initial.sql", import.meta.url), "utf8");

describe("first migration", () => {
  it("keeps auth ids and user foreign keys as varchar(36)", () => {
    expect(sql).toContain("`id` varchar(36) NOT NULL");
    expect(sql).toContain("`user_id` varchar(36) NOT NULL");
    expect(sql).not.toMatch(/`id` text/i);
    expect(sql).not.toMatch(/`user_id` text/i);
  });

  it("limits the first stage list and leaves out the call date", () => {
    expect(sql).toContain(
      "`stage` in ('New Discovery', 'Call Scheduled', 'Proposal Sent', 'Onboarded')",
    );
    expect(sql).not.toContain("Declined");
    expect(sql).not.toMatch(/call_date|call_at|scheduled_at/i);
  });

  it("uses one publication row instead of a partial unique index", () => {
    expect(sql).toContain("`questionnaire_publication`.`id` = 'current'");
    expect(sql).not.toMatch(/WHERE .*active/i);
  });

  it("updates user status check constraint to include archived in migration 0018", () => {
    const migration18 = readFileSync(new URL("../db/migrations/0018_archive_user.sql", import.meta.url), "utf8");
    expect(migration18).toContain("DROP CHECK `user_status_known`");
    expect(migration18).toContain("CHECK (`status` in ('invited', 'active', 'deactivated', 'archived'))");
  });

  it("adds archived to pricing_catalog_item and updates pricing_audit check in migration 0019", () => {
    const migration19 = readFileSync(new URL("../db/migrations/0019_archive_catalog_item.sql", import.meta.url), "utf8");
    expect(migration19).toContain("ALTER TABLE `pricing_catalog_item` ADD `archived` boolean DEFAULT false NOT NULL;");
    expect(migration19).toContain("DROP CHECK `pricing_audit_kind_known`");
    expect(migration19).toContain("catalog_archived");
    expect(migration19).toContain("catalog_restored");
  });

  it("adds brief_receipt and brief_notification email job types in migration 0020", () => {
    const migration20 = readFileSync(new URL("../db/migrations/0020_brief_receipt_email.sql", import.meta.url), "utf8");
    expect(migration20).toContain("DROP CHECK `email_job_type_known`");
    expect(migration20).toContain("DROP CHECK `email_job_shape`");
    expect(migration20).toContain("brief_receipt");
    expect(migration20).toContain("brief_notification");
  });
});
