# Plan for the Effective questionnaire

PROJECT_SPEC_V2 is ready to scaffold locally. The dashboard uses shadcn/ui with RTL, adding only the components each screen needs. The database is treated as MySQL 8.0, the current 8.0 line, matching the local MAMP server. Deployment still waits on the host gates.

V2 supersedes the first brief. The earlier structural gaps are now written into the behavior: each form tab has its own hashed attempt credential, which is the idempotency key, POST uses that attempt's published version after a newer version is activated, the confirmation screen appears only after the save commits, intake PDFs are regenerated, approved proposal PDFs are retained, both PDF templates are replaceable files, drafts use an optimistic revision, publication flips one pointer in the same transaction, money is DECIMAL with half-up line rounding, email has disabled, Mailpit, and live modes, and VAT stays off until a written policy exists.

Local scaffolding is not blocked. Migrations and deployment are blocked on purpose by the gate table.

## Blocks local scaffolding

Nothing. These can proceed while the host checks are pending:

- Next.js App Router app, strict TypeScript, pnpm, and a provisional Node pin in `engines` and a local version file
- Tailwind and shadcn/ui initialized with `rtl: true`. Copy components into `src/components/ui` only as each screen needs them
- Questionnaire contract, pure rule evaluator, and clearly marked fixtures
- A replaceable local Arabic PDF prototype (shaping, bidi, embedded fonts, multi-page breaks)

Staff sessions stay behind the migration gate. Add them only after the engine is confirmed and before any dashboard data is exposed.

Provisional assumption: the pinned Node version is the local LTS until the hosting account reports its runtime. The stack section asks for a production-compatible pin, and the gate table says to scaffold before that runtime is known. The gate table wins for now.

## Blocks migrations

The production engine is treated as MySQL 8.0, the current 8.0 line. That matches the local MAMP server, MySQL 8.0.44 on port 8889. MySQL 5.7 stays unselected. The local server reports `sql_mode` `ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION`, `utf8mb4` / `utf8mb4_0900_ai_ci`, and InnoDB dynamic rows on a 16KB page. A full index can be 3072 bytes, so the `varchar(255)` unique keys fit. The app uses a dedicated `questionnaire` database and user on that port. The first migration is written for this engine.

Two product confirms should stay out of the first migration:

- Declined is still a proposal. The stage column should be an extensible string with a check that lists only New Discovery, Call Scheduled, Proposal Sent, and Onboarded. Add Declined later if the team confirms it.
- The scheduled call is still day-versus-time. Omit that column from the first submission table. Add a DATE or a UTC instant with the scheduling work, after the team confirms which one they use.

Later, not in the first migration: the email-job unique key should be one row per approved revision, recipient, and job type, with retries updating that row. The linked question id on an estimate line should be the stable string from the definition JSON, not a foreign key to a questions table.

## Blocks deployment

Run each hosting check at the milestone the spec names. Local scaffold, the contract, fixtures, and the Arabic PDF prototype proceed while those checks are pending.

- Before SQL migrations: confirm the engine, version, SQL mode, utf8mb4, and index limits.
- Before the production PDF renderer is chosen: the subdomain can run the production Next.js process on the account's Node, and the candidate renderer finishes Arabic, mixed-script, multi-page output inside the host timeout.
- Before proposal storage and live email: private storage survives a redeploy, a cron or other one-shot worker exists, and outbound mail to internal recipients works.
- At deployment: HTTPS, backups with a tested restore, staging credentials, and deployment plus rollback instructions. The internal send test is the last check before live email.

Local Chromium can prototype both PDF templates. It becomes the production renderer only after the renderer milestone. Proposal PDF bytes on the host wait for the storage check. The review and pricing flow can still be built locally against a local private directory.

The spec's final deployment list repeats checks that its gate table schedules earlier. Run each check at the gate that names it.

## Missing acceptance criteria

