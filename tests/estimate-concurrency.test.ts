import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

describe("estimate review concurrency", () => {
  const userIds: string[] = [];
  const submissionIds: string[] = [];
  const itemIds: string[] = [];
  const versionIds: string[] = [];

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { estimateDismissal, estimateGeneration, estimateLine, pricingAudit, pricingCatalogItem, pricingCatalogRevision, questionnaireVersion, submission, user } =
      await import("../src/server/db/schema");
    if (submissionIds.length > 0) {
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, submissionIds));
      await db.delete(estimateDismissal).where(inArray(estimateDismissal.submissionId, submissionIds));
      await db.delete(estimateGeneration).where(inArray(estimateGeneration.submissionId, submissionIds));
      await db.delete(submission).where(inArray(submission.id, submissionIds));
    }
    if (itemIds.length > 0) {
      await db.delete(pricingCatalogRevision).where(inArray(pricingCatalogRevision.itemId, itemIds));
      await db.delete(pricingCatalogItem).where(inArray(pricingCatalogItem.id, itemIds));
    }
    if (versionIds.length > 0) await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, versionIds));
    if (userIds.length > 0) {
      await db.delete(pricingAudit).where(inArray(pricingAudit.actorId, userIds));
      await db.delete(user).where(inArray(user.id, userIds));
    }
  });

  async function pricedSubmission() {
    const { db } = await import("../src/server/db");
    const { questionnaireVersion, submission, user } = await import("../src/server/db/schema");
    const { createCatalogItem } = await import("../src/server/staff/catalog");
    const { loadPublishedSource } = await import("../src/server/questionnaire/publish");
    const published = await loadPublishedSource();
    if (!published) throw new Error("expected a published questionnaire");
    const service = published.definition.services.find((item) => item.active);
    const question = published.definition.questions.find((item) => item.id === published.definition.systemBindings.serviceQuestionId);
    if (!service || !question) throw new Error("expected a service question");
    const now = new Date();
    const adminId = randomUUID();
    userIds.push(adminId);
    await db.insert(user).values({
      id: adminId,
      name: "Estimate Admin",
      email: `estimate-lock-${adminId}@example.com`,
      emailVerified: true,
      role: "admin",
      createdAt: now,
      updatedAt: now,
    });
    const admin = { id: adminId, role: "admin" as const };
    const created = await createCatalogItem(admin, {
      internalName: `Lock item ${adminId.slice(0, 8)}`,
      descriptionEn: "Locked deliverable",
      descriptionAr: "تسليم",
      serviceIds: [service.id],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "25",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    if (created.kind !== "ok") throw new Error("catalog item was not created");
    itemIds.push(created.id);
    const versionId = randomUUID();
    versionIds.push(versionId);
    await db.insert(questionnaireVersion).values({
      id: versionId,
      versionNumber: 1_800_000_000 + Math.floor(Math.random() * 100_000),
      label: "Estimate lock",
      definition: {
        ...published.definition,
        estimateRules: [
          {
            id: "lock-rule",
            serviceId: service.id,
            questionId: question.id,
            operator: "option_eq",
            optionIds: [service.id],
            value: null,
            catalogItemId: created.id,
            enabled: true,
          },
        ],
      },
      changeSummary: "Test only",
      publishedBy: adminId,
      createdAt: now,
    });
    const submissionId = randomUUID();
    submissionIds.push(submissionId);
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId,
      locale: "en",
      serviceId: service.id,
      answers: { [question.id]: service.id },
      stage: "New Discovery",
      ownerId: adminId,
      createdAt: now,
    });
    return { admin, submissionId, questionId: question.id, itemId: created.id, serviceId: service.id };
  }

  it("rejects a review after a manual edit, a catalog change, or a concurrent refresh", async () => {
    const { applyEstimateDiff, generateProjectEstimate, loadEstimateAssessment } = await import("../src/server/estimates/generate");
    const { updateCatalogItem } = await import("../src/server/staff/catalog");
    const { updateEstimateLine } = await import("../src/server/staff/estimate");
    const { db } = await import("../src/server/db");
    const { estimateLine } = await import("../src/server/db/schema");

    const manual = await pricedSubmission();
    expect(await generateProjectEstimate(manual.submissionId, manual.admin.id)).toMatchObject({ kind: "ok" });
    const reviewed = await loadEstimateAssessment(manual.admin, manual.submissionId);
    if (reviewed.kind !== "ok" || !reviewed.stamp) throw new Error("expected a review stamp");
    const [line] = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, manual.submissionId));
    if (!line) throw new Error("expected a generated line");
    await updateEstimateLine(manual.admin, manual.submissionId, line.id, {
      description: "Manual deliverable",
      pricingMethod: "fixed",
      amount: "80",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      questionId: manual.questionId,
    });
    const staleEdit = await applyEstimateDiff(manual.admin, manual.submissionId, reviewed.diff.map((item) => item.key), reviewed.stamp);
    expect(staleEdit).toMatchObject({ kind: "stale" });
    const [kept] = await db.select().from(estimateLine).where(eq(estimateLine.id, line.id));
    expect(kept?.description).toBe("Manual deliverable");
    expect(String(kept?.amount)).toBe("80.00");

    const catalog = await pricedSubmission();
    expect(await generateProjectEstimate(catalog.submissionId, catalog.admin.id)).toMatchObject({ kind: "ok" });
    const catalogReview = await loadEstimateAssessment(catalog.admin, catalog.submissionId);
    if (catalogReview.kind !== "ok" || !catalogReview.stamp) throw new Error("expected a review stamp");
    const [catalogLine] = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, catalog.submissionId));
    await updateCatalogItem(catalog.admin, catalog.itemId, {
      internalName: "Changed lock item",
      descriptionEn: "Changed deliverable",
      descriptionAr: "تسليم متغير",
      serviceIds: [catalog.serviceId],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "400",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    const fresh = await loadEstimateAssessment(catalog.admin, catalog.submissionId);
    if (fresh.kind !== "ok") throw new Error("expected a fresh review");
    const staleCatalog = await applyEstimateDiff(
      catalog.admin,
      catalog.submissionId,
      fresh.diff.map((item) => item.key),
      catalogReview.stamp,
    );
    expect(staleCatalog).toMatchObject({ kind: "stale" });
    const [catalogKept] = await db.select().from(estimateLine).where(eq(estimateLine.id, catalogLine?.id ?? ""));
    expect(String(catalogKept?.amount)).toBe("25.00");
    expect(catalogKept?.description).toBe("Locked deliverable");

    const concurrent = await pricedSubmission();
    const open = await loadEstimateAssessment(concurrent.admin, concurrent.submissionId);
    if (open.kind !== "ok" || !open.stamp) throw new Error("expected a review stamp");
    const keys = open.diff.filter((item) => item.kind === "new").map((item) => item.key);
    expect(keys.length).toBeGreaterThan(0);
    const [first, second] = await Promise.all([
      applyEstimateDiff(concurrent.admin, concurrent.submissionId, keys, open.stamp),
      applyEstimateDiff(concurrent.admin, concurrent.submissionId, keys, open.stamp),
    ]);
    expect([first.kind, second.kind].sort()).toEqual(["ok", "stale"]);
    const lines = await db.select().from(estimateLine).where(eq(estimateLine.submissionId, concurrent.submissionId));
    expect(lines).toHaveLength(1);
    expect(String(lines[0]?.amount)).toBe("25.00");
  });
});
