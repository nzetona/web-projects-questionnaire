import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import {
  buildSuggestions,
  diffSuggestions,
  priceCatalogItem,
  type CatalogSnapshot,
  type EstimateRule,
} from "../src/features/estimates/suggest";
import type { FrozenEstimateLine } from "../src/features/estimates/money";

function loadLocalEnv() {
  const file = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of file.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;
    const key = trimmed.slice(0, separator);
    if (!process.env[key]) process.env[key] = trimmed.slice(separator + 1);
  }
}

function item(overrides: Partial<CatalogSnapshot> & Pick<CatalogSnapshot, "id">): CatalogSnapshot {
  return {
    revision: 1,
    internalName: "Item",
    description: { en: "Client deliverable", ar: "تسليم" },
    serviceIds: ["ecommerce"],
    active: true,
    archived: false,
    pricingMethod: "fixed",
    defaultHours: null,
    hourlyRateOverride: null,
    fixedAmount: "10.00",
    billingFrequency: "once",
    billingParty: "effective",
    showOnProposal: true,
    internalNotes: "internal-only",
    ...overrides,
  };
}

const questions = [
  {
    id: "platform",
    type: "single_choice" as const,
    label: "Platform",
    options: [{ value: "shopify", label: { en: "Shopify", ar: "شوبيفاي" } }],
  },
  {
    id: "features",
    type: "multi_choice" as const,
    label: "Which features do you need?",
    options: [{ value: "payments", label: { en: "Online payments", ar: "مدفوعات" } }],
  },
  {
    id: "pages",
    type: "short_text" as const,
    label: "Page count",
    requiresEstimateReview: true,
  },
  {
    id: "hidden",
    type: "single_choice" as const,
    label: "Hidden feature",
    options: [{ value: "yes", label: { en: "Yes", ar: "نعم" } }],
  },
];

