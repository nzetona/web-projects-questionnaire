# Project & Questionnaire Architecture Guide (Claude-Ready Spec)

> **Last updated:** 2026-12-30  
> This file reflects the **actual current codebase** (not the initial pre-scaffold plan). Share it with Claude when asking for **task breakdowns** — especially for adding a new **service**, its **steps**, **questions**, **options**, **conditional visibility rules**, **validation**, and **estimate rules** — so every generated task matches our real data model and validator.

For day-to-day setup, environment variables, deploy workflow, and QA checklist, see [HANDOVER.md](HANDOVER.md) and [README.md](README.md).

---

## 1. Current Project Overview & Tech Stack

This is a **bilingual (English / Arabic, LTR / RTL)** web-projects discovery questionnaire and internal **Staff Dashboard**.

- **Framework:** Next.js 16 (App Router), React, strict TypeScript
- **Runtime / Package manager:** Node 22, pnpm `10.13.1` (pinned in `package.json`)
- **UI & Styling:** Tailwind CSS v4 + shadcn/ui (Radix primitives, logical RTL styles), `next-intl` for UI chrome (`src/messages/`), `DirectionProvider` driven by locale (`ar` → `rtl`, `en` → `ltr`)
- **Database:** Drizzle ORM (`dialect: "mysql"`) + `mysql2`
  - Local dev: MAMP MySQL `8.0.44` on port `8889` (`DATABASE_URL`)
  - Production: TiDB Cloud Starter (TLS)
  - Tests: dedicated DB ending in `_test` (`TEST_DATABASE_URL`) with isolation guard
- **Auth:** Better Auth (Drizzle MySQL adapter), invite-only email/password, DB sessions, HttpOnly cookies, public sign-up disabled (`pnpm staff:bootstrap` creates the first admin)
- **Hosting & Storage:** Vercel (Node 22)
  - Approved proposal PDFs: Vercel Blob (`BLOB_READ_WRITE_TOKEN`) in production, `storage/proposals/` locally
  - Intake/brief PDFs: generated via Puppeteer (`PdfRenderer` interface) with embedded Arabic/Latin fonts
- **Email:** `nodemailer` / Resend behind `EMAIL_MODE` = `disabled` (default) | `mailpit` (local) | `live` (Resend + webhook `/api/webhooks/resend` + daily cron sweep `/api/cron/email-worker`)
- **Validation & Helpers:** `zod`, `libphonenumber-js` (E.164), `nanoid`, `decimal.js`, `node:crypto`
- **Testing:** Vitest (`pnpm test`), ESLint (`pnpm lint`), TypeScript (`pnpm exec tsc --noEmit`)

---

## 2. How the Application Works (Routes & Key Files)

### Public (Client-Facing)
- `/` (EN) and `/ar` (AR) — Landing page & service picker
- `/s/[slug]` (EN) and `/ar/s/[slug]` (AR) — Service-specific questionnaire flow with progress rail, per-tab `sessionStorage` attempt persistence, conditional questions, validation, review, and confirmation with reference code + PDF download grant

### Staff Dashboard (`/staff/*`)
- `/sign-in`, `/forgot-password`, `/reset-password`, `/confirm-email`, `/setup`
- `/staff` — Submissions Inbox (filters by stage/owner/type, summary counts for admins, owner-scoped queue for staff)
- `/staff/projects/[id]` — Project detail (brief answers, PDF download, internal notes, stage, estimate lines, pricing review, proposal revisions, email history)
- `/staff/pricing` — Global pricing catalog & estimate rules
- `/staff/questionnaire` — **Service Builder / Questionnaire Editor** (wizard stepper, collapsible steps, step outline, move-to-step, reorder warnings, clone draft, optimistic revision conflict check, validate & publish, version history & restore)
- `/staff/users` & `/staff/account` — Staff management & account settings

### Key API Routes
- **Public attempts & PDFs:**
  - `/api/attempts`, `/api/attempts/resume`, `/api/attempts/submit`
  - `/api/brief-pdf`, `/api/questionnaire-pdf`
- **Staff questionnaire APIs:**
  - `/api/staff/questionnaire/draft` (save draft with optimistic revision)
  - `/api/staff/questionnaire/publish` (validate + flip active published version pointer)
  - `/api/staff/questionnaire/versions`, `/api/staff/questionnaire/versions/[id]`
  - `/api/staff/questionnaire/restore`
- **Other staff APIs:**
  - `/api/staff/inbox/new`, `/api/staff/pricing/*`, `/api/staff/submissions/*`, `/api/staff/users/*`
