# Effective web projects questionnaire

Local app for the bilingual project questionnaire. Local development uses MAMP MySQL 8.0.44 on port 8889, treated as the current MySQL 8.0 line. Production runs on Vercel with TiDB Cloud Starter. Email stays disabled unless `EMAIL_MODE` is `mailpit` (local Mailpit) or `live` (Resend with `RESEND_API_KEY` and `EMAIL_FROM`). `pnpm email:work` drains queued jobs once and exits. A reset request creates no job while email is off or unconfigured.

## Setup

Node 22 is required. The package manager is pnpm 10.13.1, pinned in `package.json`.

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

Open http://localhost:3000. The local connection is the dedicated `questionnaire` user on `127.0.0.1:8889`, in `.env.local`. `.env.example` shows the URL shape.

Create the first admin only when no staff account exists. Set `STAFF_BOOTSTRAP_PASSWORD` for that command:

```bash
STAFF_BOOTSTRAP_PASSWORD="a long password" pnpm staff:bootstrap -- admin@example.com "Admin Name"
pnpm staff:deactivate -- admin@example.com
pnpm staff:revoke -- admin@example.com
```

Staff sign in at http://localhost:3000/sign-in. The signed-in shell is a sidebar with the inbox entry, account menu, and an English or Arabic direction. Public sign-up is disabled. Deactivation deletes that person's sessions.

Publish the fixture into the local database. New visits use that published version, and running it again keeps the previous version while pointing new visits at the new one:

```bash
pnpm questionnaire:publish
```

Opening the form issues an attempt for that browser tab. The raw secret stays in the tab's sessionStorage. The database stores only its hash, the published version, and a 14-day expiry. Another tab receives its own attempt. Reloading the same tab keeps the original one, including after a newer version is published.

Submitting that attempt saves one New Discovery brief. The same answers return the same reference. Different answers conflict, and an invalid submit leaves the attempt unused. The confirmation appears after the save commits. Its download grant is kept in the tab; the public reference does not authorize a download. A failed PDF leaves the saved brief in place.

```bash
pnpm lint
pnpm build
```

Production is a Vercel project on Node 22. Set `DATABASE_URL` to the TiDB TLS connection string, `PUBLIC_APP_URL` and `BETTER_AUTH_URL` to the same `https://` origin, `BETTER_AUTH_SECRET`, and `BLOB_READ_WRITE_TOKEN` from the Vercel Blob store. To enable live email via Resend on Vercel, set `EMAIL_MODE=live`, `RESEND_API_KEY`, `EMAIL_FROM` (and optional `EMAIL_REPLY_TO`), `RESEND_WEBHOOK_SECRET` (for `/api/webhooks/resend` `email.bounced` events), and `CRON_SECRET` (for the daily `/api/cron/email-worker` safety-net sweep in `vercel.json`; queued requests also drain immediately via Next.js `after()`). Otherwise leave `EMAIL_MODE=disabled`. Approved proposal PDFs go to the private Blob store. Locally they stay in `storage/proposals/`. On Vercel, set `PUPPETEER_SKIP_DOWNLOAD=true` so `pnpm install` skips downloading the heavy local Chromium binary during the build. Run `pnpm db:migrate`, `pnpm staff:bootstrap`, and `pnpm questionnaire:publish` against the TiDB URL before the first deploy. The Vercel build does not migrate. MAMP's Apache and PHP are not used.

Database tests require `TEST_DATABASE_URL`. Its database name must end in `_test` and must be a different database from `DATABASE_URL`. Create that database before the suite and grant the application user access to it only; the suite does not create or write the application database. It migrates and publishes its fixture only in the test database, then checks that the application database was not written. `EMAIL_MODE` stays `disabled` unless a local Mailpit check sets it to `mailpit` for that process, or a production Resend environment sets `EMAIL_MODE=live` with `RESEND_API_KEY` and `EMAIL_FROM`.

## Email job recovery

