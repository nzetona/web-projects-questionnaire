import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { formatAed, partyTotals, priceEstimateLine, roundMoney } from "../src/features/estimates/money";
import { prepareEstimateLine } from "../src/features/estimates/validation";
import arMessages from "../src/messages/ar.json";
import enMessages from "../src/messages/en.json";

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

describe("estimate money", () => {
  it("rounds hourly and fixed prices half-up and keeps recurring totals apart", () => {
    expect(formatAed("1500.00")).toBe("AED 1,500.00");
    expect(formatAed("10.10")).toBe("AED 10.10");
    expect(formatAed("0.00")).toBe("AED 0.00");
    expect(roundMoney("1.005")).toBe("1.01");
    expect(roundMoney("1.004")).toBe("1.00");
    expect(roundMoney("-1")).toBeNull();
    expect(priceEstimateLine({ pricingMethod: "fixed", amount: "10.005" })).toEqual({
      pricingMethod: "fixed",
      hours: null,
      hourlyRate: null,
      amount: "10.01",
    });
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "1.5", hourlyRate: "100" })).toEqual({
      pricingMethod: "hourly",
      hours: "1.50",
      hourlyRate: "100.00",
      amount: "150.00",
    });
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "1.005", hourlyRate: "10" })).toMatchObject({
      hours: "1.01",
      hourlyRate: "10.00",
      amount: "10.10",
    });
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "2", hourlyRate: "10.005" })).toMatchObject({
      hours: "2.00",
      hourlyRate: "10.01",
      amount: "20.02",
    });
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "-1", hourlyRate: "10" })).toBeNull();
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "99999999.995", hourlyRate: "10" })).toBeNull();
    expect(priceEstimateLine({ pricingMethod: "hourly", hours: "99999999", hourlyRate: "1000" })).toBeNull();
    expect(priceEstimateLine({ pricingMethod: "fixed", amount: "9999999999.995" })).toBeNull();

    expect(
      partyTotals([
        { amount: "10.01", billingFrequency: "once", billingParty: "effective" },
        { amount: "20.00", billingFrequency: "monthly", billingParty: "effective" },
        { amount: "5.00", billingFrequency: "yearly", billingParty: "provider" },
        { amount: "1.00", billingFrequency: "once", billingParty: "provider" },
      ]),
    ).toEqual({
      effective: { once: "10.01", monthly: "20.00", yearly: "0.00" },
      provider: { once: "1.00", monthly: "0.00", yearly: "5.00" },
    });
  });

  it("validates custom line inputs with specific field issues and bounds", () => {
    const validCustom = prepareEstimateLine({
      description: "  Custom strategy workshop  ",
      pricingMethod: "hourly",
      hours: "20",
      hourlyRate: "150",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      internalNotes: "  Includes kickoff  ",
      questionId: null,
      catalogItemId: null,
    });
    expect(validCustom).toEqual({
      ok: true,
      values: {
        description: "Custom strategy workshop",
        pricingMethod: "hourly",
        hours: "20.00",
        hourlyRate: "150.00",
        amount: "3000.00",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        internalNotes: "Includes kickoff",
        questionId: null,
      },
      catalogItemId: null,
    });

    const missingBoth = prepareEstimateLine({
      description: "   ",
      pricingMethod: "hourly",
      hours: "20",
      hourlyRate: "",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      questionId: "b_name",
      catalogItemId: null,
    });
    expect(missingBoth).toEqual({
      ok: false,
      reason: "description_required",
      field: "description",
      issues: [
        { field: "description", reason: "description_required" },
        { field: "hourlyRate", reason: "hourly_rate_invalid" },
      ],
    });

    expect(
      prepareEstimateLine({
        description: "Too long ".repeat(40),
        pricingMethod: "fixed",
        amount: "0",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      }),
    ).toMatchObject({ ok: false, reason: "description_too_long", field: "description" });

    expect(
      prepareEstimateLine({
        description: "Overflow fixed",
        pricingMethod: "fixed",
        amount: "99999999999.00",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      }),
    ).toMatchObject({ ok: false, reason: "amount_too_large", field: "amount" });

    expect(
      prepareEstimateLine({
        description: "Overflow hourly product",
        pricingMethod: "hourly",
        hours: "99999999",
        hourlyRate: "1000",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      }),
    ).toMatchObject({ ok: false, reason: "amount_too_large", field: "pricing" });

    expect(
      prepareEstimateLine({
        description: "Bad notes",
        pricingMethod: "fixed",
        amount: "100",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: false,
        internalNotes: "n".repeat(2001),
      }),
    ).toMatchObject({ ok: false, reason: "notes_too_long", field: "internalNotes" });

    expect(Object.keys(arMessages.staff).sort()).toEqual(Object.keys(enMessages.staff).sort());
  });
});

