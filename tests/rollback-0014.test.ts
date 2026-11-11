import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { afterAll, describe, expect, it } from "vitest";
import { mysqlTarget } from "../src/server/db/isolation";

const NARROW_KINDS =
  "('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed')";
const WIDE_KINDS =
  "('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'email_resend_confirmed', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed')";

describe("0014 rollback SQL order", () => {
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const activityTable = `rollback_0014_activity_${suffix}`;
  const journalTable = `rollback_0014_journal_${suffix}`;
  let connection: mysql.Connection | undefined;

  afterAll(async () => {
    if (!connection) return;
    try {
      await connection.query(`DROP TABLE IF EXISTS \`${activityTable}\``);
      await connection.query(`DROP TABLE IF EXISTS \`${journalTable}\``);
    } finally {
      await connection.end();
    }
  });

  it("deletes confirmation rows before restoring the narrower constraint", async () => {
    const testUrl = process.env.TEST_DATABASE_URL;
    if (!testUrl) throw new Error("TEST_DATABASE_URL is required.");
    const target = mysqlTarget(testUrl);
    expect(target.database.endsWith("_test")).toBe(true);

    const application = process.env.APPLICATION_DATABASE_URL;
    if (application) {
      expect(target.database).not.toBe(mysqlTarget(application).database);
    }

    connection = await mysql.createConnection(testUrl);
    const db = connection;
    const [rows] = await db.query("SELECT DATABASE() AS name");
    const name = Array.isArray(rows) && rows[0] && typeof rows[0] === "object" && "name" in rows[0] ? String(rows[0].name) : "";
    expect(name).toBe(target.database);

    await db.query(`
      CREATE TABLE \`${activityTable}\` (
        id varchar(36) NOT NULL,
        submission_id varchar(36) NOT NULL,
        actor_id varchar(36),
        kind varchar(64) NOT NULL,
        detail json,
        created_at datetime(3) NOT NULL,
        PRIMARY KEY (id),
        CONSTRAINT \`${activityTable}_kind\` CHECK (kind in ${WIDE_KINDS})
      )
    `);
    await db.query(`
      CREATE TABLE \`${journalTable}\` (
        id varchar(36) NOT NULL,
        hash text NOT NULL,
        created_at bigint,
        PRIMARY KEY (id)
      )
    `);

    const activityId = randomUUID();
    const journalId = randomUUID();
    await db.query(
      `INSERT INTO \`${activityTable}\` (id, submission_id, actor_id, kind, detail, created_at)
       VALUES (?, ?, NULL, 'email_resend_confirmed', CAST(? AS JSON), NOW(3))`,
      [activityId, randomUUID(), JSON.stringify({ providerNotAccepted: true })],
    );
    await db.query(`INSERT INTO \`${journalTable}\` (id, hash, created_at) VALUES (?, '0014', 1793877000000)`, [journalId]);

    const [exported] = await db.query(
      `SELECT id, submission_id, actor_id, kind, detail, created_at
       FROM \`${activityTable}\`
       WHERE kind = 'email_resend_confirmed'
       ORDER BY created_at, id`,
    );
    expect(Array.isArray(exported) && exported).toHaveLength(1);

    await db.query(`ALTER TABLE \`${activityTable}\` DROP CHECK \`${activityTable}_kind\``);
    await expect(
      db.query(`ALTER TABLE \`${activityTable}\` ADD CONSTRAINT \`${activityTable}_kind\` CHECK (kind in ${NARROW_KINDS})`),
    ).rejects.toThrow();
    // Put the wider check back so the documented delete-then-restore sequence can run.
    await db.query(`ALTER TABLE \`${activityTable}\` ADD CONSTRAINT \`${activityTable}_kind\` CHECK (kind in ${WIDE_KINDS})`);

    // Documented order: verify archive, delete rows, restore constraint, update journal.
    await db.query(`DELETE FROM \`${activityTable}\` WHERE kind = 'email_resend_confirmed'`);
    await db.query(`ALTER TABLE \`${activityTable}\` DROP CHECK \`${activityTable}_kind\``);
    await db.query(`ALTER TABLE \`${activityTable}\` ADD CONSTRAINT \`${activityTable}_kind\` CHECK (kind in ${NARROW_KINDS})`);
    await db.query(`DELETE FROM \`${journalTable}\` WHERE id = ?`, [journalId]);

    const [remaining] = await db.query(`SELECT id FROM \`${activityTable}\` WHERE kind = 'email_resend_confirmed'`);
    expect(Array.isArray(remaining) && remaining).toHaveLength(0);
    const [journal] = await db.query(`SELECT id FROM \`${journalTable}\` WHERE created_at = 1793877000000`);
    expect(Array.isArray(journal) && journal).toHaveLength(0);

    await expect(
      db.query(
        `INSERT INTO \`${activityTable}\` (id, submission_id, actor_id, kind, detail, created_at)
         VALUES (?, ?, NULL, 'email_resend_confirmed', CAST(? AS JSON), NOW(3))`,
        [randomUUID(), randomUUID(), JSON.stringify({ providerNotAccepted: true })],
      ),
    ).rejects.toThrow();
  });
});
