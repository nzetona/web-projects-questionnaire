import { randomUUID } from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import type { Definition } from "../src/features/questionnaire/types";
import { adaptToV2 } from "../src/features/questionnaire/v2";

let mockedSession: {
  user: { id: string; role: "admin" | "staff"; name: string; email: string };
} | null = null;

vi.mock("@/server/auth/access", () => ({
  requireActiveSession: async () => mockedSession,
}));

describe("draft conversion idempotency, publish/discard concurrency, and route contracts", () => {
  const adminId = randomUUID();
  const staffId = randomUUID();
  const admin = { id: adminId, role: "admin" as const };
  const createdUserIds: string[] = [];
  const createdVersionIds: string[] = [];
  const createdAttemptIds: string[] = [];
  const createdSubmissionIds: string[] = [];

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
        name: "Concurrency Admin",
        email: `concurrency-admin-${adminId}@example.com`,
        emailVerified: true,
        role: "admin",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: staffId,
        name: "Concurrency Staff",
        email: `concurrency-staff-${staffId}@example.com`,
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

  beforeEach(() => {
    mockedSession = null;
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const {
      attempt,
      downloadGrant,
      estimateGeneration,
      estimateLine,
      proposalRevision,
      questionnaireDraft,
      questionnairePublication,
      questionnaireVersion,
      serviceSlug,
      submission,
      user,
    } = await import("../src/server/db/schema");

    if (createdSubmissionIds.length > 0) {
      await db.delete(proposalRevision).where(inArray(proposalRevision.submissionId, createdSubmissionIds));
      await db.delete(estimateLine).where(inArray(estimateLine.submissionId, createdSubmissionIds));
      await db.delete(estimateGeneration).where(inArray(estimateGeneration.submissionId, createdSubmissionIds));
      await db.delete(downloadGrant).where(inArray(downloadGrant.submissionId, createdSubmissionIds));
      await db.delete(submission).where(inArray(submission.id, createdSubmissionIds));
    }
    if (createdAttemptIds.length > 0) {
      await db.delete(attempt).where(inArray(attempt.id, createdAttemptIds));
    }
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
      await db.delete(user).where(inArray(user.id, createdUserIds));
    }
  });

  it("converts legacy v1 and shared-content v2 drafts atomically once, persists identical IDs across concurrent reads, and rejects pre-conversion revisions", async () => {
    const { db } = await import("../src/server/db");
    const { questionnaireDraft } = await import("../src/server/db/schema");
    const {
      discardQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");

    // 1) Legacy v1 draft stored at revision 1
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    const legacyV1: Definition = structuredClone(questionnaireSeed);
    await db.insert(questionnaireDraft).values({
      id: "current",
      definition: legacyV1,
      revision: 1,
      baseVersionId: previousPublicationVersionId,
      restoredFromVersionId: null,
      updatedBy: adminId,
      updatedAt: new Date(),
    });

    const firstRead = await loadQuestionnaireDraft(admin);
    expect(firstRead.kind).toBe("ok");
    if (firstRead.kind !== "ok") return;
    expect(firstRead.draft.revision).toBe(2);
    expect(firstRead.draft.definition.schemaVersion).toBe(2);

    // Pre-conversion revision (1) is now stale and must return conflict on save/publish/discard
    expect(await saveQuestionnaireDraft(admin, firstRead.draft.definition, 1)).toEqual({
      kind: "conflict",
    });
    expect(await publishQuestionnaireDraft(admin, "stale", 1)).toEqual({
      kind: "conflict",
    });
    expect(await discardQuestionnaireDraft(admin, 1)).toEqual({
      kind: "conflict",
    });

    // Repeated reads return exact same IDs and revision 2
    const secondRead = await loadQuestionnaireDraft(admin);
    expect(secondRead.kind).toBe("ok");
    if (secondRead.kind === "ok") {
      expect(secondRead.draft.revision).toBe(2);
      expect(secondRead.draft.definition).toEqual(firstRead.draft.definition);
    }

    // 2) Concurrent shared-content v2 conversion on revision 5 -> converges atomically to revision 6
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    const sharedV2 = adaptToV2(questionnaireSeed);
    const bizStep2 = sharedV2.flows.find((f) => f.serviceId === "business")!.steps[1]!;
    const bAud = sharedV2.questions.find((q) => q.id === "b_audience")!;
    bAud.notice = {
      text: { en: "Shared notice", ar: "ملاحظة" },
      when: { op: "has", field: "b_audience", value: bAud.options![0]!.value },
    };
    sharedV2.flows.find((f) => f.serviceId === "ecommerce")!.steps.push(structuredClone(bizStep2));

    await db.insert(questionnaireDraft).values({
      id: "current",
      definition: sharedV2,
      revision: 5,
      baseVersionId: previousPublicationVersionId,
      restoredFromVersionId: null,
      updatedBy: adminId,
      updatedAt: new Date(),
    });

    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => loadQuestionnaireDraft(admin)),
    );
    for (const res of concurrent) {
      expect(res.kind).toBe("ok");
    }
    const firstConcurrent = concurrent[0];
    if (firstConcurrent?.kind !== "ok") return;
    expect(firstConcurrent.draft.revision).toBe(6);

    for (const res of concurrent) {
      if (res.kind !== "ok") continue;
      expect(res.draft.revision).toBe(6);
      expect(res.draft.definition).toEqual(firstConcurrent.draft.definition);
    }

    // Subsequent sequential read after "restart/reload" still has identical IDs & revision 6
    const afterConcurrent = await loadQuestionnaireDraft(admin);
    expect(afterConcurrent.kind).toBe("ok");
    if (afterConcurrent.kind === "ok") {
      expect(afterConcurrent.draft.revision).toBe(6);
      expect(afterConcurrent.draft.definition).toEqual(firstConcurrent.draft.definition);
    }
  });

  it("handles concurrent cloneQuestionnaireDraft on an empty table and preserves historical versions/attempts/proposals on restore", async () => {
    const { db } = await import("../src/server/db");
    const {
      attempt,
      estimateGeneration,
      proposalRevision,
      questionnaireDraft,
      questionnaireVersion,
      submission,
    } = await import("../src/server/db/schema");
    const {
      cloneQuestionnaireDraft,
      loadQuestionnaireDraft,
      restoreQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { attemptSecretHash } = await import("../src/server/questionnaire/attempt");

    // Concurrent clone on empty table
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    const clones = await Promise.all([
      cloneQuestionnaireDraft(admin),
      cloneQuestionnaireDraft(admin),
      cloneQuestionnaireDraft(admin),
    ]);
    for (const c of clones) expect(c.kind).toBe("ok");
    const firstClone = clones[0];
    if (firstClone?.kind !== "ok") return;
    const createdFlags = clones.filter((c) => c.kind === "ok" && c.created);
    expect(createdFlags).toHaveLength(1);
    for (const c of clones) {
      if (c.kind !== "ok") continue;
      expect(c.draft.revision).toBe(1);
      expect(c.draft.definition).toEqual(firstClone.draft.definition);
    }

    // Historical shared-content version with pinned attempt, submission, estimate, and approved proposal
    const [{ maxVersion = 0 } = {}] = await db
      .select({ maxVersion: questionnaireVersion.versionNumber })
      .from(questionnaireVersion)
      .orderBy(desc(questionnaireVersion.versionNumber))
      .limit(1);

    const histVersionId = randomUUID();
    const sharedHistorical = adaptToV2(questionnaireSeed);
    sharedHistorical.flows
      .find((f) => f.serviceId === "ecommerce")!
      .steps.push(structuredClone(sharedHistorical.flows.find((f) => f.serviceId === "business")!.steps[1]!));
    const snapshotJson = JSON.stringify(sharedHistorical);

    await db.insert(questionnaireVersion).values({
      id: histVersionId,
      versionNumber: maxVersion + 1,
      label: "historical-shared",
      definition: sharedHistorical,
      publishedBy: adminId,
      changeSummary: "Historical shared fixture",
      createdAt: new Date(),
    });
    createdVersionIds.push(histVersionId);

    const attemptId = randomUUID();
    const secret = `hist-secret-${attemptId}`;
    await db.insert(attempt).values({
      id: attemptId,
      secretHash: attemptSecretHash(secret),
      versionId: histVersionId,
      lockedServiceId: null,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    });
    createdAttemptIds.push(attemptId);

    const subId = randomUUID();
    await db.insert(submission).values({
      id: subId,
      publicReference: `HIST${subId.slice(0, 12).toUpperCase()}`,
      versionId: histVersionId,
      locale: "en",
      serviceId: "business",
      answers: { service: "business", b_name: "Historic Co" },
      stage: "Proposal Sent",
      ownerId: adminId,
      createdAt: new Date(),
    });
    createdSubmissionIds.push(subId);

    await db.insert(estimateGeneration).values({
      submissionId: subId,
      status: "ok",
      versionId: histVersionId,
      catalogRevisions: {},
      attemptedAt: new Date(),
      actorId: adminId,
    });
    await db.insert(proposalRevision).values({
      id: randomUUID(),
      submissionId: subId,
      revisionNumber: 1,
      status: "approved",
      snapshot: { company: "Historic Co", totals: [] },
      pricingSnapshot: { lines: [] },
      storageKey: `${subId}/approved.pdf`,
      submittedBy: adminId,
      reviewedBy: adminId,
      createdAt: new Date(),
      reviewedAt: new Date(),
    });

    const restored = await restoreQuestionnaireDraft(admin, histVersionId, 1, true);
    expect(restored.kind).toBe("ok");
    if (restored.kind !== "ok") return;
    expect(restored.draft.revision).toBe(2);
    expect(restored.draft.restoredFromVersionId).toBe(histVersionId);

    // Reloading after restore returns identical IDs and stays at revision 2
    const afterRestore = await loadQuestionnaireDraft(admin);
    expect(afterRestore.kind).toBe("ok");
    if (afterRestore.kind === "ok") {
      expect(afterRestore.draft.revision).toBe(2);
      expect(afterRestore.draft.definition).toEqual(restored.draft.definition);
    }

    // Historical version JSON, attempt pin, estimate, and approved proposal remain untouched!
    const [histRow] = await db
      .select({ definition: questionnaireVersion.definition })
      .from(questionnaireVersion)
      .where(eq(questionnaireVersion.id, histVersionId))
      .limit(1);
    const actualHist =
      typeof histRow?.definition === "string"
        ? histRow.definition
        : JSON.stringify(histRow?.definition);
    expect(JSON.parse(actualHist)).toEqual(JSON.parse(snapshotJson));

    const [attemptRow] = await db
      .select({ versionId: attempt.versionId })
      .from(attempt)
      .where(eq(attempt.id, attemptId))
      .limit(1);
    expect(attemptRow?.versionId).toBe(histVersionId);

    const [proposalRow] = await db
      .select({ status: proposalRevision.status, storageKey: proposalRevision.storageKey })
      .from(proposalRevision)
      .where(eq(proposalRevision.submissionId, subId))
      .limit(1);
    expect(proposalRow).toEqual({
      status: "approved",
      storageKey: `${subId}/approved.pdf`,
    });
  });

  it("enforces transactional locking and revision checks across save, publish, and discard and exposes consistent route contracts", async () => {
    const { db } = await import("../src/server/db");
    const {
      questionnaireDraft,
      questionnairePublication,
      questionnaireVersion,
    } = await import("../src/server/db/schema");
    const {
      cloneQuestionnaireDraft,
      discardQuestionnaireDraft,
      loadQuestionnaireDraft,
      publishQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");
    const { publishQuestionnaire } = await import("../src/server/questionnaire/publish");
    const { DELETE, GET, PUT } = await import("../src/app/api/staff/questionnaire/draft/route");
    const { POST: publishRoute } = await import("../src/app/api/staff/questionnaire/publish/route");
    const { POST: restoreRoute } = await import("../src/app/api/staff/questionnaire/restore/route");

    // Reset clean draft
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    const cloned = await cloneQuestionnaireDraft(admin);
    expect(cloned.kind).toBe("ok");
    if (cloned.kind !== "ok") return;

    // 1) Concurrent save & publish with same revision: both race safely; at least save+publish serialize, stale revision loses if save commits first or publish publishes saved=1 without race corruption!
    // Actually wait: publish at rev=1 does NOT bump draft revision if not converted, so let's specifically verify BOTH orders AND stale publish!
    // Wait: first test stale publish rejection after save bumps revision 1 -> 2:
    const v1Def = structuredClone(cloned.draft.definition);
    v1Def.questions[0] = {
      ...v1Def.questions[0]!,
      label: { ...v1Def.questions[0]!.label, en: "Updated question label" },
    };
    const [raceSave, racePublish] = await Promise.all([
      saveQuestionnaireDraft(admin, v1Def, 1),
      publishQuestionnaireDraft(admin, "Concurrent publish", 1),
    ]);
    // Either save succeeded (rev->2) and publish saw rev 2 != 1 ("conflict"), OR publish succeeded on rev 1 before save ran
    expect([raceSave.kind, racePublish.kind]).toContain("ok");
    if (racePublish.kind === "ok") {
      createdVersionIds.push(racePublish.versionId);
      // Wait: if publish ran first at rev 1, save also succeeded at rev 1 -> both ok is valid because publish didn't bump rev, AND published version equals rev 1 (pre-save), NOT partial!
      const [pubVer] = await db
        .select({ definition: questionnaireVersion.definition })
        .from(questionnaireVersion)
        .where(eq(questionnaireVersion.id, racePublish.versionId))
        .limit(1);
      const parsed =
        typeof pubVer?.definition === "string" ? JSON.parse(pubVer.definition) : pubVer?.definition;
      expect(parsed.questions[0].label.en).toBe(cloned.draft.definition.questions[0]!.label.en);
    } else {
      expect(racePublish.kind).toBe("conflict");
    }

    // Reload current draft revision & verify explicit stale publish conflict
    const latest = await loadQuestionnaireDraft(admin);
    expect(latest.kind).toBe("ok");
    if (latest.kind !== "ok") return;
    expect(await publishQuestionnaireDraft(admin, "Stale rev", latest.draft.revision - 1)).toEqual({
      kind: "conflict",
    });

    // 2) Concurrent publishQuestionnaire calls allocate sequential versionNumbers without collision
    const [pA, pB] = await Promise.all([
      publishQuestionnaire(latest.draft.definition, "concurrent-a"),
      publishQuestionnaire(latest.draft.definition, "concurrent-b"),
    ]);
    createdVersionIds.push(pA.versionId, pB.versionId);
    const versionRows = await db
      .select({ id: questionnaireVersion.id, versionNumber: questionnaireVersion.versionNumber })
      .from(questionnaireVersion)
      .where(inArray(questionnaireVersion.id, [pA.versionId, pB.versionId]));
    expect(versionRows).toHaveLength(2);
    expect(new Set(versionRows.map((r) => r.versionNumber)).size).toBe(2);

    // 3) Invalid publish rolls back cleanly without creating partial version/publication rows
    const [pubBeforeInvalid] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    const [{ maxVersion: maxBeforeInvalid = 0 } = {}] = await db
      .select({ maxVersion: questionnaireVersion.versionNumber })
      .from(questionnaireVersion)
      .orderBy(desc(questionnaireVersion.versionNumber))
      .limit(1);

    const invalidRuleDef = structuredClone(latest.draft.definition);
    invalidRuleDef.estimateRules = [
      {
        id: "missing-catalog-rule",
        serviceId: "business",
        questionId: "b_project",
        operator: "option_eq",
        optionIds: ["new"],
        value: null,
        catalogItemId: "non-existent-catalog-id",
        enabled: true,
      },
    ];
    const savedInvalidRule = await saveQuestionnaireDraft(admin, invalidRuleDef, latest.draft.revision);
    expect(savedInvalidRule.kind).toBe("ok");
    if (savedInvalidRule.kind !== "ok") return;
    const failedPub = await publishQuestionnaireDraft(admin, "Should fail", savedInvalidRule.revision);
    expect(failedPub.kind).toBe("invalid");

    const [pubAfterInvalid] = await db
      .select({ versionId: questionnairePublication.versionId })
      .from(questionnairePublication)
      .where(eq(questionnairePublication.id, "current"))
      .limit(1);
    const [{ maxVersion: maxAfterInvalid = 0 } = {}] = await db
      .select({ maxVersion: questionnaireVersion.versionNumber })
      .from(questionnaireVersion)
      .orderBy(desc(questionnaireVersion.versionNumber))
      .limit(1);
    expect(pubAfterInvalid?.versionId).toBe(pubBeforeInvalid?.versionId);
    expect(maxAfterInvalid).toBe(maxBeforeInvalid);

    // 4) Discard rejects missing/stale revision and races safely against save
    expect(await discardQuestionnaireDraft(admin)).toEqual({ kind: "conflict" });
    expect(await discardQuestionnaireDraft(admin, savedInvalidRule.revision - 1)).toEqual({
      kind: "conflict",
    });

    const cleanDef = structuredClone(latest.draft.definition);
    const [concurrentSave, concurrentDiscard] = await Promise.all([
      saveQuestionnaireDraft(admin, cleanDef, savedInvalidRule.revision),
      discardQuestionnaireDraft(admin, savedInvalidRule.revision),
    ]);
    if (concurrentDiscard.kind === "ok") {
      expect(["not_found", "conflict"]).toContain(concurrentSave.kind);
      // Recreate draft for route handler tests
      await cloneQuestionnaireDraft(admin);
    } else {
      expect(concurrentDiscard.kind).toBe("conflict");
      expect(concurrentSave.kind).toBe("ok");
    }

    // 5) Route handler contracts (/api/staff/questionnaire/draft, /publish, /restore)
    mockedSession = null;
    expect((await GET()).status).toBe(401);
    expect(
      (
        await DELETE(
          new Request("http://localhost/api/staff/questionnaire/draft", {
            method: "DELETE",
            body: JSON.stringify({ revision: 1 }),
          }),
        )
      ).status,
    ).toBe(401);

    mockedSession = {
      user: { id: staffId, role: "staff", name: "Staff", email: "staff@example.com" },
    };
    expect(
      (
        await DELETE(
          new Request("http://localhost/api/staff/questionnaire/draft", {
            method: "DELETE",
            body: JSON.stringify({ revision: 1 }),
          }),
        )
      ).status,
    ).toBe(403);

    mockedSession = {
      user: { id: adminId, role: "admin", name: "Admin", email: "admin@example.com" },
    };
    const getRes = await GET();
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as {
      draft: { revision: number; definition: ReturnType<typeof adaptToV2> };
    };
    const rev = getBody.draft.revision;

    // PUT returns updated definition & revision, and rejects stale rev with 409
    const putDef = structuredClone(getBody.draft.definition);
    putDef.services[0] = {
      ...putDef.services[0]!,
      description: { en: "Route saved desc", ar: "وصف محفوظ" },
    };
    const putOk = await PUT(
      new Request("http://localhost/api/staff/questionnaire/draft", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ definition: putDef, revision: rev }),
      }),
    );
    expect(putOk.status).toBe(200);
    const putOkBody = (await putOk.json()) as {
      revision: number;
      definition: { services: { description: { en: string } }[] };
      slugRecords: unknown[];
      publishedLinks: unknown;
    };
    expect(putOkBody.revision).toBe(rev + 1);
    expect(putOkBody.definition.services[0]?.description.en).toBe("Route saved desc");
    expect(Array.isArray(putOkBody.slugRecords)).toBe(true);
    expect(putOkBody.publishedLinks).toBeTruthy();

    // Publish route rejects stale revision with 409, accepts current revision
    const pubStale = await publishRoute(
      new Request("http://localhost/api/staff/questionnaire/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changeSummary: "stale", revision: rev }),
      }),
    );
    expect(pubStale.status).toBe(409);

    const pubOk = await publishRoute(
      new Request("http://localhost/api/staff/questionnaire/publish", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ changeSummary: "route publish", revision: putOkBody.revision }),
      }),
    );
    expect(pubOk.status).toBe(200);
    const pubOkBody = (await pubOk.json()) as { versionId: string };
    createdVersionIds.push(pubOkBody.versionId);

    // Restore route returns 409 on stale revision, 200 with publishedLinks on valid restore
    const restoreStale = await restoreRoute(
      new Request("http://localhost/api/staff/questionnaire/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          versionId: previousPublicationVersionId ?? pubOkBody.versionId,
          revision: rev,
          confirm: true,
        }),
      }),
    );
    expect(restoreStale.status).toBe(409);

    const restoreOk = await restoreRoute(
      new Request("http://localhost/api/staff/questionnaire/restore", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          versionId: previousPublicationVersionId ?? pubOkBody.versionId,
          revision: putOkBody.revision,
          confirm: true,
        }),
      }),
    );
    expect(restoreOk.status).toBe(200);
    const restoreBody = (await restoreOk.json()) as {
      draft: { revision: number };
      publishedLinks: unknown;
    };
    expect(restoreBody.publishedLinks).toBeTruthy();

    // DELETE draft requires revision -> 409 without/stale revision, 200 on matching, 404 after deleted
    const delMissingRev = await DELETE(
      new Request("http://localhost/api/staff/questionnaire/draft", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      }),
    );
    expect(delMissingRev.status).toBe(409);

    const delStaleRev = await DELETE(
      new Request("http://localhost/api/staff/questionnaire/draft", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: restoreBody.draft.revision - 1 }),
      }),
    );
    expect(delStaleRev.status).toBe(409);

    const delOk = await DELETE(
      new Request("http://localhost/api/staff/questionnaire/draft", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: restoreBody.draft.revision }),
      }),
    );
    expect(delOk.status).toBe(200);

    const delNotFound = await DELETE(
      new Request("http://localhost/api/staff/questionnaire/draft", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: restoreBody.draft.revision }),
      }),
    );
    expect(delNotFound.status).toBe(404);
  });
});