The worker claims one due job at a time. Each claim receives a unique `claim_token` and a two-minute lease. Preparation uses that token. Immediately before the provider call, the worker atomically checks ownership and an unexpired lease, sets `delivery_uncertain`, stores `dispatch_token` equal to the claim token, and renews the lease for a five-minute dispatch window. Accept, fail, retry, and project activity updates require the claim token, with late acceptance allowed against the same `dispatch_token` after lease expiry. Expired open-dispatch claims are marked failed and are not reclaimed. Legacy `sending` rows with a null `claim_expires_at` are not selected.

Stop the worker before changing job rows.

**Open dispatch.** Lease expiry alone does not make a potentially active send safe to retry. While `dispatch_token` is set, automatic reclaim and admin retry stay blocked. Confirming that the provider did not accept the previous message is not enough; the admin must also confirm the old worker has stopped (`dispatchAbandoned`) before another send is queued. Claim tokens alone are not exactly-once delivery. When a stalled worker later receives provider acceptance against the original `dispatch_token`, that evidence is retained without starting a second provider call. In `live` mode, Resend sends include `Idempotency-Key` keyed by `dispatch_token`.

**Uncertain delivery.** `delivery_uncertain` is true, or the job is `failed` with an error beginning `Uncertain delivery:` or `The email provider did not confirm delivery.` The provider may already have accepted the message. The worker marks an expired uncertain claim `failed` and does not send it. A public password-reset request does not queue that message again. An admin retry asks the server to confirm that the provider did not accept the previous message, and that any open dispatch has stopped. Without those confirmations the server leaves the job unchanged. With them, the server queues the message again and records the confirmation in project activity or account activity. A bounced message can be retried without that confirmation because the provider accepted it and then reported the bounce. Password-reset, invitation, and email-change jobs keep any token already issued.

**Legacy stuck jobs.** These are `sending` rows with `claim_expires_at` null, left by a worker from before claims expired. The current worker does not claim them, and the dashboard send action does not change a `sending` job. Close one without sending:

```sql
UPDATE email_job
SET status = 'failed',
    error = 'Interrupted before delivery was confirmed. Not sent again.',
    claim_token = NULL,
    updated_at = CURRENT_TIMESTAMP(3)
WHERE id = 'job-id'
  AND status = 'sending'
  AND claim_expires_at IS NULL;
```

Retry one only when you know the provider did not accept it. Set `status` to `queued`, `delivery_uncertain` to 0, `claim_expires_at`, `claim_token`, and `next_attempt_at` to null, and `error` to null, for that job id. Leave `attempts` as stored so the five-attempt limit still applies.

## Rollback

Roll the review-fix code and migration `0013_review_fixes` back together. The new code reads `submission.estimate_revision` and the email claim columns. Dropping those columns while that code is running makes requests fail. Stop the app and the email worker, check out the previous code, and apply the SQL below before starting that code.

Before dropping anything, copy the recovery list. Those flags disappear with the columns, and the previous worker has no uncertain-delivery check:

```sql
SELECT id, status, job_type, attempts, claim_expires_at, delivery_uncertain, error
FROM email_job
WHERE status = 'sending'
   OR delivery_uncertain = 1
   OR error LIKE 'Uncertain delivery:%';
```

Do not requeue those job ids after the rollback. The column drop does not change answers, catalog prices, publications, proposal files, or job status. `estimate_revision` returns to an untracked value, so the pricing-review guard is gone with the previous code.

With no app or worker connected:

```sql
ALTER TABLE email_job DROP CHECK email_job_attempts_nonnegative;
ALTER TABLE email_job
  DROP COLUMN claim_expires_at,
  DROP COLUMN attempts,
  DROP COLUMN next_attempt_at,
  DROP COLUMN delivery_uncertain;
ALTER TABLE submission DROP COLUMN estimate_revision;
DELETE FROM __drizzle_migrations WHERE created_at = 1793876000000;
```

The delete removes only the `0013_review_fixes` journal row. Leave it in place if the columns stay. After both the code and the columns are back, `pnpm db:migrate` on the previous code finds nothing to apply. A later return to this code reapplies `0013_review_fixes` because that journal row is gone. Restore the copied job list before enabling a worker.