- An invalid POST does not consume the attempt, so the visitor can correct the form and submit the same attempt.
- Two concurrent POSTs of the same attempt and payload create one submission and return one receipt.
- A different payload on an already consumed attempt returns a conflict and does not create a second submission.
- Repeating the same valid payload reissues the download grant. The public reference never authorizes a download.
- A PDF render failure leaves that one submission in place and the retry button downloads it.
- Saving a stale draft revision returns a conflict and leaves the newer draft unchanged.
- A failed or bounced proposal send does not insert a second job and does not move the stage backward. A retry reuses the approved snapshot and stored PDF. The stage becomes Proposal Sent only after provider acceptance.
- The client proposal document contains no hours, rates, or internal notes.

Each form tab keeps its own attempt. The credential lives in that tab's sessionStorage, and a second tab receives a new attempt instead of replacing the first. The server stores only the hash, the bound version, expiry, the canonical digest, and the resulting submission id. The raw secret stays out of URLs and logs. The download grant is issued to the saved submission and held by the confirmation view in the tab that saved it.

## Questionnaire seed

QUESTIONNAIRE_SPEC.md plus CURSOR_QUESTIONNAIRE_CONFIRMATIONS.md is the version 1 seed. The confirmation file wins where wording or rules differ. Stable IDs and stored option values stay unchanged.

Confirmed: the business existing URL is required for redesign or improvement, and the e-commerce current URL stays optional. Saudi Arabia alone hides country pricing and import duties. Wholesale questions stay on the Features step. Business audience keeps one nonexclusive Other / Not sure option. Business style allows two choices, and e-commerce style allows one. The social-link labels, the Arabic for “What do you sell?”, the two style translations, the “Choose up to 2 options.” help text, and the timeline-and-cost notice are approved.

## Still open

- Declined, call day versus call time, and VAT treatment.
- The questionnaire editor clones a version and can add questions, reorder them, change which fields are required, edit conditions, and edit bilingual copy and options. It previews both flows in both languages and publishes through the existing validator. A stale draft save conflicts.
- Field max lengths can live on the fixture definition. A honeypot and IP rate limit are still worth adding on the public form.

## Dashboard

The admin UI is shadcn/ui on Tailwind, with Radix primitives. Initialize it with `rtl: true` so installed components use logical styles. `DirectionProvider` follows the active language: Arabic is `rtl`, English is `ltr`.

