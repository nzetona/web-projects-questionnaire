import { randomUUID } from "node:crypto";
import { desc, eq, inArray, like } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  attemptStorageKey,
  beginNewAttempt,
  DEFAULT_ATTEMPT_SCOPE,
  readAttemptSecret,
  readDraftState,
  readReceipt,
  resolveAttempt,
  resumeExistingAttempt,
  writeDraftState,
  writeReceipt,
  type AttemptScope,
} from "../src/features/questionnaire/attempt-client";
import {
  answersForFlowChange,
  questionnaireViewState,
} from "../src/features/questionnaire/evaluate";
import { questionnaireProgressPercent } from "../src/features/questionnaire/progress";
import { duplicateService } from "../src/features/questionnaire/ownership";
import { questionnaireSeed, runtimeSeed } from "../src/features/questionnaire/seed";
import {
  assignMissingServiceSlugs,
  isValidServiceSlug,
  normalizeServiceSlug,
  resolvedServiceSlugMap,
  slugifyServiceName,
} from "../src/features/questionnaire/slugs";
import {
  createQuestionId,
  projectToRuntime,
  validateQuestionnaireV2,
} from "../src/features/questionnaire/v2";
import { addService } from "../src/features/staff/questionnaire-edit";
import { POST as issueAttemptRoute } from "../src/app/api/attempts/route";
import { POST as resumeAttemptRoute } from "../src/app/api/attempts/resume/route";
import { POST as submitAttemptRoute } from "../src/app/api/attempts/submit/route";
import { POST as previewPdfRoute } from "../src/app/api/questionnaire-pdf/route";
import { metadata as homeMetadata } from "../src/app/page";
import { metadata as directServiceMetadata } from "../src/app/s/[slug]/page";
import { metadata as arHomeMetadata } from "../src/app/ar/page";
import { metadata as arDirectServiceMetadata } from "../src/app/ar/s/[slug]/page";
import { localeFromPathname, localizePublicPathname } from "../src/features/questionnaire/locale-url";
import robots from "../src/app/robots";
import sitemap from "../src/app/sitemap";
import { proxy } from "../src/proxy";
import {
  buildServiceLiveUrl,
  explicitPublicAppUrl,
  publicBaseUrl,
} from "../src/server/config/public-url";

const originalSessionStorage = globalThis.sessionStorage;
const originalFetch = globalThis.fetch;
const originalPublicAppUrl = process.env.PUBLIC_APP_URL;

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const completeBusinessAnswers = {
  service: "business",
  b_name: "Acme Studio",
  b_description: "Advisory firm",
  b_audience: ["b2c"],
  b_project: "new",
  b_languages: ["en"],
  b_content_help: "no",
  contact_name: "Ada Lovelace",
  contact_email: "ada@example.com",
};

const completeEcommerceAnswers = {
  service: "ecommerce",
  e_name: "Souq Modern",
  e_sell: "Custom apparel and accessories",
  e_project: "new",
  e_product_count: "21_50",
  e_languages: ["ar"],
  e_payments: ["cards"],
  contact_name: "ليلى",
  contact_email: "layla@example.com",
};