### `0014_uncertain_resend` and audit history

Prefer leaving migration `0014_uncertain_resend` applied when rolling the application code back alone. The older code does not write `email_resend_confirmed`, and keeping the wider activity check preserves existing confirmation rows as audit evidence.

If the check constraint itself must be rolled back, use this order only on a disposable database first, never on the live application database while validating the procedure:

1. Stop the application and worker.
2. Export and verify the complete audit records.
3. Remove only the verified archived rows.
4. Restore the previous constraint.
5. Update only the verified matching migration journal entry.

```sql
SELECT id, submission_id, actor_id, kind, detail, created_at
FROM project_activity
WHERE kind = 'email_resend_confirmed'
ORDER BY created_at, id;
```

Write that result to a durable archive file and confirm the row count matches before continuing. Example archive path: `storage/audit/email_resend_confirmed-YYYYMMDD.json`. Adding the narrower check before deleting those rows fails while any `email_resend_confirmed` row remains.

```sql
DELETE FROM project_activity WHERE kind = 'email_resend_confirmed';
ALTER TABLE project_activity DROP CHECK project_activity_kind_known;
ALTER TABLE project_activity ADD CONSTRAINT project_activity_kind_known CHECK (`kind` in ('owner_changed', 'stage_changed', 'revision_submitted', 'revision_approved', 'revision_returned', 'email_queued', 'email_accepted', 'email_failed', 'email_bounced', 'estimate_generated', 'estimate_regenerated', 'estimate_line_added', 'estimate_overridden', 'estimate_line_removed', 'estimate_review_completed'));
```

Inspect the journal before removing it:

```sql
SELECT id, hash, created_at
FROM __drizzle_migrations
WHERE created_at = 1793877000000
ORDER BY id;
```

Delete only the exact journal `id` for migration tag `0014_uncertain_resend`. To restore the archived rows after returning to this code and reapplying that migration, insert the archived values unchanged. Do not requeue uncertain or stuck email jobs while an older worker is running.

### `0015_claim_ownership`

This additive column is `email_job.claim_token`. Roll it back with the ownership-aware worker code removed and the worker stopped:

```sql
ALTER TABLE email_job DROP COLUMN claim_token;
```

Inspect and remove only the exact journal row for tag `0015_claim_ownership`:

```sql
SELECT id, hash, created_at
FROM __drizzle_migrations
WHERE created_at = 1793878000000
ORDER BY id;
```

### `0016_open_dispatch`

This additive column is `email_job.dispatch_token`. Roll it back only with the open-dispatch worker and admin confirmations removed and the worker stopped:

```sql
ALTER TABLE email_job DROP COLUMN dispatch_token;
```

Inspect and remove only the exact journal row for tag `0016_open_dispatch`:

```sql
SELECT id, hash, created_at
FROM __drizzle_migrations
WHERE created_at = 1793879000000
ORDER BY id;
```

### `0017_service_direct_links`

Set `PUBLIC_APP_URL` to the trusted public origin (`https://...`, required in production with no `localhost` or `BETTER_AUTH_URL` fallback; in development/test only, falls back to `BETTER_AUTH_URL`, then `http://localhost:3000`) so staff copy-link actions and canonical redirects never rely on unvalidated `Host` headers.

Migration `0017_service_direct_links` is backward-compatible: it adds nullable `attempt.locked_service_id` and the `service_slug` registry table without rewriting historical `questionnaire_version` JSON, `submission`, `estimate_line`, or `proposal_revision` rows. Existing pre-slug live publications automatically register their derived current slugs lazily on first read or on the next publish.

Stop the application before rolling back both code and schema:

```sql
DROP TABLE service_slug;
ALTER TABLE attempt DROP COLUMN locked_service_id;
```

Inspect and remove only the exact journal row for tag `0017_service_direct_links`:

```sql
SELECT id, hash, created_at
FROM __drizzle_migrations
WHERE created_at = 1793880000000
ORDER BY id;
```