- **Auth & background:**
  - `/api/auth/[...all]`, `/api/account`, `/api/setup`, `/api/password-reset`, `/api/password-reset/confirm`, `/api/email-change/confirm`
  - `/api/cron/email-worker`, `/api/webhooks/resend`

### Key Source Files Map
| Area | Files |
|---|---|
| Core types & limits | `src/features/questionnaire/types.ts` |
| Schema V2, validator, publish readiness, condition checks | `src/features/questionnaire/v2.ts` |
| Rule helpers (`estimateRulesOf`, `isQuestionActive`, etc.) | `src/features/questionnaire/rules.ts` |
| Answer validation | `src/features/questionnaire/validate.ts` |
| Service slug rules | `src/features/questionnaire/slugs.ts` |
| Version 1 seed / fixture | `src/features/questionnaire/seed.ts` |
| Rule evaluation & progress | `src/features/questionnaire/evaluate.ts`, `progress.ts` |
| Public form UI | `src/features/questionnaire/form.tsx`, `question-field.tsx`, `shell.tsx`, `confirmation.tsx` |
| Staff questionnaire editor | `src/features/staff/questionnaire-editor.tsx`, `questionnaire-table.tsx` |
| Server draft/publish/attempt/save | `src/server/questionnaire/` |
| DB schema | `src/server/db/schema.ts`, `pricing-tables.ts`, `auth-schema.ts` |
| Estimate rules & pricing | `src/features/estimates/suggest.ts`, `money.ts`, `validation.ts` |
| CLI scripts | `scripts/publish-questionnaire.mts`, `scripts/staff.mts`, `scripts/email-worker.mts` |

---

## 3. Questionnaire Data Model (`QuestionnaireV2`)

Every questionnaire version is stored as JSON with `schemaVersion: 2`.

```ts
type Localized = { en: string; ar: string };

type QuestionnaireV2 = {
  schemaVersion: 2;
  id: string;
  serviceLabel: Localized; // e.g. { en: "Service", ar: "الخدمة" }
  services: ServiceDefinition[];
  questions: QuestionDefinition[];
  steps: StepDefinition[];
  sharedLayout: {
    initial: StepPlacement[];  // Shared opening step(s) — currently "service"
    terminal: StepPlacement[]; // Shared closing step(s) — currently "timeline", "contact"
  };
  flows: FlowDefinition[];     // Per-service middle steps
  systemBindings: {
    serviceQuestionId: string;
    contactNameQuestionId: string;
    contactEmailQuestionId: string;
    companyNameQuestionId: Record<string, string>; // serviceId -> questionId
  };
  estimateRules?: EstimateRule[];
};
```

### Core Building Blocks

1. **Service (`ServiceDefinition`)**
   - `id`: stable string (e.g. `"business"`, `"ecommerce"`, or generated `type_<12chars>`)
   - `slug?`: URL slug for `/s/[slug]` and `/ar/s/[slug]` — lowercase letters, numbers, and hyphens only (`^[a-z0-9]+(?:-[a-z0-9]+)*$`), max `100` chars, unique across services
   - `label`: `{ en, ar }` (both required, non-empty)
   - `description`: `{ en, ar }` (both required, non-empty)
   - `active`: `boolean`
   - `order`: `number` (display sort order)

2. **Step (`StepDefinition`)**
   - `id`: stable string (e.g. `b_company`, or generated `step_<12chars>`)
   - `title`: `{ en, ar }` (both required)
   - `role`: `"initial" | "middle" | "terminal"`
   - `system?`: `"service" | "timeline" | "contact"` (required system steps must remain)