describe("pricing suggestions", () => {
  it("uses the override or the global rate, and does not invent a zero price", () => {
    expect(
      priceCatalogItem(item({ id: "hourly", pricingMethod: "hourly", defaultHours: "1.005", hourlyRateOverride: "10", fixedAmount: null }), null),
    ).toMatchObject({ ok: true, hours: "1.01", hourlyRate: "10.00", amount: "10.10" });
    expect(
      priceCatalogItem(item({ id: "fallback", pricingMethod: "hourly", defaultHours: "2", hourlyRateOverride: null, fixedAmount: null }), "64.00"),
    ).toMatchObject({ ok: true, hourlyRate: "64.00", amount: "128.00" });
    expect(
      priceCatalogItem(item({ id: "missing", pricingMethod: "hourly", defaultHours: "2", hourlyRateOverride: null, fixedAmount: null }), null).ok,
    ).toBe(false);
    expect(priceCatalogItem(item({ id: "fixed", pricingMethod: "fixed", fixedAmount: "10.005" }), null)).toMatchObject({
      ok: true,
      amount: "10.01",
    });
  });

  it("matches choice and numeric rules, ignores hidden answers, and suggests a catalog item once", () => {
    const shopify = item({
      id: "shopify",
      pricingMethod: "hourly",
      defaultHours: "2.25",
      hourlyRateOverride: "64.00",
      fixedAmount: null,
      description: { en: "Shopify store setup", ar: "إعداد متجر" },
    });
    const payments = item({
      id: "payments",
      description: { en: "Payment gateway integration", ar: "ربط الدفع" },
      billingFrequency: "monthly",
    });
    const pages = item({ id: "pages", fixedAmount: "20.00" });
    const rules: EstimateRule[] = [
      { id: "r1", serviceId: "ecommerce", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "shopify", enabled: true },
      { id: "r2", serviceId: "ecommerce", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "shopify", enabled: true },
      { id: "r3", serviceId: "ecommerce", questionId: "features", operator: "option_has", optionIds: ["payments"], value: null, catalogItemId: "payments", enabled: true },
      { id: "r4", serviceId: "ecommerce", questionId: "pages", operator: "number_gte", optionIds: [], value: "5", catalogItemId: "pages", enabled: true },
      { id: "r5", serviceId: "ecommerce", questionId: "hidden", operator: "option_eq", optionIds: ["yes"], value: null, catalogItemId: "payments", enabled: true },
      { id: "r6", serviceId: "business", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "shopify", enabled: true },
    ];
    const built = buildSuggestions({
      serviceId: "ecommerce",
      locale: "en",
      rules,
      questions,
      applicableIds: new Set(["platform", "features", "pages"]),
      answers: { platform: "shopify", features: ["payments"], pages: "5", hidden: "yes" },
      catalog: [shopify, payments, pages],
      globalRate: "100.00",
    });
    expect(built.suggestions.map((line) => line.catalogItemId).sort()).toEqual(["pages", "payments", "shopify"]);
    const setup = built.suggestions.find((line) => line.catalogItemId === "shopify");
    expect(setup?.description).toBe("Shopify store setup");
    expect(setup?.ruleIds.sort()).toEqual(["r1", "r2"]);
    expect(setup?.amount).toBe("144.00");
    expect(setup?.sources).toHaveLength(2);
    expect(JSON.stringify(built.suggestions)).not.toContain("Which features do you need?");
    expect(JSON.stringify(built.suggestions)).not.toContain("Hidden feature");

    const missing = buildSuggestions({
      serviceId: "ecommerce",
      locale: "en",
      rules: [{ id: "r", serviceId: "ecommerce", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "gone", enabled: true }],
      questions,
      applicableIds: new Set(["platform"]),
      answers: { platform: "shopify" },
      catalog: [],
      globalRate: null,
    });
    expect(missing.suggestions).toEqual([]);
    expect(missing.reviews.map((finding) => finding.reason)).toContain("missing_catalog");

    const inactive = buildSuggestions({
      serviceId: "ecommerce",
      locale: "en",
      rules: [rules[0]!],
      questions,
      applicableIds: new Set(["platform"]),
      answers: { platform: "shopify" },
      catalog: [{ ...shopify, active: false }],
      globalRate: "100.00",
    });
    expect(inactive.suggestions).toEqual([]);
    expect(inactive.reviews.map((finding) => finding.reason)).toContain("inactive_catalog");
  });

  it("flags a matched catalog item that has no price instead of dropping it", () => {
    const unpriced = item({
      id: "setup",
      internalName: "Site setup",
      pricingMethod: "hourly",
      defaultHours: null,
      hourlyRateOverride: null,
      fixedAmount: null,
    });
    const built = buildSuggestions({
      serviceId: "ecommerce",
      locale: "en",
      rules: [{ id: "r", serviceId: "ecommerce", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "setup", enabled: true }],
      questions,
      applicableIds: new Set(["platform"]),
      answers: { platform: "shopify" },
      catalog: [unpriced],
      globalRate: "100.00",
    });
    expect(built.suggestions).toEqual([]);
    expect(built.reviews).toEqual([
      expect.objectContaining({
        reason: "missing_price",
        catalogItemId: "setup",
        questionId: "platform",
        label: "Site setup",
        answer: "shopify",
      }),
    ]);
  });

  it("keeps manual edits and removals out of a silent update", () => {
    const suggestion = {
      catalogItemId: "shopify",
      catalogRevision: 2,
      description: "Shopify store setup",
      pricingMethod: "hourly" as const,
      hours: "2.00",
      hourlyRate: "64.00",
      amount: "128.00",
      billingFrequency: "once" as const,
      billingParty: "effective" as const,
      showOnProposal: true,
      internalNotes: null,
      ruleIds: ["r1"],
      sources: [{ questionId: "platform", answer: "shopify", ruleId: "r1" }],
    };
    const diff = diffSuggestions(
      [
        {
          id: "edited",
          origin: "manual_override",
          catalogItemId: "shopify",
          catalogRevision: 1,
          description: "Custom setup",
          pricingMethod: "fixed",
          hours: null,
          hourlyRate: null,
          amount: "10.00",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
        },
        {
          id: "custom",
          origin: "manual",
          catalogItemId: null,
          catalogRevision: null,
          description: "Workshop",
          pricingMethod: "fixed",
          hours: null,
          hourlyRate: null,
          amount: "5.00",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
        },
      ],
      [suggestion],
      ["removed-item"],
    );
    expect(diff.map((item) => item.kind)).toEqual(["manual"]);
    expect(diff.some((item) => item.kind === "not_applicable" || item.kind === "defaults_changed")).toBe(false);
  });

  it("keeps source references out of the client proposal", () => {
    const line: FrozenEstimateLine = {
      description: "Payment gateway integration",
      pricingMethod: "hourly",
      hours: "2.25",
      hourlyRate: "64.00",
      amount: "144.00",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      internalNotes: "internal-only",
      questionId: "features",
      origin: "generated",
      catalogItemId: "payments",
      catalogRevision: 3,
      ruleIds: ["r3"],
      sources: [{ questionId: "features", answer: "payments", ruleId: "r3" }],
    };
    const hidden: FrozenEstimateLine = { ...line, description: "Secret retainer", showOnProposal: false, amount: "777.77" };
    const document = buildProposalDocument({ locale: "en", clientName: "Acme", reference: "REF", lines: [line, hidden] });
    const printed = JSON.stringify(document);
    expect(printed).toContain("Payment gateway integration");
    expect(printed).toContain("144.00");
    expect(printed).not.toContain("2.25");
    expect(printed).not.toContain("64.00");
    expect(printed).not.toContain("internal-only");
    expect(printed).not.toContain("features");
    expect(printed).not.toContain("r3");
    expect(printed).not.toContain("Secret retainer");
    expect(printed).not.toContain("777.77");
  });

  it("treats pricing catalog items as global across services regardless of legacy serviceIds", () => {
    const globalItem = item({
      id: "global-brand",
      serviceIds: [],
      fixedAmount: "500.00",
    });
    const legacyItem = item({
      id: "legacy-ecom",
      serviceIds: ["ecommerce"],
      fixedAmount: "250.00",
    });
    const built = buildSuggestions({
      serviceId: "branding",
      locale: "en",
      rules: [
        { id: "r-global", serviceId: "branding", questionId: "platform", operator: "option_eq", optionIds: ["shopify"], value: null, catalogItemId: "global-brand", enabled: true },
        { id: "r-legacy", serviceId: "branding", questionId: "features", operator: "option_has", optionIds: ["payments"], value: null, catalogItemId: "legacy-ecom", enabled: true },
      ],
      questions,
      applicableIds: new Set(["platform", "features"]),
      answers: { platform: "shopify", features: ["payments"] },
      catalog: [globalItem, legacyItem],
      globalRate: "100.00",
    });
    expect(built.suggestions.map((line) => line.catalogItemId).sort()).toEqual(["global-brand", "legacy-ecom"]);
    expect(built.reviews).toEqual([]);
  });
});

