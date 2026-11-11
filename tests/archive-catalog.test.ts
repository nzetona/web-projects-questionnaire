import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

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

describe("archive pricing catalog items", () => {
  const createdCatalogItemIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdSubmissionIds: string[] = [];
  const createdVersionIds: string[] = [];

  afterAll(async () => {
    loadLocalEnv();
    const { db } = await import("../src/server/db");
    const {
      estimateLine,
      pricingAudit,
      pricingCatalogItem,
      pricingCatalogRevision,
      questionnaireVersion,
      submission,
      user,
    } = await import("../src/server/db/schema");

    if (createdSubmissionIds.length > 0) {
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, createdSubmissionIds));
      await db.delete(submission).where(inArray(submission.id, createdSubmissionIds));
    }
    if (createdVersionIds.length > 0) {
      await db.delete(questionnaireVersion).where(inArray(questionnaireVersion.id, createdVersionIds));
    }
    await db.delete(questionnaireVersion).where(eq(questionnaireVersion.label, "v99999"));
    if (createdCatalogItemIds.length > 0) {
      await db.delete(pricingAudit).where(inArray(pricingAudit.itemId, createdCatalogItemIds));
      await db.delete(pricingCatalogRevision).where(inArray(pricingCatalogRevision.itemId, createdCatalogItemIds));
      await db.delete(pricingCatalogItem).where(inArray(pricingCatalogItem.id, createdCatalogItemIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(user).where(inArray(user.id, createdUserIds));
    }
  });

  async function setupActors() {
    loadLocalEnv();
    const { createStaffAccount } = await import("../src/server/auth/staff");
    const admin = await createStaffAccount({
      email: `catalog-admin-${randomUUID()}@example.com`,
      name: "TEST catalog admin",
      password: "test-password",
      role: "admin",
    });
    const staff = await createStaffAccount({
      email: `catalog-staff-${randomUUID()}@example.com`,
      name: "TEST catalog staff",
      password: "test-password",
      role: "staff",
    });
    createdUserIds.push(admin.id, staff.id);
    return {
      admin: { id: admin.id, role: "admin" as const },
      staff: { id: staff.id, role: "staff" as const },
    };
  }

  it("enforces admin-only permissions for archive, restore, and impact", async () => {
    loadLocalEnv();
    const { admin, staff } = await setupActors();
    const {
      archiveCatalogItem,
      createCatalogItem,
      deleteCatalogItem,
      getCatalogArchiveImpact,
      restoreCatalogItem,
    } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Admin Perm Item",
      descriptionEn: "Perm test EN",
      descriptionAr: "Perm test AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "500",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    expect(await getCatalogArchiveImpact(staff, created.id)).toEqual({ kind: "forbidden" });
    expect(await archiveCatalogItem(staff, created.id, 1)).toEqual({ kind: "forbidden" });
    expect(await restoreCatalogItem(staff, created.id, 1)).toEqual({ kind: "forbidden" });
    expect(await deleteCatalogItem(staff, created.id)).toEqual({ kind: "forbidden" });
  });

  it("blocks archiving active items", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const { archiveCatalogItem, createCatalogItem } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Active Item",
      descriptionEn: "Active test EN",
      descriptionAr: "Active test AR",
      serviceIds: ["ecommerce"],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "250",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    const result = await archiveCatalogItem(admin, created.id, 1);
    expect(result).toEqual({ kind: "conflict", reason: "item_active" });
  });

  it("blocks archiving when referenced by saved-draft or published questionnaire rules", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const { db } = await import("../src/server/db");
    const { questionnaireDraft, questionnairePublication, questionnaireVersion } =
      await import("../src/server/db/schema");
    const {
      archiveCatalogItem,
      createCatalogItem,
      getCatalogArchiveImpact,
    } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Referenced Rule Item",
      descriptionEn: "Rule test EN",
      descriptionAr: "Rule test AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "1200",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    // Save previous draft if exists
    const [previousDraft] = await db
      .select()
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, "current"))
      .limit(1);

    const draftWithRule = {
      services: [{ id: "ecommerce", slug: "ecommerce", label: { en: "E-Commerce", ar: "تجارة" } }],
      sections: [],
      questions: [],
      rules: [],
      estimateRules: [
        {
          id: "rule-test-draft-1",
          serviceId: "ecommerce",
          questionId: "q_platform",
          operator: "option_eq",
          optionIds: ["shopify"],
          value: null,
          catalogItemId: created.id,
          enabled: true,
        },
      ],
    };

    try {
      // Put rule in draft
      await db
        .insert(questionnaireDraft)
        .values({
          id: "current",
          revision: 100,
          definition: draftWithRule,
          updatedBy: admin.id,
          updatedAt: new Date(),
        })
        .onDuplicateKeyUpdate({
          set: { definition: draftWithRule, revision: 100, updatedAt: new Date() },
        });

      // Impact summary should show draft rule and canArchive: false
      const impactDraft = await getCatalogArchiveImpact(admin, created.id);
      expect(impactDraft.kind).toBe("ok");
      if (impactDraft.kind === "ok") {
        expect(impactDraft.canArchive).toBe(false);
        expect(impactDraft.draftRules).toHaveLength(1);
        expect(impactDraft.draftRules[0]?.ruleId).toBe("rule-test-draft-1");
      }

      // Archiving should be blocked
      const archiveAttempt = await archiveCatalogItem(admin, created.id, 1);
      expect(archiveAttempt).toMatchObject({
        kind: "conflict",
        reason: "referenced_by_rules",
      });

      // Now test published questionnaire rule blocking
      // Clear draft rule
      const draftClean = { ...draftWithRule, estimateRules: [] };
      await db
        .update(questionnaireDraft)
        .set({ definition: draftClean, updatedAt: new Date() })
        .where(eq(questionnaireDraft.id, "current"));

      // Create a published version referencing the catalog item
      const versionId = randomUUID();
      const liveDefWithRule = {
        services: [{ id: "ecommerce", slug: "ecommerce", label: { en: "E-Commerce", ar: "تجارة" } }],
        sections: [],
        questions: [],
        rules: [],
        estimateRules: [
          {
            id: "rule-test-live-1",
            serviceId: "ecommerce",
            questionId: "q_platform",
            operator: "option_eq",
            optionIds: ["shopify"],
            value: null,
            catalogItemId: created.id,
            enabled: true,
          },
        ],
      };

      const [prevPub] = await db
        .select()
        .from(questionnairePublication)
        .where(eq(questionnairePublication.id, "current"))
        .limit(1);

      await db.delete(questionnaireVersion).where(eq(questionnaireVersion.versionNumber, 99999));
      createdVersionIds.push(versionId);
      await db.insert(questionnaireVersion).values({
        id: versionId,
        versionNumber: 99999,
        label: "v99999",
        definition: liveDefWithRule,
        publishedBy: admin.id,
        createdAt: new Date(),
      });

      await db
        .insert(questionnairePublication)
        .values({
          id: "current",
          versionId,
          updatedAt: new Date(),
        })
        .onDuplicateKeyUpdate({
          set: { versionId, updatedAt: new Date() },
        });

      const impactLive = await getCatalogArchiveImpact(admin, created.id);
      expect(impactLive.kind).toBe("ok");
      if (impactLive.kind === "ok") {
        expect(impactLive.canArchive).toBe(false);
        expect(impactLive.liveRules).toHaveLength(1);
        expect(impactLive.liveRules[0]?.ruleId).toBe("rule-test-live-1");
      }

      const archiveAttemptLive = await archiveCatalogItem(admin, created.id, 1);
      expect(archiveAttemptLive).toMatchObject({
        kind: "conflict",
        reason: "referenced_by_rules",
      });

      // Restore publication
      if (prevPub) {
        await db
          .update(questionnairePublication)
          .set({ versionId: prevPub.versionId, updatedAt: prevPub.updatedAt })
          .where(eq(questionnairePublication.id, "current"));
      } else {
        await db.delete(questionnairePublication).where(eq(questionnairePublication.id, "current"));
      }
      await db.delete(questionnaireVersion).where(eq(questionnaireVersion.id, versionId));
    } finally {
      // Restore previous draft
      if (previousDraft) {
        await db
          .update(questionnaireDraft)
          .set({
            definition: previousDraft.definition,
            revision: previousDraft.revision,
            updatedAt: previousDraft.updatedAt,
          })
          .where(eq(questionnaireDraft.id, "current"));
      } else {
        await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
      }
    }
  });

  it("handles archive and restore with revisions, audit entries, and stale revision checks", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const { db } = await import("../src/server/db");
    const { pricingAudit, pricingCatalogItem, pricingCatalogRevision } =
      await import("../src/server/db/schema");
    const {
      archiveCatalogItem,
      createCatalogItem,
      restoreCatalogItem,
    } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Archive Lifecycle Item",
      descriptionEn: "Lifecycle EN",
      descriptionAr: "Lifecycle AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "999",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    // Stale revision rejection on archive
    const staleArchive = await archiveCatalogItem(admin, created.id, 999);
    expect(staleArchive).toEqual({ kind: "conflict", reason: "stale_revision" });

    // Successful archive
    const archived = await archiveCatalogItem(admin, created.id, 1);
    expect(archived).toEqual({ kind: "ok", id: created.id, revision: 2 });

    // Verify row state
    const [row] = await db
      .select()
      .from(pricingCatalogItem)
      .where(eq(pricingCatalogItem.id, created.id))
      .limit(1);
    expect(row?.archived).toBe(true);
    expect(row?.active).toBe(false);
    expect(row?.revisionNumber).toBe(2);

    // Verify revision snapshot includes archived: true
    const [rev2] = await db
      .select()
      .from(pricingCatalogRevision)
      .where(and(eq(pricingCatalogRevision.itemId, created.id), eq(pricingCatalogRevision.revisionNumber, 2)))
      .limit(1);
    expect(rev2).toBeDefined();
    expect((rev2?.snapshot as Record<string, unknown>)?.archived).toBe(true);

    // Verify audit entry for archive
    const [archiveAudit] = await db
      .select()
      .from(pricingAudit)
      .where(and(eq(pricingAudit.itemId, created.id), eq(pricingAudit.kind, "catalog_archived")))
      .limit(1);
    expect(archiveAudit).toBeDefined();
    expect(archiveAudit?.actorId).toBe(admin.id);

    // Cannot archive an already-archived item
    const repeatArchive = await archiveCatalogItem(admin, created.id, 2);
    expect(repeatArchive).toEqual({ kind: "conflict", reason: "item_already_archived" });

    // Stale revision rejection on restore
    const staleRestore = await restoreCatalogItem(admin, created.id, 1);
    expect(staleRestore).toEqual({ kind: "conflict", reason: "stale_revision" });

    // Successful restore (returns item to Inactive: active: false, archived: false)
    const restored = await restoreCatalogItem(admin, created.id, 2);
    expect(restored).toEqual({ kind: "ok", id: created.id, revision: 3 });

    const [restoredRow] = await db
      .select()
      .from(pricingCatalogItem)
      .where(eq(pricingCatalogItem.id, created.id))
      .limit(1);
    expect(restoredRow?.archived).toBe(false);
    expect(restoredRow?.active).toBe(false);
    expect(restoredRow?.revisionNumber).toBe(3);

    // Verify revision snapshot includes archived: false
    const [rev3] = await db
      .select()
      .from(pricingCatalogRevision)
      .where(and(eq(pricingCatalogRevision.itemId, created.id), eq(pricingCatalogRevision.revisionNumber, 3)))
      .limit(1);
    expect(rev3).toBeDefined();
    expect((rev3?.snapshot as Record<string, unknown>)?.archived).toBe(false);
    expect((rev3?.snapshot as Record<string, unknown>)?.active).toBe(false);

    // Verify audit entry for restore
    const [restoreAudit] = await db
      .select()
      .from(pricingAudit)
      .where(and(eq(pricingAudit.itemId, created.id), eq(pricingAudit.kind, "catalog_restored")))
      .limit(1);
    expect(restoreAudit).toBeDefined();
    expect(restoreAudit?.actorId).toBe(admin.id);

    // Cannot restore an item that is not archived
    const repeatRestore = await restoreCatalogItem(admin, created.id, 3);
    expect(repeatRestore).toEqual({ kind: "conflict", reason: "item_not_archived" });
  });

  it("rejects direct deletion and archived-item mutations", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const {
      archiveCatalogItem,
      createCatalogItem,
      deleteCatalogItem,
      duplicateCatalogItem,
      updateCatalogItem,
    } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Deletion Mutation Test Item",
      descriptionEn: "Mutation test EN",
      descriptionAr: "Mutation test AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "300",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    // 1. Direct deletion is disabled on server
    const deleteAttempt = await deleteCatalogItem(admin, created.id);
    expect(deleteAttempt).toEqual({ kind: "forbidden", reason: "deletion_disabled" });

    // Archive the item
    await archiveCatalogItem(admin, created.id, 1);

    // 2. Editing / activating an archived item is rejected
    const updateAttempt = await updateCatalogItem(admin, created.id, {
      internalName: "Edited While Archived",
      descriptionEn: "Mutation test EN",
      descriptionAr: "Mutation test AR",
      serviceIds: ["ecommerce"],
      active: true,
      pricingMethod: "fixed",
      fixedAmount: "350",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(updateAttempt).toEqual({ kind: "conflict", reason: "item_archived" });

    // 3. Duplicating an archived item is rejected
    const dupAttempt = await duplicateCatalogItem(admin, created.id);
    expect(dupAttempt).toEqual({ kind: "conflict", reason: "item_archived" });
  });

  it("handles historical pinned attempts: matching archived items produces review warnings without charges", async () => {
    loadLocalEnv();
    const { buildSuggestions } = await import("../src/features/estimates/suggest");

    const archivedItem = {
      id: "item-archived-historical",
      revision: 5,
      internalName: "Historical Archived Deliverable",
      description: { en: "Archived deliverable", ar: "تسليم مؤرشف" },
      serviceIds: ["ecommerce"],
      active: false,
      archived: true,
      pricingMethod: "fixed" as const,
      defaultHours: null,
      hourlyRateOverride: null,
      fixedAmount: "5000.00",
      billingFrequency: "once" as const,
      billingParty: "effective" as const,
      showOnProposal: true,
      internalNotes: "legacy note",
    };

    const rules = [
      {
        id: "rule-archived-1",
        serviceId: "ecommerce",
        questionId: "q_platform",
        operator: "option_eq" as const,
        optionIds: ["shopify"],
        value: null,
        catalogItemId: archivedItem.id,
        enabled: true,
      },
    ];

    const questions = [
      {
        id: "q_platform",
        type: "single_choice" as const,
        label: "Platform choice",
        options: [{ value: "shopify", label: { en: "Shopify", ar: "شوبيفاي" } }],
      },
    ];

    const result = buildSuggestions({
      serviceId: "ecommerce",
      locale: "en",
      rules,
      questions,
      applicableIds: new Set(["q_platform"]),
      answers: { q_platform: "shopify" },
      catalog: [archivedItem],
      globalRate: "100.00",
    });

    // Must NOT add an automatic charge or suggestion line!
    expect(result.suggestions).toHaveLength(0);

    // Must produce a clear review warning with reason "archived_catalog"
    expect(result.reviews).toHaveLength(1);
    expect(result.reviews[0]?.reason).toBe("archived_catalog");
    expect(result.reviews[0]?.catalogItemId).toBe(archivedItem.id);
    expect(result.reviews[0]?.label).toBe(archivedItem.internalName);
  });

  it("preserves existing estimate lines and references when catalog items are archived", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const { db } = await import("../src/server/db");
    const { estimateLine, submission } = await import("../src/server/db/schema");
    const {
      archiveCatalogItem,
      createCatalogItem,
      getCatalogArchiveImpact,
    } = await import("../src/server/staff/catalog");

    const created = await createCatalogItem(admin, {
      internalName: "Existing Estimate Linked Item",
      descriptionEn: "Estimate linked EN",
      descriptionAr: "Estimate linked AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "750",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    // Create submission and estimate line
    const { questionnairePublication } = await import("../src/server/db/schema");
    const [pub] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);

    const submissionId = randomUUID();
    createdSubmissionIds.push(submissionId);
    await db.insert(submission).values({
      id: submissionId,
      publicReference: randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase(),
      versionId: pub?.versionId ?? randomUUID(),
      answers: {},
      locale: "en",
      serviceId: "ecommerce",
      stage: "New Discovery",
      createdAt: new Date(),
    });

    const lineId = randomUUID();
    await db.insert(estimateLine).values({
      id: lineId,
      submissionId,
      catalogItemId: created.id,
      catalogRevision: 1,
      description: "Original deliverable description",
      pricingMethod: "fixed",
      amount: "750.00",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
      origin: "generated",
      createdAt: new Date(),
    });

    // Check impact summary reports the existing estimate reference
    const impact = await getCatalogArchiveImpact(admin, created.id);
    expect(impact.kind).toBe("ok");
    if (impact.kind === "ok") {
      expect(impact.estimateCount).toBe(1);
      expect(impact.canArchive).toBe(true); // Existing estimates do not block archiving!
    }

    // Archive the catalog item
    const archiveResult = await archiveCatalogItem(admin, created.id, 1);
    expect(archiveResult.kind).toBe("ok");

    // Existing estimate line must remain completely unchanged!
    const [lineAfterArchive] = await db
      .select()
      .from(estimateLine)
      .where(eq(estimateLine.id, lineId))
      .limit(1);
    expect(lineAfterArchive).toBeDefined();
    expect(lineAfterArchive?.catalogItemId).toBe(created.id); // Reference is NOT nulled!
    expect(lineAfterArchive?.amount).toBe("750.00");
    expect(lineAfterArchive?.description).toBe("Original deliverable description");
  });

  it("coordinates locking during concurrent archive and draft save operations without deadlocks", async () => {
    loadLocalEnv();
    const { admin } = await setupActors();
    const { archiveCatalogItem, createCatalogItem } = await import("../src/server/staff/catalog");
    const { cloneQuestionnaireDraft, loadQuestionnaireDraft, saveQuestionnaireDraft } =
      await import("../src/server/questionnaire/draft");
    const { questionnaireDraft } = await import("../src/server/db/schema");
    const { db } = await import("../src/server/db");

    // Clean up mock draft if left by test 3
    await db
      .delete(questionnaireDraft)
      .where(and(eq(questionnaireDraft.id, "current"), eq(questionnaireDraft.revision, 100)));

    const created = await createCatalogItem(admin, {
      internalName: "Concurrent Test Item",
      descriptionEn: "Concurrent test EN",
      descriptionAr: "Concurrent test AR",
      serviceIds: ["ecommerce"],
      active: false,
      pricingMethod: "fixed",
      fixedAmount: "100",
      billingFrequency: "once",
      billingParty: "effective",
      showOnProposal: true,
    });
    expect(created.kind).toBe("ok");
    if (created.kind !== "ok") return;
    createdCatalogItemIds.push(created.id);

    let currentDraft = await loadQuestionnaireDraft(admin);
    if (currentDraft.kind !== "ok") {
      currentDraft = await cloneQuestionnaireDraft(admin);
    }
    expect(currentDraft.kind).toBe("ok");
    if (currentDraft.kind !== "ok") return;

    // Execute archive and draft save concurrently
    const [archiveRes, draftRes] = await Promise.all([
      archiveCatalogItem(admin, created.id, 1),
      saveQuestionnaireDraft(admin, currentDraft.draft.definition, currentDraft.draft.revision),
    ]);

    expect(archiveRes.kind).toBe("ok");
    expect(draftRes.kind).toBe("ok");
  });
});