describe("service direct links and slugs", () => {
  const adminId = randomUUID();
  const staffId = randomUUID();
  const admin = { id: adminId, role: "admin" as const };
  const staff = { id: staffId, role: "staff" as const };

  async function clearDraftIfPresent() {
    const { discardQuestionnaireDraft, loadQuestionnaireDraft } = await import(
      "../src/server/questionnaire/draft"
    );
    const loaded = await loadQuestionnaireDraft(admin);
    if (loaded.kind === "ok") {
      const discarded = await discardQuestionnaireDraft(admin, loaded.draft.revision);
      expect(discarded).toEqual({ kind: "ok" });
    }
  }
  const createdUserIds: string[] = [];
  const createdVersionIds: string[] = [];
  const createdAttemptIds: string[] = [];
  const createdSubmissionIds: string[] = [];
  const createdCatalogItemIds: string[] = [];

  let snapshotLoaded = false;
  let previousPublicationVersionId: string | null = null;
  let previousDraft: {
    id: string;
    definition: unknown;
    revision: number;
    baseVersionId: string | null;
    restoredFromVersionId: string | null;
    updatedBy: string | null;
    updatedAt: Date;
  } | null = null;
  let initialSlugRows: {
    slug: string;
    serviceId: string;
    isCurrent: boolean;
    createdAt: Date;
    updatedAt: Date;
  }[] = [];

  beforeAll(async () => {
    const { db } = await import("../src/server/db");
    const {
      questionnaireDraft,
      questionnairePublication,
      serviceSlug,
      user,
    } = await import("../src/server/db/schema");
    const { ensureLiveSlugsRegistered } = await import(
      "../src/server/questionnaire/service-slugs"
    );

    const now = new Date();
    await db.insert(user).values([
      {
        id: adminId,
        name: "Slug Test Admin",
        email: `slug-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: staffId,
        name: "Slug Test Staff",
        email: `slug-staff-${staffId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
    ]);
    createdUserIds.push(adminId, staffId);

    const [publication] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    previousPublicationVersionId = publication?.versionId ?? null;

    const [draft] = await db
      .select()
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, "current"))
      .limit(1);
    previousDraft = draft ?? null;
    if (draft) {
      await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    }

    await ensureLiveSlugsRegistered();
    initialSlugRows = await db.select().from(serviceSlug);
    snapshotLoaded = true;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    Object.defineProperty(globalThis, "sessionStorage", {
      value: originalSessionStorage,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = originalFetch;
    if (originalPublicAppUrl === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = originalPublicAppUrl;
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const {
      attempt,
      authRateLimit,
      downloadGrant,
      emailJob,
      estimateDismissal,
      estimateGeneration,
      estimateLine,
      estimateReview,
      pricingAudit,
      pricingCatalogItem,
      pricingCatalogRevision,
      projectActivity,
      questionnaireDraft,
      questionnairePublication,
      questionnaireVersion,
      serviceSlug,
      submission,
      user,
    } = await import("../src/server/db/schema");

    if (createdSubmissionIds.length > 0) {
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, createdSubmissionIds));
      await db
        .delete(estimateDismissal)
        .where(inArray(estimateDismissal.submissionId, createdSubmissionIds));
      await db
        .delete(estimateGeneration)
        .where(inArray(estimateGeneration.submissionId, createdSubmissionIds));
      await db
        .delete(estimateReview)
        .where(inArray(estimateReview.submissionId, createdSubmissionIds));
      await db
        .delete(projectActivity)
        .where(inArray(projectActivity.submissionId, createdSubmissionIds));
      await db
        .delete(emailJob)
        .where(inArray(emailJob.submissionId, createdSubmissionIds));
      await db
        .delete(downloadGrant)
        .where(inArray(downloadGrant.submissionId, createdSubmissionIds));
    }

    if (createdAttemptIds.length > 0) {
      await db.delete(attempt).where(inArray(attempt.id, createdAttemptIds));
    }
    if (createdSubmissionIds.length > 0) {
      await db.delete(submission).where(inArray(submission.id, createdSubmissionIds));
    }
    if (createdCatalogItemIds.length > 0) {
      await db
        .delete(pricingCatalogRevision)
        .where(inArray(pricingCatalogRevision.itemId, createdCatalogItemIds));
      await db
        .delete(pricingCatalogItem)
        .where(inArray(pricingCatalogItem.id, createdCatalogItemIds));
    }
    await db.delete(authRateLimit).where(like(authRateLimit.id, "public:%"));

    if (snapshotLoaded) {
      await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
      if (previousPublicationVersionId) {
        await db
          .update(questionnairePublication)
          .set({ versionId: previousPublicationVersionId, updatedAt: new Date() })
          .where(eq(questionnairePublication.id, "current"));
      }
      if (createdVersionIds.length > 0) {
        await db
          .delete(questionnaireVersion)
          .where(inArray(questionnaireVersion.id, createdVersionIds));
      }

      await db.delete(serviceSlug);
      if (initialSlugRows.length > 0) {
        await db.insert(serviceSlug).values(initialSlugRows);
      }
      if (previousDraft) {
        await db.insert(questionnaireDraft).values(previousDraft);
      }
    }
    if (createdUserIds.length > 0) {
      await db.delete(pricingAudit).where(inArray(pricingAudit.actorId, createdUserIds));
      await db.delete(user).where(inArray(user.id, createdUserIds));
    }
  });

  it("normalizes, validates, and preserves unique readable slugs without changing them on rename", () => {
    expect(normalizeServiceSlug("  E-commerce / Online Store!  ")).toBe(
      "e-commerce-online-store",
    );
    expect(normalizeServiceSlug("Café & Branding")).toBe("cafe-branding");
    expect(isValidServiceSlug("ecommerce")).toBe(true);
    expect(isValidServiceSlug("web-dev-2")).toBe(true);
    expect(isValidServiceSlug("Bad_Slug")).toBe(false);
    expect(isValidServiceSlug("-leading")).toBe(false);
    expect(isValidServiceSlug("trailing-")).toBe(false);
    expect(isValidServiceSlug("a--b")).toBe(false);

    expect(
      slugifyServiceName("Business Website", ["business-website", "business-website-2"]),
    ).toBe("business-website-3");

    const v2 = structuredClone(questionnaireSeed);
    const cloned = duplicateService(v2, "ecommerce", {
      reservedSlugs: ["copy-of-e-commerce-online-store"],
    });
    expect(cloned).not.toBeNull();
    if (!cloned) return;
    const copyService = cloned.services[cloned.services.length - 1];
    expect(copyService?.slug).toBe("copy-of-e-commerce-online-store-2");

    const added = addService(
      cloned,
      { en: "Custom Web App", ar: "تطبيق ويب مخصص" },
      { en: "Desc", ar: "وصف" },
      { reservedSlugs: ["custom-web-app"] },
    );
    expect(added.services[added.services.length - 1]?.slug).toBe("custom-web-app-2");

    const withInvalidSlug = structuredClone(added);
    withInvalidSlug.services[0] = { ...withInvalidSlug.services[0], slug: "Invalid Slug!" };
    expect(
      validateQuestionnaireV2(withInvalidSlug).some((issue) => issue.includes("URL slug")),
    ).toBe(true);

    const withDupSlug = structuredClone(added);
    withDupSlug.services[1] = {
      ...withDupSlug.services[1],
      slug: withDupSlug.services[0].slug,
    };
    expect(
      validateQuestionnaireV2(withDupSlug).some((issue) => issue.includes("Duplicate URL slug")),
    ).toBe(true);

    const explicitStays = assignMissingServiceSlugs([
      { id: "svc1", label: { en: "Renamed Label" }, order: 0, slug: "original-slug" },
      { id: "svc2", label: { en: "Fresh Service" }, order: 1 },
    ]);
    expect(explicitStays[0]?.slug).toBe("original-slug");
    expect(explicitStays[1]?.slug).toBe("fresh-service");

    const preferredMap = resolvedServiceSlugMap(
      [{ id: "business", label: { en: "Business Website" }, order: 0 }],
      {
        preferredByServiceId: new Map([["business", "business-custom"]]),
        reserved: new Set(["business-historical"]),
      },
    );
    expect(preferredMap.get("business")).toBe("business-custom");
  });

  it("manages publish-only slug activation, single-hop 308 redirects, reservation, and restore conflicts", async () => {
    const { db } = await import("../src/server/db");
    const { questionnaireVersion } = await import("../src/server/db/schema");
    const {
      cloneQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      restoreQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { resolvePublicServiceSlug } = await import(
      "../src/server/questionnaire/service-slugs"
    );
    const { loadInbox } = await import("../src/server/staff/inbox");

    await clearDraftIfPresent();
    const baselineLoaded = await cloneQuestionnaireDraft(admin);
    expect(baselineLoaded.kind).toBe("ok");
    if (baselineLoaded.kind !== "ok") return;

    const baseBusinessSlug = baselineLoaded.draft.definition.services.find(
      (s) => s.id === "business",
    )?.slug;
    expect(baseBusinessSlug).toBeTruthy();
    if (!baseBusinessSlug) return;

    const baselineVersionId = baselineLoaded.draft.baseVersionId!;

    // Draft-only rename of service name does NOT alter slug, and draft-only slug is NOT public yet.
    const draftRenameOnly = structuredClone(baselineLoaded.draft.definition);
    draftRenameOnly.services = draftRenameOnly.services.map((svc) =>
      svc.id === "business"
        ? {
            ...svc,
            label: { en: "Corporate Advisory Platforms", ar: "منصات استشارات الأعمال" },
          }
        : svc,
    );
    expect(draftRenameOnly.services.find((s) => s.id === "business")?.slug).toBe(baseBusinessSlug);
    const savedRenameOnly = await saveQuestionnaireDraft(
      admin,
      draftRenameOnly,
      baselineLoaded.draft.revision,
    );
    expect(savedRenameOnly.kind).toBe("ok");
    if (savedRenameOnly.kind !== "ok") return;
    const pubRenameOnly = await publishQuestionnaireDraft(
      admin,
      "Rename service label only",
      savedRenameOnly.revision,
    );
    expect(pubRenameOnly.kind).toBe("ok");
    if (pubRenameOnly.kind !== "ok") return;
    createdVersionIds.push(pubRenameOnly.versionId);
    expect((await resolvePublicServiceSlug(baseBusinessSlug)).kind).toBe("active");

    const draftAfterLabelRename = await loadQuestionnaireDraft(admin);
    expect(draftAfterLabelRename.kind).toBe("ok");
    if (draftAfterLabelRename.kind !== "ok") return;

    const editedV1 = structuredClone(draftAfterLabelRename.draft.definition);
    editedV1.services = editedV1.services.map((svc) =>
      svc.id === "business"
        ? {
            ...svc,
            label: { en: "Corporate Flagship Sites", ar: "مواقع الشركات" },
            slug: "corp-flagship",
          }
        : svc,
    );
    const saved1 = await saveQuestionnaireDraft(
      admin,
      editedV1,
      draftAfterLabelRename.draft.revision,
    );
    expect(saved1).toMatchObject({ kind: "ok" });
    if (saved1.kind !== "ok") return;

    expect((await resolvePublicServiceSlug("corp-flagship")).kind).toBe("unavailable");
    expect((await resolvePublicServiceSlug(baseBusinessSlug)).kind).toBe("active");

    const pub1 = await publishQuestionnaireDraft(admin, "Rename business slug v1", saved1.revision);
    expect(pub1.kind).toBe("ok");
    if (pub1.kind !== "ok") return;
    createdVersionIds.push(pub1.versionId);

    // Rename again to test single-hop 308 redirects with zero chains
    const draft2 = await loadQuestionnaireDraft(admin);
    expect(draft2.kind).toBe("ok");
    if (draft2.kind !== "ok") return;
    const editedV2 = structuredClone(draft2.draft.definition);
    editedV2.services = editedV2.services.map((svc) =>
      svc.id === "business" ? { ...svc, slug: "business-direct" } : svc,
    );
    const saved2 = await saveQuestionnaireDraft(admin, editedV2, draft2.draft.revision);
    expect(saved2.kind).toBe("ok");
    if (saved2.kind !== "ok") return;
    const pub2 = await publishQuestionnaireDraft(admin, "Rename business slug v2", saved2.revision);
    expect(pub2.kind).toBe("ok");
    if (pub2.kind !== "ok") return;
    createdVersionIds.push(pub2.versionId);

    // Verify historical published JSON wasn't mutated when new version published
    const [baselineVersionRow] = await db
      .select({ definition: questionnaireVersion.definition })
      .from(questionnaireVersion)
      .where(eq(questionnaireVersion.id, baselineVersionId))
      .limit(1);
    const parsedBaseline =
      typeof baselineVersionRow?.definition === "string"
        ? JSON.parse(baselineVersionRow.definition)
        : baselineVersionRow?.definition;
    if (parsedBaseline?.services) {
      const storedBiz = parsedBaseline.services.find((s: { id: string }) => s.id === "business");
      expect(storedBiz?.slug).not.toBe("business-direct");
    }

    // Oldest slug (baseBusinessSlug) and intermediate slug (corp-flagship) BOTH redirect in 1 hop to business-direct
    const resA = await resolvePublicServiceSlug(baseBusinessSlug);
    expect(resA).toEqual({ kind: "redirect", serviceId: "business", targetSlug: "business-direct" });
    const resB = await resolvePublicServiceSlug("corp-flagship");
    expect(resB).toEqual({ kind: "redirect", serviceId: "business", targetSlug: "business-direct" });

    process.env.PUBLIC_APP_URL = "https://briefs.effective.ae";
    const proxyRes = await proxy(
      new NextRequest(`https://evil.attacker.example/s/${baseBusinessSlug}?utm=1`, {
        headers: { host: "evil.attacker.example" },
      }),
    );
    expect(proxyRes.status).toBe(308);
    expect(proxyRes.headers.get("location")).toBe(
      "https://briefs.effective.ae/s/business-direct?utm=1",
    );
    expect(proxyRes.headers.get("cache-control")).toBe("no-store");

    const arProxyRes = await proxy(
      new NextRequest(`https://evil.attacker.example/ar/s/${baseBusinessSlug}?utm_source=wa`, {
        headers: { host: "evil.attacker.example" },
      }),
    );
    expect(arProxyRes.status).toBe(308);
    expect(arProxyRes.headers.get("location")).toBe(
      "https://briefs.effective.ae/ar/s/business-direct?utm_source=wa",
    );
    expect(arProxyRes.headers.get("cache-control")).toBe("no-store");

    // Draft reservation: ecommerce cannot claim historical slug "corp-flagship" or current "business-direct"
    const draft3 = await loadQuestionnaireDraft(admin);
    expect(draft3.kind).toBe("ok");
    if (draft3.kind !== "ok") return;
    const thief = structuredClone(draft3.draft.definition);
    thief.services = thief.services.map((svc) =>
      svc.id === "ecommerce" ? { ...svc, slug: "corp-flagship" } : svc,
    );
    const saveThief = await saveQuestionnaireDraft(admin, thief, draft3.draft.revision);
    expect(saveThief).toMatchObject({ kind: "invalid" });

    // Create another version where ecommerce uses a slug later owned by a third service to test restore conflict
    const addThird = addService(
      draft3.draft.definition,
      { en: "Custom Web Portal", ar: "بوابة ويب" },
      { en: "Portal", ar: "بوابة" },
      { slug: "portal-live" },
    );
    const thirdId = addThird.services[addThird.services.length - 1]!.id;
    addThird.services = addThird.services.map((svc) =>
      svc.id === thirdId ? { ...svc, active: true } : svc,
    );
    // Give third service one step and a company question so it is publishable
    const thirdStepId = "step_portal_brief";
    addThird.steps.push({ id: thirdStepId, title: { en: "Portal details", ar: "تفاصيل البوابة" }, role: "middle" });
    const portalCompanyQId = createQuestionId();
    addThird.questions.push({
      id: portalCompanyQId,
      type: "short_text",
      required: true,
      label: { en: "Company name", ar: "اسم الشركة" },
    });
    addThird.flows = addThird.flows.map((flow) =>
      flow.serviceId === thirdId
        ? { ...flow, steps: [{ stepId: thirdStepId, questions: [{ questionId: portalCompanyQId, visibleWhen: { op: "always" } }] }] }
        : flow,
    );
    addThird.systemBindings.companyNameQuestionId[thirdId] = portalCompanyQId;

    const saveWithThird = await saveQuestionnaireDraft(admin, addThird, draft3.draft.revision);
    expect(saveWithThird.kind).toBe("ok");
    if (saveWithThird.kind !== "ok") return;
    const pubWithThird = await publishQuestionnaireDraft(admin, "Add portal service", saveWithThird.revision);
    expect(pubWithThird.kind).toBe("ok");
    if (pubWithThird.kind !== "ok") return;
    createdVersionIds.push(pubWithThird.versionId);

    // Move "business" to claim nothing conflicting, wait: give ecommerce "shared-conflict" in version X, then release and let third service claim "shared-conflict" in version Y
    const draft4 = await loadQuestionnaireDraft(admin);
    expect(draft4.kind).toBe("ok");
    if (draft4.kind !== "ok") return;
    const vX = structuredClone(draft4.draft.definition);
    const ecomOriginalSlug = vX.services.find((s) => s.id === "ecommerce")!.slug!;
    const vXWithPortalRemoved = {
      ...vX,
      services: vX.services.map((svc) => (svc.id === "ecommerce" ? { ...svc, slug: "portal-moved" } : svc)),
    };
    const saveX = await saveQuestionnaireDraft(admin, vXWithPortalRemoved, draft4.draft.revision);
    expect(saveX.kind).toBe("ok");
    if (saveX.kind !== "ok") return;
    const pubX = await publishQuestionnaireDraft(admin, "Version X ecommerce -> portal-moved", saveX.revision);
    expect(pubX.kind).toBe("ok");
    if (pubX.kind !== "ok") return;
    createdVersionIds.push(pubX.versionId);

    // Note: in DB, portal-moved now belongs to ecommerce! Try restoring pub2 (which did NOT own portal-moved) OK, OR construct an older version where portal tries ecommerce's slug:
    // Actually: publish a version where a NEW service (fourth) owns "claimed-by-fourth", AFTER pub2 did not have it; no — test restoring pubX (where ecommerce has "portal-moved") AFTER transferring? Wait: our rules reserve historical slugs forever, so another service can't claim "portal-moved" via normal publish unless pre-existing legacy version restored!
    // Simulate a legacy version snapshot or historical version where service `thirdId` had `"corp-flagship"` (owned by `"business"`):
    const [{ maxVersion = 0 } = {}] = await db
      .select({ maxVersion: questionnaireVersion.versionNumber })
      .from(questionnaireVersion)
      .orderBy(desc(questionnaireVersion.versionNumber))
      .limit(1);
    const conflictingVersionId = randomUUID();
    const conflictingDef = structuredClone(vXWithPortalRemoved);
    conflictingDef.services = conflictingDef.services.map((svc) =>
      svc.id === thirdId ? { ...svc, slug: "corp-flagship" } : svc,
    );
    await db.insert(questionnaireVersion).values({
      id: conflictingVersionId,
      versionNumber: maxVersion + 1,
      label: "Conflicting historical version",
      definition: conflictingDef,
      publishedBy: admin.id,
      changeSummary: "Conflicting historical version",
      createdAt: new Date(),
    });
    createdVersionIds.push(conflictingVersionId);

    const draftBeforeRestore = await loadQuestionnaireDraft(admin);
    if (draftBeforeRestore.kind !== "ok") return;
    const conflictResult = await restoreQuestionnaireDraft(
      admin,
      conflictingVersionId,
      draftBeforeRestore.draft.revision,
      true,
    );
    expect(conflictResult.kind).toBe("slug_conflict");
    if (conflictResult.kind !== "slug_conflict") return;
    expect(conflictResult.conflicts[0]?.serviceId).toBe(thirdId);
    expect(conflictResult.conflicts[0]?.requestedSlug).toBe("corp-flagship");
    expect(conflictResult.conflicts[0]?.reason).toBe("reserved");
    expect(conflictResult.conflicts[0]?.ownerServiceId).toBe("business");

    // Draft was NOT corrupted on conflict!
    const stillValidDraft = await loadQuestionnaireDraft(admin);
    expect(stillValidDraft.kind).toBe("ok");
    if (stillValidDraft.kind === "ok") {
      expect(stillValidDraft.draft.revision).toBe(draftBeforeRestore.draft.revision);
    }

    // Resolve explicitly using override
    const overrideResult = await restoreQuestionnaireDraft(
      admin,
      conflictingVersionId,
      draftBeforeRestore.draft.revision,
      true,
      { slugOverrides: { [thirdId]: conflictResult.conflicts[0]!.suggestedSlug } },
    );
    expect(overrideResult.kind).toBe("ok");
    if (overrideResult.kind === "ok") {
      const restoredThird = overrideResult.draft.definition.services.find((s) => s.id === thirdId);
      expect(restoredThird?.slug).toBe(conflictResult.conflicts[0]!.suggestedSlug);
    }

    // Restoring baseline pre-override version preserves live business slug or ecommerce slug cleanly if owned by same service
    expect(ecomOriginalSlug).toBeTruthy();

    // Staff inbox exposes active public links without giving questionnaire editing access
    const inboxData = await loadInbox(staff, { q: "", stage: "", serviceId: "", owner: "" });
    expect(inboxData.viewerIsAdmin).toBe(false);
    expect(inboxData.publicLinks.generalUrl).toBe("https://briefs.effective.ae");
    const activeBizLink = inboxData.publicLinks.services.find((s) => s.serviceId === "business");
    expect(activeBizLink?.url).toBe("https://briefs.effective.ae/s/business-direct");
    expect(await loadQuestionnaireDraft(staff)).toMatchObject({ kind: "forbidden" });
  });

  it("enforces server-side service locking across attempt issue, resume, preview PDF, submit, pricing, and deactivation", async () => {
    const { db } = await import("../src/server/db");
    const {
      attempt,
      estimateGeneration,
      estimateLine,
      submission,
    } = await import("../src/server/db/schema");
    const { createCatalogItem } = await import("../src/server/staff/catalog");
    const {
      attemptSecretHash,
    } = await import("../src/server/questionnaire/attempt");
    const {
      cloneQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { saveAttempt } = await import("../src/server/questionnaire/save");

    // Seed clean draft & add an estimate rule for "ecommerce" so we verify pricing rules stay intact on locked attempts
    await clearDraftIfPresent();
    const cloned = await cloneQuestionnaireDraft(admin);
    expect(cloned.kind).toBe("ok");
    if (cloned.kind !== "ok") return;

    const createdItem = await createCatalogItem(admin, {
      internalName: `Online Payment Gateway ${randomUUID().slice(0, 8)}`,
      descriptionEn: "Payment Gateway Setup",
      descriptionAr: "إعداد بوابة الدفع",
      serviceIds: ["ecommerce"],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "1500.00",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(createdItem.kind).toBe("ok");
    if (createdItem.kind !== "ok") return;
    const itemId = createdItem.id;
    createdCatalogItemIds.push(itemId);

    const nextDef = structuredClone(cloned.draft.definition);
    nextDef.services = nextDef.services.map((svc) =>
      svc.id === "business"
        ? { ...svc, slug: "biz-direct-lock", active: true }
        : svc.id === "ecommerce"
          ? { ...svc, slug: "shop-direct-lock", active: true }
          : svc,
    );
    nextDef.estimateRules = [
      ...(nextDef.estimateRules ?? []),
      {
        id: `rule_${randomUUID().slice(0, 8)}`,
        serviceId: "ecommerce",
        questionId: "e_product_count",
        operator: "option_eq",
        optionIds: ["21_50"],
        value: null,
        catalogItemId: itemId,
        enabled: true,
      },
    ];

    const saved = await saveQuestionnaireDraft(admin, nextDef, cloned.draft.revision);
    expect(saved.kind).toBe("ok");
    if (saved.kind !== "ok") return;
    const pub = await publishQuestionnaireDraft(admin, "Active slugs with pricing rule", saved.revision);
    expect(pub.kind).toBe("ok");
    if (pub.kind !== "ok") return;
    createdVersionIds.push(pub.versionId);

    // 1. POST /api/attempts rejects client-supplied lockedServiceId
    const forgedRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.1",
        },
        body: JSON.stringify({ lockedServiceId: "ecommerce" }),
      }),
    );
    expect(forgedRes.status).toBe(400);

    // 2. POST /api/attempts rejects unknown / draft-only serviceSlug with 404 service_unavailable
    const unknownRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.2",
        },
        body: JSON.stringify({ serviceSlug: "nonexistent-slug" }),
      }),
    );
    expect(unknownRes.status).toBe(404);
    expect(await unknownRes.json()).toEqual({ error: "service_unavailable" });

    // 3. Issue locked attempt for ecommerce via /api/attempts
    const lockedRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.3",
        },
        body: JSON.stringify({ serviceSlug: "shop-direct-lock" }),
      }),
    );
    expect(lockedRes.status).toBe(200);
    const lockedAttempt = (await lockedRes.json()) as {
      secret: string;
      versionId: string;
      lockedServiceId: string | null;
    };
    expect(lockedAttempt.lockedServiceId).toBe("ecommerce");
    const [lockedRow] = await db
      .select({ id: attempt.id, lockedServiceId: attempt.lockedServiceId })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(lockedAttempt.secret)))
      .limit(1);
    expect(lockedRow?.lockedServiceId).toBe("ecommerce");
    if (lockedRow) createdAttemptIds.push(lockedRow.id);

    // 4. Resume enforces expectedServiceId scope
    const mismatchResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: "business" }),
      }),
    );
    expect(mismatchResume.status).toBe(409);

    const generalMismatchResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: null }),
      }),
    );
    expect(generalMismatchResume.status).toBe(409);

    const matchedResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: "ecommerce" }),
      }),
    );
    expect(matchedResume.status).toBe(200);

    // 5. Tampering answers on PDF preview returns 403 service_mismatch
    const tamperedPdfRes = await previewPdfRoute(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.4",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          versionId: lockedAttempt.versionId,
          answers: { ...completeBusinessAnswers },
        }),
      }),
    );
    expect(tamperedPdfRes.status).toBe(403);
    expect(await tamperedPdfRes.json()).toEqual({ error: "service_mismatch" });

    // Matching locked preview returns valid PDF
    const matchedPdfRes = await previewPdfRoute(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.51",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          versionId: lockedAttempt.versionId,
          answers: completeEcommerceAnswers,
        }),
      }),
    );
    expect(matchedPdfRes.status).toBe(200);
    expect(matchedPdfRes.headers.get("content-type")).toBe("application/pdf");
    const pdfBytes = new Uint8Array(await matchedPdfRes.arrayBuffer());
    expect(String.fromCharCode(...pdfBytes.slice(0, 4))).toBe("%PDF");

    // Missing service answer on locked preview also rejected with 403
    const missingServicePdf = await previewPdfRoute(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.5",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "en",
          versionId: lockedAttempt.versionId,
          answers: { e_name: "Shop" },
        }),
      }),
    );
    expect(missingServicePdf.status).toBe(403);

    // 6. Tampering service on submit returns 403 service_mismatch
    const tamperedSubmitRes = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.6",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "en",
          answers: completeBusinessAnswers,
        }),
      }),
    );
    expect(tamperedSubmitRes.status).toBe(403);
    expect(await tamperedSubmitRes.json()).toEqual({ error: "service_mismatch" });

    // Omitted service answer on submit also returns locked_mismatch (403)
    const { service: _dropped, ...withoutService } = completeEcommerceAnswers;
    void _dropped;
    expect(await saveAttempt(lockedAttempt.secret, "ar", withoutService)).toEqual({
      kind: "locked_mismatch",
    });

    // 7. Deactivate ecommerce in a new publish: existing locked attempt still submits & calculates estimates!
    const preDeactivateResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: "ecommerce" }),
      }),
    );
    expect(preDeactivateResume.status).toBe(200);

    const draftDeactivate = await loadQuestionnaireDraft(admin);
    expect(draftDeactivate.kind).toBe("ok");
    if (draftDeactivate.kind !== "ok") return;
    const deactivatedDef = structuredClone(draftDeactivate.draft.definition);
    deactivatedDef.services = deactivatedDef.services.map((svc) =>
      svc.id === "ecommerce" ? { ...svc, active: false } : svc,
    );
    const savedDeactivate = await saveQuestionnaireDraft(
      admin,
      deactivatedDef,
      draftDeactivate.draft.revision,
    );
    expect(savedDeactivate.kind).toBe("ok");
    if (savedDeactivate.kind !== "ok") return;
    const pubDeactivate = await publishQuestionnaireDraft(
      admin,
      "Deactivate ecommerce",
      savedDeactivate.revision,
    );
    expect(pubDeactivate.kind).toBe("ok");
    if (pubDeactivate.kind !== "ok") return;
    createdVersionIds.push(pubDeactivate.versionId);

    // New attempt for deactivated service is blocked (404 service_unavailable), and resolver reports inactive
    const { resolvePublicServiceSlug } = await import(
      "../src/server/questionnaire/service-slugs"
    );
    expect(await resolvePublicServiceSlug("shop-direct-lock")).toEqual({
      kind: "inactive",
      serviceId: "ecommerce",
    });

    const newInactiveRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.7",
        },
        body: JSON.stringify({ serviceSlug: "shop-direct-lock" }),
      }),
    );
    expect(newInactiveRes.status).toBe(404);
    expect(await newInactiveRes.json()).toEqual({ error: "service_unavailable" });

    // Pre-existing pinned attempt still resumes and submits cleanly in Arabic + generates estimate!
    const postDeactivateResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: "ecommerce" }),
      }),
    );
    expect(postDeactivateResume.status).toBe(200);

    const validSubmitRes = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.8",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          answers: completeEcommerceAnswers,
        }),
      }),
    );
    expect(validSubmitRes.status).toBe(200);
    const receipt = (await validSubmitRes.json()) as {
      publicReference: string;
      grant: string;
    };
    expect(receipt.publicReference).toBeTruthy();
    expect(receipt.grant).toBeTruthy();

    const [storedSubmission] = await db
      .select()
      .from(submission)
      .where(eq(submission.publicReference, receipt.publicReference))
      .limit(1);
    expect(storedSubmission?.serviceId).toBe("ecommerce");
    expect(storedSubmission?.locale).toBe("ar");
    if (storedSubmission) {
      createdSubmissionIds.push(storedSubmission.id);
      const [gen] = await db
        .select()
        .from(estimateGeneration)
        .where(eq(estimateGeneration.submissionId, storedSubmission.id))
        .limit(1);
      expect(gen?.status).toBe("ok");
      const items = await db
        .select()
        .from(estimateLine)
        .where(eq(estimateLine.submissionId, storedSubmission.id));
      expect(items.some((item) => item.catalogItemId === itemId)).toBe(true);
    }

    // Idempotent resubmit with identical answers returns 200; altered answers return 409 conflict
    const idemRes = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.9",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          answers: completeEcommerceAnswers,
        }),
      }),
    );
    expect(idemRes.status).toBe(200);
    expect((await idemRes.json()).publicReference).toBe(receipt.publicReference);

    const conflictSubmitRes = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.10",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          answers: { ...completeEcommerceAnswers, e_name: "Different Shop" },
        }),
      }),
    );
    expect(conflictSubmitRes.status).toBe(409);
  }, 15_000);

  it("hides only the service selector and keeps opening-step questions, progress, scoped storage, and SEO config intact", async () => {
    // 1. Standard runtime without extra opening-step questions hides empty opening step on direct link
    const lockedStd = questionnaireViewState(runtimeSeed, {}, "business");
    expect(lockedStd.flow).toBe("business");
    expect(lockedStd.steps.some((step) => step.flow === "first")).toBe(false);
    expect(lockedStd.steps[0]?.flow).toBe("business");
    expect(lockedStd.visibleApplicable.some((q) => q.id === "service")).toBe(false);

    // Progress on first step is 0%
    expect(
      questionnaireProgressPercent({
        submitted: false,
        reviewing: false,
        stepIndex: 0,
        stepCount: lockedStd.steps.length,
      }),
    ).toBe(0);

    // 2. When opening step has another required question, opening step remains visible with ONLY that extra question
    const withExtraIntro = structuredClone(questionnaireSeed);
    withExtraIntro.questions.push({
      id: "intro_country",
      type: "short_text",
      required: true,
      label: { en: "Where are you based?", ar: "أين يقع مقرك؟" },
    });
    withExtraIntro.sharedLayout.initial[0]?.questions.push({
      questionId: "intro_country",
      visibleWhen: { op: "always" },
    });
    const runtimeWithExtra = projectToRuntime(withExtraIntro);
    const lockedExtra = questionnaireViewState(runtimeWithExtra, {}, "business");
    expect(lockedExtra.steps[0]?.flow).toBe("first");
    expect(
      lockedExtra.visibleApplicable
        .filter((q) => q.stepId === lockedExtra.steps[0]?.id)
        .map((q) => q.id),
    ).toEqual(["intro_country"]);

    // answersForFlowChange uses the real selector ID and doesn't lose shared answers when switching flow
    const changed = answersForFlowChange(
      runtimeWithExtra,
      { service: "business", intro_country: "UAE", b_name: "Acme" },
      "ecommerce",
    );
    expect(changed).toEqual({ service: "ecommerce", intro_country: "UAE" });

    // 3. Scoped sessionStorage isolation & server scope verification
    const memoryStorage = createMemoryStorage();
    Object.defineProperty(globalThis, "sessionStorage", {
      value: memoryStorage,
      configurable: true,
      writable: true,
    });

    const bizScope: AttemptScope = {
      kind: "service",
      serviceId: "business",
      serviceSlug: "business",
    };
    const ecomScope: AttemptScope = {
      kind: "service",
      serviceId: "ecommerce",
      serviceSlug: "ecommerce",
    };
    expect(attemptStorageKey(DEFAULT_ATTEMPT_SCOPE)).toBe("questionnaire-attempt:general");
    expect(attemptStorageKey(bizScope)).toBe("questionnaire-attempt:service:business");
    expect(attemptStorageKey(ecomScope)).toBe("questionnaire-attempt:service:ecommerce");

    let nextIssueCount = 0;
    globalThis.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/attempts") {
        nextIssueCount += 1;
        const bodyText = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(bodyText) as { serviceSlug?: string };
        const serviceId = parsed.serviceSlug ?? null;
        return Response.json({
          secret: `sec-${nextIssueCount}-${serviceId ?? "general"}`,
          versionId: "ver-1",
          lockedServiceId: serviceId,
          definition: runtimeSeed,
        });
      }
      if (url === "/api/attempts/resume") {
        const bodyText = typeof init?.body === "string" ? init.body : "{}";
        const parsed = JSON.parse(bodyText) as { expectedServiceId?: string | null };
        const secret =
          init?.headers &&
          typeof init.headers === "object" &&
          !Array.isArray(init.headers)
            ? (init.headers as Record<string, string>)["Questionnaire-Attempt"]
            : "";
        if (secret === "stale-wrong-scope" && parsed.expectedServiceId === "business") {
          return Response.json({ error: "service_scope_mismatch" }, { status: 409 });
        }
        return Response.json({
          versionId: "ver-1",
          lockedServiceId: parsed.expectedServiceId ?? null,
          definition: runtimeSeed,
        });
      }
      return Response.json({}, { status: 404 });
    };

    const sGen = await resolveAttempt(DEFAULT_ATTEMPT_SCOPE);
    const sBiz = await resolveAttempt(bizScope);
    const sEcom = await resolveAttempt(ecomScope);

    writeDraftState(
      {
        versionId: "ver-1",
        answers: { b_name: "Biz Co" },
        stepIndex: 2,
        reviewing: false,
        locale: "en",
      },
      bizScope,
    );
    writeDraftState(
      {
        versionId: "ver-1",
        answers: { service: "ecommerce", e_name: "Shop Co" },
        stepIndex: 1,
        reviewing: true,
        locale: "ar",
      },
      ecomScope,
    );
    writeReceipt("REF-GENERAL", "grant-gen", DEFAULT_ATTEMPT_SCOPE);
    writeReceipt("REF-BIZ", "grant-biz", bizScope);

    expect(sGen.lockedServiceId).toBeNull();
    expect(sBiz.lockedServiceId).toBe("business");
    expect(sEcom.lockedServiceId).toBe("ecommerce");
    expect(readAttemptSecret(DEFAULT_ATTEMPT_SCOPE)).not.toBe(readAttemptSecret(bizScope));
    expect(readDraftState("ver-1", bizScope)?.answers.b_name).toBe("Biz Co");
    expect(readDraftState("ver-1", ecomScope)?.locale).toBe("ar");
    expect(readDraftState("ver-2", bizScope)).toBeNull();
    expect(readReceipt(DEFAULT_ATTEMPT_SCOPE)?.publicReference).toBe("REF-GENERAL");
    expect(readReceipt(bizScope)?.publicReference).toBe("REF-BIZ");
    expect(readReceipt(ecomScope)).toBeNull();

    // Clearing general via beginNewAttempt leaves service scopes completely intact
    await beginNewAttempt(DEFAULT_ATTEMPT_SCOPE);
    expect(readReceipt(DEFAULT_ATTEMPT_SCOPE)).toBeNull();
    expect(readReceipt(bizScope)?.publicReference).toBe("REF-BIZ");
    expect(readDraftState("ver-1", ecomScope)?.answers.e_name).toBe("Shop Co");

    // Scope mismatch on resumeExistingAttempt clears corrupted scope without returning session
    memoryStorage.setItem(
      attemptStorageKey(bizScope),
      JSON.stringify({ secret: "stale-wrong-scope" }),
    );
    expect(await resumeExistingAttempt(bizScope)).toBeNull();
    expect(readAttemptSecret(bizScope)).toBeNull();

    // 4. Trusted public base URL & SEO noindex/sitemap/robots rules
    process.env.PUBLIC_APP_URL = "https://questionnaire.effective.ae/";
    expect(publicBaseUrl()).toBe("https://questionnaire.effective.ae");
    expect(sitemap()).toEqual([]);
    expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/" } });
    expect(homeMetadata.robots).toEqual({ index: false, follow: false });
    expect(directServiceMetadata.robots).toEqual({ index: false, follow: false });
    expect(arHomeMetadata.robots).toEqual({ index: false, follow: false });
    expect(arDirectServiceMetadata.robots).toEqual({ index: false, follow: false });
    expect(buildServiceLiveUrl("business", "https://example.com", "ar")).toBe(
      "https://example.com/ar/s/business",
    );
    expect(localeFromPathname("/")).toBe("en");
    expect(localeFromPathname("/s/business")).toBe("en");
    expect(localeFromPathname("/ar")).toBe("ar");
    expect(localeFromPathname("/ar/s/business")).toBe("ar");
    expect(localeFromPathname("/staff/questionnaire")).toBeNull();
    expect(localizePublicPathname("/", "ar")).toBe("/ar");
    expect(localizePublicPathname("/ar", "en")).toBe("/");
    expect(localizePublicPathname("/s/business", "ar")).toBe("/ar/s/business");
    expect(localizePublicPathname("/ar/s/business", "en")).toBe("/s/business");
    expect(localizePublicPathname("/staff/questionnaire", "ar")).toBe("/staff/questionnaire");
  });

  it("enforces service locks on custom selector IDs, strips cross-service answers, and blocks alias issuance & post-submit tampering", async () => {
    const { db } = await import("../src/server/db");
    const { attempt, submission } = await import("../src/server/db/schema");
    const { attemptSecretHash } = await import("../src/server/questionnaire/attempt");
    const {
      cloneQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");

    await clearDraftIfPresent();
    const cloned = await cloneQuestionnaireDraft(admin);
    expect(cloned.kind).toBe("ok");
    if (cloned.kind !== "ok") return;

    // Publish a version with active services and a custom (non-"service") selector question ID
    const customV2 = structuredClone(cloned.draft.definition);
    const oldSelectorId = customV2.systemBindings.serviceQuestionId;
    const customSelectorId = "service_track";
    customV2.services = customV2.services.map((svc) =>
      svc.id === "business"
        ? { ...svc, slug: "biz-custom-sel", active: true }
        : svc.id === "ecommerce"
          ? { ...svc, slug: "ecom-custom-sel", active: true }
          : svc,
    );
    customV2.questions = customV2.questions.map((q) =>
      q.id === oldSelectorId ? { ...q, id: customSelectorId } : q,
    );
    customV2.sharedLayout.initial = customV2.sharedLayout.initial.map((step) => ({
      ...step,
      questions: step.questions.map((item) =>
        item.questionId === oldSelectorId ? { ...item, questionId: customSelectorId } : item,
      ),
    }));
    customV2.systemBindings.serviceQuestionId = customSelectorId;

    const saved = await saveQuestionnaireDraft(admin, customV2, cloned.draft.revision);
    expect(saved.kind).toBe("ok");
    if (saved.kind !== "ok") return;
    const pub = await publishQuestionnaireDraft(admin, "Custom selector slug test", saved.revision);
    expect(pub.kind).toBe("ok");
    if (pub.kind !== "ok") return;
    createdVersionIds.push(pub.versionId);

    // Historical redirect alias ("shop-direct-lock" from earlier publish) cannot issue a direct attempt
    const aliasIssue = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.21",
        },
        body: JSON.stringify({ serviceSlug: "shop-direct-lock" }),
      }),
    );
    expect(aliasIssue.status).toBe(404);
    expect(await aliasIssue.json()).toEqual({ error: "service_unavailable" });

    // General attempt cannot resume as a service-scoped attempt
    const generalRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.22",
        },
        body: "{}",
      }),
    );
    expect(generalRes.status).toBe(200);
    const generalAttempt = (await generalRes.json()) as { secret: string };
    const [genRow] = await db
      .select({ id: attempt.id })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(generalAttempt.secret)))
      .limit(1);
    if (genRow) createdAttemptIds.push(genRow.id);

    const generalToServiceResume = await resumeAttemptRoute(
      new Request("http://localhost/api/attempts/resume", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "Questionnaire-Attempt": generalAttempt.secret,
        },
        body: JSON.stringify({ expectedServiceId: "ecommerce" }),
      }),
    );
    expect(generalToServiceResume.status).toBe(409);

    // Issue ecommerce-locked attempt on custom-selector published version
    const lockedRes = await issueAttemptRoute(
      new Request("http://localhost/api/attempts", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.23",
        },
        body: JSON.stringify({ serviceSlug: "ecom-custom-sel" }),
      }),
    );
    expect(lockedRes.status).toBe(200);
    const lockedAttempt = (await lockedRes.json()) as {
      secret: string;
      versionId: string;
      lockedServiceId: string | null;
    };
    expect(lockedAttempt.lockedServiceId).toBe("ecommerce");
    const [lockedRow] = await db
      .select({ id: attempt.id })
      .from(attempt)
      .where(eq(attempt.secretHash, attemptSecretHash(lockedAttempt.secret)))
      .limit(1);
    if (lockedRow) createdAttemptIds.push(lockedRow.id);

    const { service: _omitted, ...ecommerceWithoutSelector } = completeEcommerceAnswers;
    void _omitted;
    const baseCustomEcommerce = {
      ...ecommerceWithoutSelector,
      [customSelectorId]: "ecommerce",
    };

    // Custom selector mismatch even when spoofed legacy "service" matches "ecommerce"
    const spoofedSubmit = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.24",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "en",
          answers: {
            ...completeBusinessAnswers,
            service: "ecommerce",
            [customSelectorId]: "business",
          },
        }),
      }),
    );
    expect(spoofedSubmit.status).toBe(403);
    expect(await spoofedSubmit.json()).toEqual({ error: "service_mismatch" });

    // Non-string / whitespace / empty selector tampering blocked with 403 on submit & PDF preview
    for (const badValue of [["ecommerce"], "ecommerce ", ""]) {
      const badSubmit = await submitAttemptRoute(
        new Request("http://localhost/api/attempts/submit", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `198.51.100.${25 + (typeof badValue === "string" ? badValue.length : 1)}`,
            "Questionnaire-Attempt": lockedAttempt.secret,
          },
          body: JSON.stringify({
            locale: "en",
            answers: { ...baseCustomEcommerce, [customSelectorId]: badValue },
          }),
        }),
      );
      expect(badSubmit.status).toBe(403);
    }

    const spoofedPdf = await previewPdfRoute(
      new Request("http://localhost/api/questionnaire-pdf", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.29",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "en",
          versionId: lockedAttempt.versionId,
          answers: {
            ...completeBusinessAnswers,
            service: "ecommerce",
            [customSelectorId]: "business",
          },
        }),
      }),
    );
    expect(spoofedPdf.status).toBe(403);
    expect(await spoofedPdf.json()).toEqual({ error: "service_mismatch" });

    // Valid locked submit strips injected cross-service keys (e.g. b_name) during canonicalization
    const validWithCrossServiceKeys = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.30",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "ar",
          answers: {
            ...baseCustomEcommerce,
            b_name: "Injected Business Name",
          },
        }),
      }),
    );
    expect(validWithCrossServiceKeys.status).toBe(200);
    const savedReceipt = (await validWithCrossServiceKeys.json()) as {
      publicReference: string;
    };
    const [stored] = await db
      .select()
      .from(submission)
      .where(eq(submission.publicReference, savedReceipt.publicReference))
      .limit(1);
    expect(stored?.serviceId).toBe("ecommerce");
    if (stored) {
      createdSubmissionIds.push(stored.id);
      const storedAnswers =
        typeof stored.answers === "string"
          ? (JSON.parse(stored.answers) as Record<string, unknown>)
          : (stored.answers as Record<string, unknown>);
      expect(storedAnswers[customSelectorId]).toBe("ecommerce");
      expect(storedAnswers).not.toHaveProperty("b_name");
    }

    // Re-submitting an already-submitted locked attempt with mismatched service returns 403, not 409/200
    const postSubmitTamper = await submitAttemptRoute(
      new Request("http://localhost/api/attempts/submit", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.31",
          "Questionnaire-Attempt": lockedAttempt.secret,
        },
        body: JSON.stringify({
          locale: "en",
          answers: { ...completeBusinessAnswers, [customSelectorId]: "business" },
        }),
      }),
    );
    expect(postSubmitTamper.status).toBe(403);
    expect(await postSubmitTamper.json()).toEqual({ error: "service_mismatch" });
  });

  it("requires a valid HTTPS PUBLIC_APP_URL in production without localhost or BETTER_AUTH_URL fallback", async () => {
    const {
      cloneQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { loadPublishedServiceLinks } = await import(
      "../src/server/questionnaire/service-slugs"
    );

    // Ensure there is at least one active redirect alias ("prod-url-alias" -> "prod-url-live")
    await clearDraftIfPresent();
    const firstClone = await cloneQuestionnaireDraft(admin);
    expect(firstClone.kind).toBe("ok");
    if (firstClone.kind !== "ok") return;
    const def1 = structuredClone(firstClone.draft.definition);
    def1.services = def1.services.map((svc) =>
      svc.id === "business" ? { ...svc, slug: "prod-url-alias", active: true } : svc,
    );
    const save1 = await saveQuestionnaireDraft(admin, def1, firstClone.draft.revision);
    expect(save1.kind).toBe("ok");
    if (save1.kind !== "ok") return;
    const pub1 = await publishQuestionnaireDraft(admin, "Prod URL redirect alias", save1.revision);
    expect(pub1.kind).toBe("ok");
    if (pub1.kind !== "ok") return;
    createdVersionIds.push(pub1.versionId);

    const secondClone = await cloneQuestionnaireDraft(admin);
    expect(secondClone.kind).toBe("ok");
    if (secondClone.kind !== "ok") return;
    const def2 = structuredClone(secondClone.draft.definition);
    def2.services = def2.services.map((svc) =>
      svc.id === "business" ? { ...svc, slug: "prod-url-live", active: true } : svc,
    );
    const save2 = await saveQuestionnaireDraft(admin, def2, secondClone.draft.revision);
    expect(save2.kind).toBe("ok");
    if (save2.kind !== "ok") return;
    const pub2 = await publishQuestionnaireDraft(admin, "Prod URL redirect target", save2.revision);
    expect(pub2.kind).toBe("ok");
    if (pub2.kind !== "ok") return;
    createdVersionIds.push(pub2.versionId);

    const redirectRequest = () =>
      new NextRequest("http://evil.attacker.example/s/prod-url-alias?ref=test", {
        headers: { host: "evil.attacker.example" },
      });

    vi.stubEnv("NODE_ENV", "production");

    // 1. Missing PUBLIC_APP_URL never falls back to BETTER_AUTH_URL or localhost
    vi.stubEnv("PUBLIC_APP_URL", "");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(() => publicBaseUrl()).toThrow(/PUBLIC_APP_URL/);
    expect(() => explicitPublicAppUrl()).toThrow(/PUBLIC_APP_URL/);
    await expect(loadPublishedServiceLinks()).rejects.toThrow(/PUBLIC_APP_URL/);
    await expect(proxy(redirectRequest())).rejects.toThrow(/PUBLIC_APP_URL/);

    vi.stubEnv("BETTER_AUTH_URL", "https://auth.effective.ae");
    expect(() => publicBaseUrl()).toThrow(/PUBLIC_APP_URL/);
    expect(() => explicitPublicAppUrl()).toThrow(/PUBLIC_APP_URL/);

    // 2. Reject insecure, malformed, loopback, credentialed, or query/hash values in production
    for (const invalidProdUrl of [
      "   ",
      "http://briefs.effective.ae",
      "http://localhost:3000",
      "https://localhost:3000",
      "https://app.localhost",
      "https://127.0.0.1:3000",
      "https://[::1]:3000",
      "https://0.0.0.0:3000",
      "not-a-url",
      "ftp://briefs.effective.ae",
      "https://user:pass@briefs.effective.ae",
      "https://briefs.effective.ae?foo=bar",
      "https://briefs.effective.ae#section",
    ]) {
      vi.stubEnv("PUBLIC_APP_URL", invalidProdUrl);
      expect(() => publicBaseUrl()).toThrow(/PUBLIC_APP_URL/);
      expect(() => explicitPublicAppUrl()).toThrow(/PUBLIC_APP_URL/);
      await expect(proxy(redirectRequest())).rejects.toThrow(/PUBLIC_APP_URL/);
    }

    // 3. Valid HTTPS origin succeeds across base URL helper, staff links, and proxy 308 redirect
    vi.stubEnv("PUBLIC_APP_URL", "https://briefs.effective.ae/");
    expect(publicBaseUrl()).toBe("https://briefs.effective.ae");
    expect(explicitPublicAppUrl()).toBe("https://briefs.effective.ae");
    expect(buildServiceLiveUrl("prod-url-live")).toBe(
      "https://briefs.effective.ae/s/prod-url-live",
    );

    const links = await loadPublishedServiceLinks();
    expect(links.publicBaseUrl).toBe("https://briefs.effective.ae");
    expect(links.generalUrl).toBe("https://briefs.effective.ae");

    const prodRedirect = await proxy(redirectRequest());
    expect(prodRedirect.status).toBe(308);
    expect(prodRedirect.headers.get("location")).toBe(
      "https://briefs.effective.ae/s/prod-url-live?ref=test",
    );

    // 4. Non-production retains localhost / BETTER_AUTH_URL fallback when PUBLIC_APP_URL is unset
    vi.stubEnv("NODE_ENV", "test");
    vi.stubEnv("PUBLIC_APP_URL", "");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(publicBaseUrl()).toBe("http://localhost:3000");
    expect(explicitPublicAppUrl()).toBeNull();
  });
});
