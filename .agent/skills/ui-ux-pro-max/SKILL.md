---
name: ui-ux-pro-max
description: Enforceable UI/UX, accessibility (WCAG 2.2 AA), RTL/bilingual (EN/AR), theme, form/mutation safety, and data-density standards for all frontend work in this Next.js App Router + Tailwind v4 + Radix/shadcn codebase (Public Questionnaire and Dense Staff Dashboard).
---

# UI/UX Pro Max Standards

Apply these rules to every frontend, component, layout, and styling change across both the **Public Questionnaire** and the **Dense Staff Dashboard** (Next.js App Router, Tailwind v4, Radix/shadcn, Bilingual EN/AR with RTL, Light & Dark modes).

## 1. Accessibility (WCAG 2.2 AA — Web)

- **Contrast:** Maintain minimum **4.5:1** contrast for text and **3:1** for UI components and borders, verified independently in both **Light** and **Dark** modes.
- **Icon-only buttons:** Every icon-only button must have an accessible name (`aria-label`) and a visible `focus-visible` ring.
- **Decorative icons:** Mark decorative icons with `aria-hidden="true"`.
- **Inline form errors:** Render validation and submission errors with `role="alert"` and associate them with their control using `aria-invalid` and `aria-describedby`.
- **Dialogs & Escape key:**
  - Read-only dialogs: never block `Escape`.
  - Edit dialogs: let `Escape` invoke the dirty-checked close handler (do not silently ignore `Escape`).
- **Custom tablists & pickers:** Implement full keyboard navigation — roving `tabIndex`, `aria-controls`, `role="tabpanel"` / `role="listbox"`, RTL-aware `Arrow` keys, and `Enter` to select/activate.
- **Status indicators:** Never convey status by color alone; always pair color with text or an icon badge.

## 2. RTL (Arabic) & Bilingual Integrity

- **Logical CSS properties only:** Use `ms-`, `me-`, `ps-`, `pe-`, `start-`, `end-`, `text-start`, `text-end`. Never use physical `ml-`, `mr-`, `left-`, `right-`, or `text-left`.
- **Directional icons:** Mirror directional icons with `rtl:rotate-180`. Never hardcode literal LTR arrows (`→`).
- **LTR technical content:** Wrap emails, URLs, slugs, and technical IDs in `dir="ltr"` with `min-w-0 [overflow-wrap:anywhere]`.

## 3. Forms, Modals & Mutation Safety

- **Unsaved changes:** Multi-field edit dialogs must track dirty state and prompt via `useConfirmDialog()` before discarding unsaved changes.
- **Destructive actions:** Visually separate delete/remove actions (`variant="destructive"` or inside a row menu) and require confirmation via `useConfirmDialog()`.
- **Async mutations:** Always use `try / catch / finally`, check `response.ok`, reset pending state inside `finally`, and surface errors with `role="alert"`.
- **Scoped pending state:** Scope pending flags per row or action (never lock unrelated controls globally) and set `aria-busy` on the pending control/region.

## 4. Hierarchy, Theme & Data Density

- **Primary CTA:** Use only **one** primary CTA per view or empty state.
- **Numeric alignment:** Apply `tabular-nums` to all prices, counts, version numbers, and timestamps.
- **Button icons:** Use `data-icon="inline-start"` on leading button icons (never invalid Tailwind classes like `inline-start`).
- **Sticky headers & columns:** Use opaque or high-opacity backgrounds (`bg-background/90`, opaque `group-hover:bg-muted`) and `scroll-pt-*` offsets so scrolled text never bleeds behind controls or obscures focus rings.
- **Required view states:** Verify **empty**, **loading**, **error**, **disabled**, and responsive viewports (**`390px`**, **`768px`**, **`1024px`**) on every screen.