3. **Question (`QuestionDefinition`)**
   - `id`: stable string (e.g. `b_name`, or generated `q_<12chars>`)
   - `type`: one of the 9 `QuestionType` values below
   - `required`: `boolean`
   - `label`: `{ en, ar }` (both required)
   - `help?`: `{ en, ar }` (if present, both required)
   - `options?`: `{ value: string; label: Localized; description?: Localized }[]` (unique `value` per question)
   - `exclusive?`: `string[]` (for `multi_choice`: selecting an exclusive option forbids other options; max 1 exclusive selected)
   - `maxNormal?`: `number` (for `multi_choice`: max non-exclusive selections; integer `>= 1` and `<= options.length`)
   - `notice?`: `{ when: Condition; text: Localized }` (contextual notice shown when condition matches)
   - `requiresEstimateReview?`: `boolean`
   - `eligibleForEstimateRules?`: `boolean` (must be `true` for a question to be referenced by `estimateRules`)
   - `active?`: `boolean` (inactive questions cannot be referenced by active questions' conditions or estimate rules)

4. **Placement (`QuestionPlacement` / `StepPlacement` / `FlowDefinition`)**
   - Questions are defined once in `questions[]` and placed into steps via `{ questionId, visibleWhen }`.
   - Each service has a `FlowDefinition` (`{ serviceId, steps: StepPlacement[] }`) containing its `middle` steps.

---

## 4. Supported Question Types & Validation Limits

| `QuestionType` | Stored Value | Notes & Validation (`validate.ts`) |
|---|---|---|
| `single_choice_cards` | `string` (option `value`) | Card UI. Required for the system `service` selector question. |
| `single_choice` | `string` (option `value`) | Radio/single select. Value must match one of `options[].value`. |
| `multi_choice` | `string[]` (option `value`s) | Checkbox/multi select. Enforces `exclusive` and `maxNormal`. |
| `short_text` | `string` | Trimmed, max **250** chars (`LIMITS.shortText`). |
| `long_text` | `string` | Trimmed, max **5000** chars (`LIMITS.longText`). |
| `url` | `string` | Auto-prepends `https://` if missing, max **2048** chars (`LIMITS.url`), http/https only. |
| `url_list` | `[string, string, string]` | Exactly **3** URL slots (`LIMITS.urlSlots`); each non-empty slot validated as `url`. |
| `email` | `string` | Trimmed, max **254** chars (`LIMITS.email`), basic email regex. |
| `phone` | `string` | Stored as E.164 (`^\+[1-9]\d{1,14}$`), max **50** chars (`LIMITS.phone`). |

> **Important:** There is **no** file upload, date picker, numeric/slider, or matrix question type in the current schema. If a task needs one of those, flag it as a **schema/UI extension** before placing it in a service.

---

## 5. Conditional Logic Rules (Critical for Task Breakdowns)

### Supported Condition Operators
```ts
type Condition =
  | { op: "always" }
  | { op: "eq"; field: string; value: string }      // single-value field equals value
  | { op: "in"; field: string; values: string[] }   // single-value field is in values
  | { op: "has"; field: string; value: string }     // multi_choice includes value
  | { op: "any"; field: string; values: string[] }  // multi_choice includes any of values
  | { op: "and"; rules: Condition[] }
  | { op: "or"; rules: Condition[] };
```

### Operator Compatibility
- For `single_choice` and `single_choice_cards`: use **`eq`** or **`in`**.
- For `multi_choice`: use **`has`** or **`any`**.
- Every referenced option value must exist in the source question's `options[]` (or `services[].id` for the `service` selector).

### Mandatory Placement & Publishing Constraints (`v2.ts`)
When designing a service and its conditions, **every rule below is enforced** by `validateQuestionnaireV2` and `publishReadiness`:

1. **Single direct parent in the same step (publish blocker!):**  
   `findVisibilityConditionIssues` rejects any `visibleWhen` condition that:
   - References **more than 1 parent question** (`multi_parent`)
   - References a question in **another step** (`cross_step`)
   - References a question that appears **later in the same step** (`forward_reference`)
   - References **itself** (`self_reference`)
   - References an **unknown** question (`unknown_parent`)  
   *(Always place the controlling/parent question immediately before its dependent question(s) inside the same step.)*
2. **Notices (`question.notice.when`)** may reference the question itself or any earlier question in the flow.
3. **No duplicate IDs** across services, steps, questions, or option values within a question.
4. **No duplicate slugs** across services.
5. **Bilingual completeness:** every `en` and `ar` string must be non-empty (service label & description, step title, question label, help if used, notice text if used, option labels).
6. **System bindings required for every active service:**
   - The `service`, `timeline`, and `contact` system steps must exist and remain intact.
   - `serviceQuestionId` must stay a required, always-visible `single_choice_cards` on the `service` step.
   - `contactNameQuestionId` and `contactEmailQuestionId` must stay required and always visible on the `contact` step.
   - Every **active** service must have a `companyNameQuestionId[serviceId]` pointing to an active question placed in that service's flow (or shared steps).
7. **Active service must have content:** at least 1 step and at least 1 question in its flow.
8. **Estimate rule safety:** a question can be referenced by `estimateRules` only if `eligibleForEstimateRules: true` and `active !== false`.

---

## 6. Existing Services & Steps (From `seed.ts`)

### Shared Steps (do NOT duplicate inside a new service flow)
- **`service`** (`role: "initial"`, `system: "service"`) — "Service" / "الخدمة"
- **`timeline`** (`role: "terminal"`, `system: "timeline"`) — "Timeline" / "الجدول الزمني"
- **`contact`** (`role: "terminal"`, `system: "contact"`) — "Your Contact Information" / "معلومات التواصل"

### Existing Services & Their Middle Steps
1. **`business`** — slug: `business-informational-website`  
   "Business / Informational Website" / "موقع تعريفي / موقع شركة"
   - `b_company` — Your Company / شركتك
   - `b_branding` — Branding & Visual Identity / العلامة التجارية والهوية البصرية
   - `b_content` — Pages & Content / الصفحات والمحتوى
   - `b_features_step` — Features & Integrations / الميزات والتكاملات

2. **`ecommerce`** — slug: `e-commerce-online-store`  
   "E-commerce / Online Store" / "متجر إلكتروني"
   - `e_business` — Your Business / نشاطك التجاري
   - `e_products` — Products & Content / المنتجات والمحتوى
   - `e_design` — Design & Branding / التصميم والهوية
   - `e_operations` — Selling & Operations / البيع والعمليات
   - `e_delivery` — Delivery & Fulfillment / الشحن وتنفيذ الطلبات
   - `e_features_step` — Features & Integrations / الميزات والتكاملات

> Reuse these naming conventions (e.g. prefix IDs by service, keep slugs lowercase hyphenated, avoid colliding with `b_*` and `e_*` IDs).

---

## 7. How a New Service Is Added (Two Paths)

1. **Via the Staff Dashboard (`/staff/questionnaire`) — Preferred for content/services:**
   - Create a draft (cloned from the published version)
   - Add the new service (`label`, `description`, `slug`, `order`, `active`)
   - Add its middle steps and questions, set `visibleWhen` (single earlier parent in same step), mark `companyNameQuestionId` for the service
   - Preview EN & AR, save draft, run publish readiness checks, and publish (flips the active version pointer; existing in-progress tabs continue on the version they started with)
2. **Via Seed / Code (`src/features/questionnaire/seed.ts`) — For versioned defaults or fixtures:**
   - Add the service, steps, questions, `flow`, and `systemBindings.companyNameQuestionId[serviceId]`
   - Add/update tests in `tests/` (`questionnaire.test.ts`, `definition-v2.test.ts`, `question-visibility.test.ts`, etc.)
   - Run `pnpm exec tsc --noEmit`, `pnpm lint`, `pnpm test`
   - Publish via `pnpm questionnaire:publish`

---

## 8. Instructions for Claude: Expected Task Breakdown Format

When the manager gives you a new service brief (steps, questions, types, conditions), output a **structured, implementation-ready task breakdown** using this exact structure:

```markdown
## Service Metadata
- **id:** `<short_snake_id>`
- **slug:** `<lowercase-hyphen-slug>`
- **label:** `{ en: "...", ar: "..." }`
- **description:** `{ en: "...", ar: "..." }`
- **active:** `true`
- **companyNameQuestionId:** `<question_id_in_this_flow>`

## Steps (Middle Flow Only — `service`, `timeline`, `contact` are shared)
For each step:
### Step N: `<step_id>` — EN Title / AR Title
| Order | Question ID | Type | Required | Label (EN / AR) | Options (value: EN / AR) | Exclusive / maxNormal | Visible When (same-step earlier parent only!) | Help / Notice | Estimate Review / Rule Eligible |
|---|---|---|---|---|---|---|---|---|---|

## Validation & Edge-Case Checklist
- [ ] Every question uses one of the 9 supported `QuestionType` values (flag any unsupported type!)
- [ ] Every `visibleWhen` references **at most 1 earlier question in the same step**
- [ ] Operators match parent type (`eq`/`in` for single, `has`/`any` for multi)
- [ ] Every `en` and `ar` text is provided and non-empty
- [ ] No ID or slug collides with existing `business` / `ecommerce` / shared steps
- [ ] `companyNameQuestionId` is assigned and active inside this flow
- [ ] Any `estimateRules` suggestions list the exact `questionId`, option `value`, and catalog item needed

## Suggested Implementation Tasks (Small, Ordered PRs/Steps)
1. Confirm any missing AR translations, option values, or unsupported question types.
2. Add service, steps, questions, and `companyNameQuestionId` binding (either in `/staff/questionnaire` draft or `seed.ts`).
3. Verify conditional visibility, `exclusive` / `maxNormal`, and required rules in EN (LTR) & AR (RTL).
4. Add/update Vitest checks (if added in code) and run `tsc --noEmit`, `lint`, `test`.
5. Publish version and smoke-test `/s/<slug>` and `/ar/s/<slug>` end-to-end (submit + brief PDF).
```
