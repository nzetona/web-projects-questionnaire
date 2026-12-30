# Handover — Effective Web Projects Questionnaire

Concise operational guide for the bilingual (EN/AR) project questionnaire and internal Staff Dashboard.

For the full `QuestionnaireV2` data model, question types, condition rules, publish constraints, and Claude-ready task breakdown template for adding new services, see [SPEC_REVIEW.md](SPEC_REVIEW.md).

## Architecture Overview

- **Public questionnaire (client-facing)**
  - `/` (EN) and `/ar` (AR): Landing and service picker.
  - `/s/[slug]` (EN) and `/ar/s/[slug]` (AR): Service-specific questionnaire flow with progress rail, attempt persistence in `sessionStorage`, conditional questions, and submission confirmation with reference code and PDF download grant.
- **Staff Dashboard (`/staff/*`)**
  - Sign-in at `/sign-in` (public sign-up disabled; bootstrap first admin via `pnpm staff:bootstrap`).
  - Covers Inbox, Project Detail (brief, notes, estimate, pricing review, proposals, email history), Global Pricing Catalog, Service Builder / Questionnaire Editor (wizard stepper, collapsible steps, step outline, move-to-step, reorder warnings), and Users / Account activity.
- **Key API routes**
  - Public attempts & PDFs: `/api/attempts`, `/api/attempts/resume`, `/api/attempts/submit`, `/api/brief-pdf`, `/api/questionnaire-pdf`
  - Auth & account: `/api/auth/[...all]`, `/api/account`, `/api/setup`, `/api/password-reset`, `/api/password-reset/confirm`, `/api/email-change/confirm`
  - Staff: `/api/staff/inbox/new`, `/api/staff/pricing/*`, `/api/staff/questionnaire/*`, `/api/staff/submissions/*`, `/api/staff/users/*`
  - Background email & webhooks: `/api/cron/email-worker` (daily safety-net sweep protected by `CRON_SECRET`), `/api/webhooks/resend` (bounce handling verified by `RESEND_WEBHOOK_SECRET`)

## Local Commands

Requires **Node 22** and **pnpm 10.13.1**.

```bash
pnpm install              # install dependencies
pnpm dev                  # start local Next.js dev server (http://localhost:3000)
pnpm exec tsc --noEmit    # type-check
pnpm lint                 # run ESLint
pnpm test                 # run Vitest suite (requires TEST_DATABASE_URL ending in _test)
pnpm build                # production build
pnpm db:migrate           # apply Drizzle migrations
pnpm questionnaire:publish # publish fixture questionnaire to local DB
pnpm email:work           # drain queued email jobs once and exit
```

## Required Environment Variables (Names Only)

Never commit `.env.local` or secret values. See `.env.example` for shapes.

- **Database:** `DATABASE_URL`, `TEST_DATABASE_URL` (optional in prod; required for DB tests), `APPLICATION_DATABASE_URL` (test isolation guard)
- **App & Auth:** `PUBLIC_APP_URL`, `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `STAFF_BOOTSTRAP_PASSWORD` (bootstrap CLI only)
- **Storage:** `BLOB_READ_WRITE_TOKEN` (Vercel Blob for approved proposal PDFs in prod; local fallback uses `PROPOSAL_STORAGE_DIR` / `storage/proposals/`), `PUPPETEER_SKIP_DOWNLOAD` (set `true` on Vercel)
- **Email & Workers:** `EMAIL_MODE` (`disabled` | `mailpit` | `live`), `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `TEAM_NOTIFY_EMAIL`, `RESEND_WEBHOOK_SECRET`, `CRON_SECRET`, `MAILPIT_HOST`, `MAILPIT_PORT`

## Recent Hardening & Staff UI Redesign

- **Hardening:** Drizzle schema & migration alignment with test isolation guard (`051b2bb`), rate limiting / password reset cooldown / bounded request bodies (`ebfad23`), email retry & worker improvements (`3ebccbb`), Chromium shutdown & render slot tightening (`8fafd65`), public i18n split & staff editor perf (`ca95751`), dependency audit fixes (`629ac76`).
- **UI/UX standards:** Added `.agent/skills/ui-ux-pro-max/SKILL.md` (`8690e44`) covering WCAG 2.2 AA contrast, RTL/logical CSS, `dir="ltr"` for technical fields, confirm dialogs, and `tabular-nums`.
- **Staff Dashboard redesign (Batches A–D):** Confirm dialogs and error handling (`e9b3475`), P1/P2 contrast/RTL/ARIA fixes (`0852471`, `1844024`), widened canvas & dark mode surfaces (`aa54517`), compact estimate columns & split timestamps (`1032985`), service wizard stepper & inline Depends on (`93347eb`), collapsible steps / outline / move-to-step / reorder warnings (`f9332fa`), and final pricing/review tabs, users activity, catalog bar, and questionnaire tables polish.

## Deploy Workflow (`dev` → `main`)

1. Develop and verify locally on `dev` (`tsc --noEmit`, `eslint`, `pnpm test`, `pnpm build`).
2. Commit and push `dev` to `origin/dev`.
3. Merge `dev` into `main` and push to `origin/main` (and `personal/main` mirror if configured).
4. Run `pnpm db:migrate` (and `pnpm questionnaire:publish` when publishing schema/fixture updates) against TiDB before deploys that require new columns. See [README.md](README.md) for email job recovery and migration rollback procedures.

## Manual QA Checklist

- [ ] **Public EN/AR submit:** Complete `/` and `/ar` service flows, verify conditional fields, submit, copy reference code, and download brief PDF.
- [ ] **Staff Inbox / Project / Estimate / Proposals:** Open a submission, verify received timestamp, add internal note, edit estimate line, submit for pricing review, and inspect proposal revisions.
- [ ] **Service Wizard & Reorder:** Create/edit a service step, collapse/expand steps, jump via step outline, move a question to another step, and trigger reorder warning.
- [ ] **Mobile `390px`:** Check landing, questionnaire steps, confirmation, and key staff screens for horizontal overflow and comfortable tap targets.
- [ ] **Themes & RTL:** Spot-check Light and Dark modes on Staff Dashboard and RTL alignment on `/ar`, `/ar/s/[slug]`, and Arabic staff views.