[dashboard-01](https://ui.shadcn.com/view/new-york-v4/dashboard-01) and [sidebar-07](https://ui.shadcn.com/view/new-york-v4/sidebar-07) are visual references. Do not run `shadcn add dashboard-01`. That block copies a chart, a demo table, and sample data this admin does not use. Add one component at a time. The CLI may also copy the primitives that component requires, such as the sheet and tooltip used by the sidebar.

- Admin shell: `sidebar`, `button`, `separator`, `input`, `dropdown-menu`, and `avatar`.
- Inbox: `table`, `badge`, `select`, and `dialog`.
- Later project screens: `tabs`, `textarea`, and `sonner`.
- Staff sign-in: `label`, `input`, and `button` on a small card. Not a full login block.
- Public form: it may reuse `button`, `input`, `label`, and `radio-group`. The step flow still calls the shared rule evaluator.

After the inbox exists, show an admin-only summary from the submissions table: counts by website type, language, and stage, as numbers. Add the shadcn `chart` component for one website-type bar only if those numbers are hard to scan. A monthly series waits until several months of rows exist. Staff see their own queue, not the agency-wide totals. Check the sidebar in Arabic after it is added. Pagination and a calendar get the same check if they are added later.

## Libraries

Provisional Node pin is 22. Next.js 16.4 supports it, and a cPanel account is more likely to offer 22 than the newer 24 LTS. Change the pin when the host reports its runtime.

Application:

- pnpm, pinned in `packageManager`, with `pnpm-lock.yaml` committed. `next` 16.4, `react`, and `typescript` in strict mode. App Router, `output: "standalone"` so the cPanel process is one Node server and does not depend on pnpm symlinks.
- `tailwindcss` for layout, with shadcn/ui as specified in the Dashboard section.
- `next-intl` for interface chrome only. Questionnaire wording stays in the versioned definition.
- `zod` for external input, contact fields, and the publish-time definition check.
- No form-builder library. The step UI calls the shared rule evaluator.

Data, after the engine check:

- `drizzle-orm` and `drizzle-kit`, dialect `mysql`, reviewed SQL in `db/migrations`.
- `mysql2` as the driver. MariaDB uses this same dialect. Generated SQL is reviewed against the confirmed version before it is committed, including index length and `RENAME` versus `CHANGE`.
- Money columns stay `DECIMAL` in MySQL. Arithmetic uses `decimal.js`, half-up to two places per line, then the lines are summed.

Staff access, after migrations:

- `better-auth` with its Drizzle MySQL adapter. Invite-only email and password, database sessions, HttpOnly cookies, and revocation by deleting the session row. Public sign-up stays disabled. Password hashing stays inside Better Auth so the app does not add a native crypto module.
- Session foreign keys are `varchar(36)`, matching the reviewed MySQL schema. Better Auth's generator has emitted `TEXT` keys that MySQL rejects.

PDF and mail:

- `puppeteer` is the PDF library for both documents, behind a small `PdfRenderer` interface. The local prototype uses Chromium. Production keeps that implementation only after the renderer milestone. Arabic and Latin fonts ship with the app (Noto Naskh Arabic and Noto Sans) and the HTML embeds them.
- The questionnaire template and the proposal template are separate replaceable HTML files. Either can be customized without changing the renderer or the other template. The renderer only receives document data and returns bytes.
- The proposal template is the customizable file. It draws the placeholder header and footer, client name, language direction, deliverables, public prices, scope, timeline, exclusions, terms, and totals by cadence and currency. Hours, rates, and internal notes never enter that data. An admin previews that exact file. On approval the bytes are stored, and a later template change does not alter a sent proposal.
- Intake PDFs use the same renderer and are regenerated from the saved answers. They do not use the proposal template.
- `nodemailer` behind `EMAIL_MODE`: `disabled`, `mailpit`, or `live`. `disabled` is the default and creates no jobs. `mailpit` delivers only to local Mailpit. `live` is real delivery and stays unavailable until the storage, worker, and internal-send checks have passed. Templates are server-rendered HTML functions, one structure for English and one for Arabic.
- The worker is a Node script that claims outbox rows and exits. Cron starts it. There is no separate queue broker.

Small, specific helpers:

- `libphonenumber-js` to store phone numbers as E.164.
- `nanoid` with an alphabet that omits ambiguous characters for the public reference.
- `node:crypto` for attempt secrets, download grants, and their hashes.

Tests and local services:

- `vitest` for rules, pricing, authorization, and intake conflicts.
- `playwright` for both languages, both website types, and the staff URL check.
- `eslint` with `eslint-config-next`.
- MAMP supplies the local MySQL or MariaDB server. The Next.js app connects to its port with a dedicated database and user. Apache and PHP in MAMP stay unused. Mailpit, when email testing starts, is a separate local program. Dates shown to staff use `Intl` in `Asia/Dubai`.

Rate limits and the attempt lock are SQL in the server module. The condition engine stays a typed TypeScript function, covered by the same tests as the publisher.

## Build steps

One step at a time. Each step is verified before the next starts. Migrations wait for the engine check. Dashboard components are added in the step that first shows them.

### App and form, no database

1. Start MAMP and use its MySQL or MariaDB server as the local database, so it is ready when the real questions and conditions arrive. Record the server version and port. Scaffold Next.js 16, strict TypeScript, pnpm, a provisional Node 22 pin, ESLint, and a README with the setup commands. Pin pnpm with the `packageManager` field and commit `pnpm-lock.yaml`. After install, verify the resolved versions of Next.js, React, TypeScript, Tailwind, and the shadcn CLI against those pins. Allow Puppeteer's install script. Deploy the Next.js standalone output so the host does not need pnpm's symlinked `node_modules`. The first committed migration still waits for the confirmed production engine and a matching local server.
2. Initialize Tailwind and shadcn with `rtl: true`. Add `DirectionProvider` and `next-intl` so the chrome can switch between English and Arabic.
3. Write the questionnaire types, the condition model, and the pure rule evaluator. Hidden answers drop out of later rules.
4. Add a clearly marked fixture for both website types and both languages. The publisher rejects colliding IDs, missing translations, and circular rules.
5. Build the public form: language and website type, steps, Back, field validation, review, and confirmation. Reuse button, input, label, and radio group.
6. Add the replaceable questionnaire HTML template, Noto fonts, and a local Puppeteer render. Check Arabic, mixed script, long answers, and page breaks. This does not select the production renderer. That host check runs at its own milestone, before the production renderer is chosen.

### Database and staff sign-in

7. Treat the production engine as MySQL 8.0 and record its SQL mode, utf8mb4, and index limits from the matching local server. Point the app at the MAMP server on port 8889, with a dedicated database and user. Add Mailpit separately when email testing starts.
8. Write the first reviewed migration: staff and session tables, questionnaire version, one active-version pointer, submission, attempt, and download grant. Stage is an extensible string. Leave out Declined and the call-date column. Generate the Better Auth schema and commit the SQL only after its key columns are `varchar(36)`, not `TEXT`.
9. Add Better Auth: bootstrap command, sign-in, sign-out, deactivation, and session revocation. The sign-in screen is a small card of label, input, and button.
10. Publish the fixture through the real publisher into the local database. New form visits bind to that published version.

### Saving a brief

11. On opening the form, issue an attempt credential into that tab's sessionStorage, bound to the published version. A second tab gets its own attempt and does not replace the first.
12. On POST, lock that tab's attempt, validate on the server, and save one New Discovery submission. The same payload returns the same receipt. A different payload conflicts. An invalid post leaves the attempt unused.
13. Show the real confirmation only after the save transaction commits. A failed save stays on the form. The download grant belongs to that saved submission and that tab. Regenerate the PDF. A render failure keeps the saved brief and shows Retry.
14. Cover both languages, both website types, hidden answers, duplicate and concurrent posts, and the default of no email.

### Admin inbox

15. Add the sidebar shell: sidebar, button, separator, input, dropdown menu, and avatar. Check it in Arabic.
16. Add the inbox table, badge, select, and dialog. Admins filter by stage, owner, and website type. Counts for type, language, and stage sit above the table.
17. Admins assign an owner, add notes, and change stage. Notes and stage changes are separate from the original answers.
18. Staff can open only assigned projects. A direct URL to another owner's project is denied. Downloads follow the same check.

### Estimates and proposals

19. Add estimate lines with DECIMAL amounts. Round each line half-up to two places and sum the rounded lines. Provider-direct charges stay out of the amount due to Effective.
20. Build the client proposal projection and its own replaceable HTML template. Preview the PDF. Hours, rates, and internal notes are absent. Customizing this template does not change the questionnaire template.
21. Before proposal PDFs are stored on the host, run the production-renderer check and the private-storage check at those milestones. Staff submit a frozen revision. An admin returns it or approves it. Any edit creates a new revision. Store the approved PDF bytes in private storage.
22. Add the email outbox and a one-shot worker. `EMAIL_MODE` defaults to `disabled`. Local tests use `mailpit`. `live` stays off until the worker and outbound-mail checks at the live-email milestone have passed. One job exists per recipient, and a retry reuses the approved file. Proposal Sent is set only after provider acceptance.
23. Add password recovery on the same outbox.

### Questionnaire editor, then launch

24. Add the version editor: clone the previous definition, add and reorder questions, change required fields, edit conditions, and edit bilingual copy and options. Preview all four combinations and publish through the existing validator. A stale draft save conflicts.
25. Confirm a visitor who started on the old version can still submit it after a newer version is active.
26. Run the deployment milestone: HTTPS, backups, a tested restore, rollback instructions, and an internal send test. Switch to `live` email only after that test. The engine, renderer, storage, and cron checks have already run at their own milestones.