describe("saved estimate lines", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];
  const versionIds: string[] = [];
  const itemIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const {
      estimateDismissal,
      estimateLine,
      pricingAudit,
      pricingCatalogItem,
      pricingCatalogRevision,
      questionnaireVersion,
      submission,
      user,
    } = await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(estimateDismissal).where(inArray(estimateDismissal.submissionId, submissionIds));
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (versionIds.length > 0) {
      await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, versionIds));
    }
    if (itemIds.length > 0) {
      await db.delete(pricingCatalogRevision).where(inArray(pricingCatalogRevision.itemId, itemIds));
      await db.delete(pricingCatalogItem).where(inArray(pricingCatalogItem.id, itemIds));
    }
    if (userIds.length > 0) {
      await db.delete(pricingAudit).where(inArray(pricingAudit.actorId, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  it("stores rounded money and leaves the questionnaire answers unchanged", async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const { estimateLine, pricingCatalogItem, questionnairePublication, questionnaireVersion, submission, user } = await import(
      "../src/server/db/schema"
    );
    const { addEstimateLine, loadEstimate, updateEstimateLine } = await import("../src/server/staff/estimate");

    const [current] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    if (!current) throw new Error("expected a published questionnaire");

    const now = new Date();
    const staffId = randomUUID();
    const adminId = randomUUID();
    userIds.push(staffId, adminId);
    await db.insert(user).values([
      {
        id: staffId,
        name: "Estimate Staff",
        email: `estimate-staff-${staffId}@example.com`,
        emailVerified: true,
        role: "staff",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminId,
        name: "Estimate Admin",
        email: `estimate-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    const answers = { contact_name: "Ada", b_name: "Acme" };
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: current.versionId,
      locale: "en",
      serviceId: "business",
      answers,
      stage: "New Discovery",
      createdAt: now,
    });

    const staff = { id: staffId, role: "staff" as const };
    const admin = { id: adminId, role: "admin" as const };
    expect(
      await addEstimateLine(staff, submissionId, {
        description: "Hidden",
        pricingMethod: "fixed",
        amount: "10",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      }),
    ).toMatchObject({ kind: "forbidden" });

    const added = await addEstimateLine(admin, submissionId, {
      description: "Design",
      pricingMethod: "hourly",
      hours: "1.005",
      hourlyRate: "10",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      internalNotes: "internal-only",
    });
    expect(added).toMatchObject({
      kind: "ok",
      line: { hours: "1.01", hourlyRate: "10.00", amount: "10.10", questionId: null, internalNotes: "internal-only" },
    });
    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Hosting",
        pricingMethod: "fixed",
        amount: "50",
        billingFrequency: "yearly",
        billingParty: "provider",
        showOnProposal: true,
      }),
    ).toMatchObject({ kind: "ok", line: { amount: "50.00", billingFrequency: "yearly", billingParty: "provider" } });
    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Care",
        pricingMethod: "fixed",
        amount: "20",
        billingFrequency: "monthly",
        billingParty: "effective",
        showOnProposal: false,
      }),
    ).toMatchObject({ kind: "ok" });

    const loaded = await loadEstimate(admin, submissionId);
    expect(loaded.kind).toBe("ok");
    if (loaded.kind === "ok") {
      expect(loaded.totals).toEqual({
        effective: { once: "10.10", monthly: "20.00", yearly: "0.00" },
        provider: { once: "0.00", monthly: "0.00", yearly: "50.00" },
      });
    }

    const [saved] = await db.select().from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(saved?.answers).toEqual(answers);
    const [stored] = await db
      .select({
        amount: estimateLine.amount,
        hours: estimateLine.hours,
        hourlyRate: estimateLine.hourlyRate,
        internalNotes: estimateLine.internalNotes,
      })
      .from(estimateLine)
      .where(and(eq(estimateLine.submissionId, submissionId), eq(estimateLine.description, "Design")))
      .limit(1);
    expect(String(stored?.amount)).toBe("10.10");
    expect(String(stored?.hours)).toBe("1.01");
    expect(String(stored?.hourlyRate)).toBe("10.00");
    expect(stored?.internalNotes).toBe("internal-only");

    if (added.kind === "ok") {
      expect(
        await updateEstimateLine(admin, submissionId, added.line.id, {
          description: "Design revised",
          pricingMethod: "hourly",
          hours: "2",
          hourlyRate: "10",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
          internalNotes: "still internal",
        }),
      ).toMatchObject({ kind: "ok", line: { description: "Design revised", amount: "20.00", questionId: null } });

      // Legacy lines with a non-billable questionId remain editable while unchanged,
      // but cannot be switched to another non-billable question.
      await db.update(estimateLine).set({ questionId: "b_name" }).where(eq(estimateLine.id, added.line.id));
      expect(
        await updateEstimateLine(admin, submissionId, added.line.id, {
          description: "Design legacy link",
          pricingMethod: "hourly",
          hours: "2",
          hourlyRate: "10",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
          questionId: "b_name",
        }),
      ).toMatchObject({ kind: "ok", line: { description: "Design legacy link", questionId: "b_name" } });
      expect(
        await updateEstimateLine(admin, submissionId, added.line.id, {
          description: "Design legacy link",
          pricingMethod: "hourly",
          hours: "2",
          hourlyRate: "10",
          billingFrequency: "once",
          billingParty: "effective",
          showOnProposal: true,
          questionId: "b_description",
        }),
      ).toEqual({ kind: "invalid", reason: "question_invalid" });
    }
    const [afterEdit] = await db.select().from(submission).where(eq(submission.id, submissionId)).limit(1);
    expect(afterEdit?.answers).toEqual(answers);

    // Explicit validation reasons & multiple custom lines & duplicate catalog handling
    const { createCatalogItem } = await import("../src/server/staff/catalog");
    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Brand name",
        pricingMethod: "fixed",
        amount: "10",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        questionId: "b_name",
      }),
    ).toEqual({ kind: "invalid", reason: "question_invalid" });

    expect(
      await addEstimateLine(admin, submissionId, {
        description: "",
        pricingMethod: "hourly",
        hours: "20",
        hourlyRate: "150",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        questionId: "b_name",
        catalogItemId: null,
      }),
    ).toEqual({ kind: "invalid", reason: "description_required" });

    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Missing rate",
        pricingMethod: "hourly",
        hours: "20",
        hourlyRate: "",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        catalogItemId: null,
      }),
    ).toEqual({ kind: "invalid", reason: "hourly_rate_invalid" });

    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Missing catalog",
        pricingMethod: "fixed",
        amount: "100",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        catalogItemId: randomUUID(),
      }),
    ).toEqual({ kind: "invalid", reason: "catalog_invalid" });

    const createdCatalog = await createCatalogItem(admin, {
      internalName: `Estimate Catalog ${adminId.slice(0, 8)}`,
      descriptionEn: "Catalog deliverable",
      descriptionAr: "بند الدليل",
      serviceIds: ["business"],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "100",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(createdCatalog.kind).toBe("ok");
    if (createdCatalog.kind !== "ok") throw new Error("expected catalog item");
    itemIds.push(createdCatalog.id);

    const catalogLine = await addEstimateLine(admin, submissionId, {
      description: "Catalog line one",
      pricingMethod: "fixed",
      amount: "100",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      catalogItemId: createdCatalog.id,
    });
    expect(catalogLine).toMatchObject({ kind: "ok", line: { catalogItemId: createdCatalog.id } });

    expect(
      await addEstimateLine(admin, submissionId, {
        description: "Catalog line duplicate",
        pricingMethod: "fixed",
        amount: "100",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        catalogItemId: createdCatalog.id,
      }),
    ).toEqual({ kind: "conflict", reason: "duplicate_catalog_item" });

    expect(
      await updateEstimateLine(admin, submissionId, randomUUID(), {
        description: "Missing line",
        pricingMethod: "fixed",
        amount: "10",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
      }),
    ).toEqual({ kind: "not_found" });

    const { deleteCatalogItem } = await import("../src/server/staff/catalog");
    expect(await deleteCatalogItem(staff, createdCatalog.id)).toEqual({ kind: "forbidden" });
    expect(await deleteCatalogItem(admin, randomUUID())).toEqual({ kind: "forbidden", reason: "deletion_disabled" });
    expect(await deleteCatalogItem(admin, createdCatalog.id)).toEqual({ kind: "forbidden", reason: "deletion_disabled" });

    const [preservedRow] = await db.select().from(pricingCatalogItem).where(eq(pricingCatalogItem.id, createdCatalog.id)).limit(1);
    expect(preservedRow).toBeDefined();

    if (catalogLine.kind === "ok") {
      const [lineRow] = await db.select().from(estimateLine).where(eq(estimateLine.id, catalogLine.line.id)).limit(1);
      expect(lineRow?.catalogItemId).toBe(createdCatalog.id);
    }

    // Cross-service billable questions are rejected while same-service billable questions succeed.
    const { questionnaireSeed } = await import("../src/features/questionnaire/seed");
    const { chargeableQuestionIds } = await import("../src/features/questionnaire/v2");
    expect(chargeableQuestionIds("{not-json")).toEqual(new Set());
    expect(
      chargeableQuestionIds({
        ...structuredClone(questionnaireSeed),
        estimateRules: [{ id: "r1", serviceId: "business", questionId: "b_pages", operator: "answered", optionIds: [], value: null, catalogItemId: "c1", enabled: true }],
      }),
    ).toEqual(new Set(["b_pages"]));

    const v2Seed = structuredClone(questionnaireSeed);
    const scopedVersionId = randomUUID();
    versionIds.push(scopedVersionId);
    await db.insert(questionnaireVersion).values({
      id: scopedVersionId,
      versionNumber: 1_900_000_000 + Math.floor(Math.random() * 100_000),
      label: "Scoped billable test",
      definition: {
        ...v2Seed,
        questions: v2Seed.questions.map((question) =>
          question.id === "b_pages" || question.id === "e_sell"
            ? { ...question, eligibleForEstimateRules: true }
            : question,
        ),
      },
      changeSummary: "Test only",
      publishedBy: adminId,
      createdAt: now,
    });
    const scopedSubmissionId = randomUUID();
    submissionIds.push(scopedSubmissionId);
    await db.insert(submission).values({
      id: scopedSubmissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: scopedVersionId,
      locale: "en",
      serviceId: "business",
      answers: { contact_name: "Ada", b_name: "Acme", service: "business", b_pages: ["home"] },
      stage: "New Discovery",
      createdAt: now,
    });
    expect(
      await addEstimateLine(admin, scopedSubmissionId, {
        description: "Business pages",
        pricingMethod: "fixed",
        amount: "50",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        questionId: "b_pages",
      }),
    ).toMatchObject({ kind: "ok", line: { questionId: "b_pages" } });
    expect(
      await addEstimateLine(admin, scopedSubmissionId, {
        description: "Cross-service ecommerce question",
        pricingMethod: "fixed",
        amount: "50",
        billingFrequency: "once",
        billingParty: "effective",
        showOnProposal: true,
        questionId: "e_sell",
      }),
    ).toEqual({ kind: "invalid", reason: "question_invalid" });
  });
});