describe("catalog and generated estimates", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];
  const versionIds: string[] = [];
  const itemIds: string[] = [];
  let previousRate: string | null | undefined;

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { estimateLine, pricingAudit, pricingCatalogItem, pricingCatalogRevision, pricingSetting, questionnaireVersion, submission, user } =
      await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (itemIds.length > 0) {
      await db.delete(pricingCatalogRevision).where(inArray(pricingCatalogRevision.itemId, itemIds));
      await db.delete(pricingCatalogItem).where(inArray(pricingCatalogItem.id, itemIds));
    }
    if (versionIds.length > 0) await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, versionIds));
    if (userIds.length > 0) await db.delete(pricingAudit).where(inArray(pricingAudit.actorId, userIds));
    if (previousRate !== undefined) {
      await db.update(pricingSetting).set({ hourlyRate: previousRate, updatedAt: new Date() }).where(eq(pricingSetting.id, "default"));
    }
    if (userIds.length > 0) await db.delete(user).where(inArray(user.id, userIds));
  });

  it("keeps catalog edits off existing lines and leaves the client's answers unchanged", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { estimateLine, pricingSetting, projectActivity, questionnaireVersion, submission, user } = await import("../src/server/db/schema");
    const { createCatalogItem, setDefaultHourlyRate, updateCatalogItem } = await import("../src/server/staff/catalog");
    const { generateProjectEstimate } = await import("../src/server/estimates/generate");
    const { loadPublishedSource } = await import("../src/server/questionnaire/publish");
    const { removeEstimateLine, updateEstimateLine } = await import("../src/server/staff/estimate");

    const published = await loadPublishedSource();
    if (!published) throw new Error("expected a published questionnaire");
    const service = published.definition.services.find((item) => item.active);
    const question = published.definition.questions.find((item) => item.id === published.definition.systemBindings.serviceQuestionId);
    if (!service || !question) throw new Error("expected a service question");
    const option = { value: service.id };

    const now = new Date();
    const adminId = randomUUID();
    const staffId = randomUUID();
    userIds.push(adminId, staffId);
    await db.insert(user).values([
      { id: adminId, name: "Catalog Admin", email: `catalog-admin-${adminId}@example.com`, emailVerified: true, role: "admin", createdAt: now, updatedAt: now },
      { id: staffId, name: "Catalog Staff", email: `catalog-staff-${staffId}@example.com`, emailVerified: true, role: "staff", createdAt: now, updatedAt: now },
    ]);
    const admin = { id: adminId, role: "admin" as const };
    const staff = { id: staffId, role: "staff" as const };
    expect(await createCatalogItem(staff, {
      internalName: "Staff item",
      descriptionEn: "No",
      descriptionAr: "لا",
      serviceIds: [service.id],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "1",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    })).toMatchObject({ kind: "forbidden" });

    const [setting] = await db.select().from(pricingSetting).where(eq(pricingSetting.id, "default")).limit(1);
    previousRate = setting ? (setting.hourlyRate === null ? null : String(setting.hourlyRate)) : null;
    expect(await setDefaultHourlyRate(admin, "100")).toMatchObject({ kind: "ok", hourlyRate: "100.00" });

    const created = await createCatalogItem(admin, {
      internalName: "Test Shopify setup",
      descriptionEn: "Shopify store setup",
      descriptionAr: "إعداد متجر",
      serviceIds: [service.id],
      active: true,
      pricingMethod: "hourly",
      defaultHours: "2.25",
      hourlyRateOverride: "64",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      internalNotes: "test-note",
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    itemIds.push(created.id);

    const versionId = randomUUID();
    versionIds.push(versionId);
    const definition = {
      ...published.definition,
      estimateRules: [
        {
          id: "rule-test",
          serviceId: service.id,
          questionId: question.id,
          operator: "option_eq",
          optionIds: [option.value],
          value: null,
          catalogItemId: created.id,
          enabled: true,
        },
      ],
    };
    await db.insert(questionnaireVersion).values({
      id: versionId,
      versionNumber: 1_900_000_000 + Math.floor(Math.random() * 100_000),
      label: "Pricing test",
      definition,
      changeSummary: "Test only",
      publishedBy: adminId,
      createdAt: now,
    });

    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const answers = { [question.id]: option.value };
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId,
      locale: "en",
      serviceId: service.id,
      answers,
      stage: "New Discovery",
      ownerId: staffId,
      createdAt: now,
    });

    const first = await generateProjectEstimate(submissionId, null);
    expect(first).toMatchObject({ kind: "ok", repeated: false });
    const again = await generateProjectEstimate(submissionId, null);
    expect(again).toMatchObject({ kind: "ok", repeated: true, created: 0 });

    const [line] = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, submissionId));
    expect(line?.description).toBe("Shopify store setup");
    expect(String(line?.amount)).toBe("144.00");
    expect(line?.origin).toBe("generated");
    expect(line?.questionId).toBe(question.id);

    await updateCatalogItem(admin, created.id, {
      internalName: "Test Shopify setup",
      descriptionEn: "Changed later",
      descriptionAr: "تغير لاحقا",
      serviceIds: [service.id],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "999",
      billingFrequency: "yearly",
      billingParty: "provider",
      showOnProposal: false,
    });
    const [unchanged] = await db.select().from(estimateLine).where(eq(estimateLine.id, line!.id));
    expect(unchanged?.description).toBe("Shopify store setup");
    expect(String(unchanged?.amount)).toBe("144.00");

    expect(
      await updateEstimateLine(staff, submissionId, line!.id, {
        description: "Custom setup",
        pricingMethod: "fixed",
        amount: "10",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        questionId: question.id,
      }),
    ).toMatchObject({ kind: "ok", line: { origin: "manual_override", description: "Custom setup" } });
    const [saved] = await db.select().from(submission).where(eq(submission.id, submissionId));
    expect(saved?.answers).toEqual(answers);

    await removeEstimateLine(staff, submissionId, line!.id);
    const [activity] = await db
      .select()
      .from(projectActivity)
      .where(eq(projectActivity.submissionId, submissionId));
    const events = await db.select({ kind: projectActivity.kind }).from(projectActivity).where(eq(projectActivity.submissionId, submissionId));
    expect(events.map((event) => event.kind)).toContain("estimate_line_removed");
    expect(activity).toBeTruthy();
    const remaining = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, submissionId));
    expect(remaining).toHaveLength(0);
    expect(await generateProjectEstimate(submissionId, null)).toMatchObject({ kind: "ok", repeated: true, created: 0 });
    expect(await db.select().from(estimateLine).where(eq(estimateLine.submissionId, submissionId))).toHaveLength(0);
  });

  it("creates global catalog items with empty serviceIds and returns the snapshot", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { user } = await import("../src/server/db/schema");
    const { createCatalogItem } = await import("../src/server/staff/catalog");

    const now = new Date();
    const adminId = randomUUID();
    userIds.push(adminId);
    await db.insert(user).values({
      id: adminId,
      name: "Global Catalog Admin",
      email: `global-catalog-${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });

    const created = await createCatalogItem(
      { id: adminId, role: "admin" },
      {
        internalName: "Brand Guidelines",
        descriptionEn: "Brand identity book",
        descriptionAr: "دليل الهوية البصرية",
        serviceIds: [],
        active: true,
        pricingMethod: "fixed",
        fixedAmount: "300",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      },
    );
    expect(created).toMatchObject({
      kind: "ok",
      item: {
        internalName: "Brand Guidelines",
        serviceIds: [],
        fixedAmount: "300.00",
        revision: 1,
      },
    });
    if (created.kind === "ok") itemIds.push(created.id);
  });
});
