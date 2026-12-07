import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { questionnaireSeed } from "../src/features/questionnaire/seed.ts";
import {
  applyServiceDetailsToDefinition,
  isServiceDetailsDirty,
  validateServiceSlugInput,
  type ServiceDetailsInput,
} from "../src/features/staff/service-details.ts";
import { questionIssues } from "../src/features/staff/questionnaire-dialog.tsx";
import type { ServiceSlugRecord } from "../src/features/questionnaire/slugs.ts";

describe("service details state and direct commit", () => {
  const admin = { id: "details-test-admin", role: "admin" as const };
  let previousDraft: {
    id: string;
    definition: unknown;
    revision: number;
    baseVersionId: string | null;
    restoredFromVersionId: string | null;
    updatedBy: string | null;
    updatedAt: Date;
  } | null = null;

  beforeAll(async () => {
    const { db } = await import("../src/server/db");
    const { questionnaireDraft } = await import("../src/server/db/schema");
    const [draft] = await db
      .select()
      .from(questionnaireDraft)
      .where(eq(questionnaireDraft.id, "current"))
      .limit(1);
    previousDraft = draft ?? null;
    if (draft) {
      await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    }
  });

  afterAll(async () => {
    const { db } = await import("../src/server/db");
    const { questionnaireDraft } = await import("../src/server/db/schema");
    await db.delete(questionnaireDraft).where(eq(questionnaireDraft.id, "current"));
    if (previousDraft) {
      await db.insert(questionnaireDraft).values(previousDraft);
    }
  });

  it("tracks dirty state across all Service Details fields and validates slugs cleanly", () => {
    const v2 = structuredClone(questionnaireSeed);
    const biz = v2.services.find((s) => s.id === "business")!;
    const cleanInput: ServiceDetailsInput = {
      label: { ...biz.label },
      description: { ...biz.description },
      slug: biz.slug ?? "",
      active: biz.active,
    };

    expect(
      isServiceDetailsDirty(v2, { creating: false, serviceId: "business" }, cleanInput),
    ).toBe(false);
    expect(
      isServiceDetailsDirty(v2, { creating: false, serviceId: "business" }, {
        ...cleanInput,
        slug: `  ${cleanInput.slug}  `,
      }),
    ).toBe(false);
    expect(
      isServiceDetailsDirty(v2, { creating: false, serviceId: "business" }, {
        ...cleanInput,
        label: { ...cleanInput.label, en: "Renamed Corporate" },
      }),
    ).toBe(true);
    expect(
      isServiceDetailsDirty(v2, { creating: false, serviceId: "business" }, {
        ...cleanInput,
        description: { ...cleanInput.description, ar: "وصف محدث" },
      }),
    ).toBe(true);
    expect(
      isServiceDetailsDirty(v2, { creating: false, serviceId: "business" }, {
        ...cleanInput,
        active: !cleanInput.active,
      }),
    ).toBe(true);

    // Creating mode
    const emptyCreate: ServiceDetailsInput = {
      label: { en: "", ar: "" },
      description: { en: "", ar: "" },
      slug: "",
      active: false,
    };
    expect(isServiceDetailsDirty(v2, { creating: true, serviceId: null }, emptyCreate)).toBe(false);
    expect(
      isServiceDetailsDirty(v2, { creating: true, serviceId: null }, {
        ...emptyCreate,
        label: { en: "Landing Page", ar: "" },
      }),
    ).toBe(true);

    const slugRecords: ServiceSlugRecord[] = [
      {
        slug: "old-ecom-alias",
        serviceId: "ecommerce",
        isCurrent: false,
      },
    ];
    expect(
      validateServiceSlugInput("bad slug!", {
        creating: false,
        serviceId: "business",
        services: v2.services,
        slugRecords,
      }),
    ).toBe("slug_invalid");
    expect(
      validateServiceSlugInput(v2.services[1]!.slug!, {
        creating: false,
        serviceId: "business",
        services: v2.services,
        slugRecords,
      }),
    ).toBe("slug_duplicate");
    expect(
      validateServiceSlugInput("old-ecom-alias", {
        creating: false,
        serviceId: "business",
        services: v2.services,
        slugRecords,
      }),
    ).toBe("slug_reserved");
    expect(
      validateServiceSlugInput("old-ecom-alias", {
        creating: false,
        serviceId: "ecommerce",
        services: v2.services,
        slugRecords,
      }),
    ).toBeNull();
  });

  it("commits pending Details edits and new service creation directly into saveQuestionnaireDraft", async () => {
    const {
      cloneQuestionnaireDraft,
      discardQuestionnaireDraft,
      loadQuestionnaireDraft,
      saveQuestionnaireDraft,
    } = await import("../src/server/questionnaire/draft");

    const pre = await loadQuestionnaireDraft(admin);
    if (pre.kind === "ok") {
      await discardQuestionnaireDraft(admin, pre.draft.revision);
    }

    const cloned = await cloneQuestionnaireDraft(admin);
    expect(cloned.kind).toBe("ok");
    if (cloned.kind !== "ok") return;

    const currentDef = cloned.draft.definition;
    const previousBizCompanyId = currentDef.systemBindings.companyNameQuestionId.business;

    // Invalid Details return field-specific error without mutating draft
    const invalidCommit = applyServiceDetailsToDefinition(
      currentDef,
      {
        creating: false,
        serviceId: "business",
        slugRecords: cloned.slugRecords,
        reservedSlugs: ["ecommerce"],
      },
      {
        label: { en: " ", ar: "موقع شركات" },
        description: { en: "Desc", ar: "وصف" },
        slug: "corporate-sites",
        active: true,
      },
    );
    expect(invalidCommit).toEqual({ ok: false, field: "label.en", code: "required" });

    // Edit existing service Details and immediately save (simulating "Save draft and exit")
    const editCommit = applyServiceDetailsToDefinition(
      currentDef,
      {
        creating: false,
        serviceId: "business",
        slugRecords: cloned.slugRecords,
        reservedSlugs: cloned.slugRecords.map((r) => r.slug),
      },
      {
        label: { en: "Corporate Platforms", ar: "منصات الشركات" },
        description: { en: "Updated corporate description", ar: "وصف محدث للشركات" },
        slug: "corporate-platforms",
        active: false,
      },
    );
    expect(editCommit.ok).toBe(true);
    if (!editCommit.ok) return;
    expect(editCommit.changed).toBe(true);

    const savedEdit = await saveQuestionnaireDraft(
      admin,
      editCommit.definition,
      cloned.draft.revision,
    );
    expect(savedEdit.kind).toBe("ok");
    if (savedEdit.kind !== "ok") return;

    const reloadedAfterEdit = await loadQuestionnaireDraft(admin);
    expect(reloadedAfterEdit.kind).toBe("ok");
    if (reloadedAfterEdit.kind !== "ok") return;
    const reloadedBiz = reloadedAfterEdit.draft.definition.services.find((s) => s.id === "business");
    expect(reloadedBiz?.label).toEqual({ en: "Corporate Platforms", ar: "منصات الشركات" });
    expect(reloadedBiz?.description).toEqual({
      en: "Updated corporate description",
      ar: "وصف محدث للشركات",
    });
    expect(reloadedBiz?.slug).toBe("corporate-platforms");
    expect(reloadedBiz?.active).toBe(false);
    expect(reloadedAfterEdit.draft.definition.systemBindings.companyNameQuestionId.business).toBe(
      previousBizCompanyId,
    );

    // Create a brand new service with blank slug -> auto-slug, starter step + project name question, immediate save -> reload
    const createCommit = applyServiceDetailsToDefinition(
      reloadedAfterEdit.draft.definition,
      {
        creating: true,
        serviceId: null,
        slugRecords: reloadedAfterEdit.slugRecords,
        reservedSlugs: new Set(["mobile-app"]),
      },
      {
        label: { en: "Mobile App", ar: "تطبيق جوال" },
        description: { en: "iOS and Android app", ar: "تطبيق أيفون وأندرويد" },
        slug: "",
        active: false,
      },
    );
    expect(createCommit.ok).toBe(true);
    if (!createCommit.ok) return;
    expect(createCommit.slug).toBe("mobile-app-2");

    const savedCreate = await saveQuestionnaireDraft(
      admin,
      createCommit.definition,
      reloadedAfterEdit.draft.revision,
    );
    expect(savedCreate.kind).toBe("ok");
    if (savedCreate.kind !== "ok") return;

    const reloadedAfterCreate = await loadQuestionnaireDraft(admin);
    expect(reloadedAfterCreate.kind).toBe("ok");
    if (reloadedAfterCreate.kind !== "ok") return;
    const createdSvc = reloadedAfterCreate.draft.definition.services.find(
      (s) => s.id === createCommit.serviceId,
    );
    expect(createdSvc?.label).toEqual({ en: "Mobile App", ar: "تطبيق جوال" });
    expect(createdSvc?.description).toEqual({
      en: "iOS and Android app",
      ar: "تطبيق أيفون وأندرويد",
    });
    expect(createdSvc?.slug).toBe("mobile-app-2");
    expect(createdSvc?.active).toBe(false);

    const createdFlow = reloadedAfterCreate.draft.definition.flows.find(
      (f) => f.serviceId === createCommit.serviceId,
    );
    expect(createdFlow?.steps).toHaveLength(1);
    const starterStepId = createdFlow?.steps[0]?.stepId;
    const starterStep = reloadedAfterCreate.draft.definition.steps.find((s) => s.id === starterStepId);
    expect(starterStep?.title).toEqual({ en: "About your project", ar: "عن مشروعك" });
    const starterQId = createdFlow?.steps[0]?.questions[0]?.questionId;
    const starterQ = reloadedAfterCreate.draft.definition.questions.find((q) => q.id === starterQId);
    expect(starterQ?.type).toBe("short_text");
    expect(starterQ?.required).toBe(true);
    expect(starterQ?.label).toEqual({ en: "Company or project name", ar: "اسم الشركة أو المشروع" });
    expect(
      reloadedAfterCreate.draft.definition.systemBindings.companyNameQuestionId[createCommit.serviceId],
    ).toBe(starterQId);
  });

  it("validates notice conditions inside editor questionIssues helper", () => {
    const v2 = structuredClone(questionnaireSeed);
    const bizFlow = v2.flows.find((f) => f.serviceId === "business")!;
    const firstStepId = bizFlow.steps[0]!.stepId;
    const targetQ = structuredClone(
      v2.questions.find((q) => q.id === bizFlow.steps[0]!.questions[0]!.questionId)!,
    );
    const laterQId = bizFlow.steps[0]!.questions[2]!.questionId;
    const t = ((key: string) => key) as unknown as Parameters<typeof questionIssues>[3];

    // Valid self-reference on single_choice question with valid notice text passes
    const choiceQ = structuredClone(
      v2.questions.find((q) => q.id === "b_project")!,
    );
    choiceQ.notice = {
      when: { op: "eq", field: choiceQ.id, value: choiceQ.options![0]!.value },
      text: { en: "Check domain", ar: "تحقق من النطاق" },
    };
    expect(
      questionIssues(
        v2,
        choiceQ,
        [{ scope: "business", stepId: bizFlow.steps[1]?.stepId ?? firstStepId, visibleWhen: { op: "always" } }],
        t,
      ),
    ).toEqual([]);

    // Invalid: blank notice text + references later multi_choice question (b_audience) with wrong operator ("eq") + missing option
    targetQ.notice = {
      when: {
        op: "and",
        rules: [
          { op: "eq", field: laterQId, value: "missing_opt" },
        ],
      },
      text: { en: "", ar: "نص" },
    };
    const issues = questionIssues(
      v2,
      targetQ,
      [{ scope: "business", stepId: firstStepId, visibleWhen: { op: "always" } }],
      t,
    );
    expect(issues.some((i) => i.tab === "conditions" && i.field === "notice" && i.message === "questionTextRequired")).toBe(true);
    expect(issues.some((i) => i.tab === "conditions" && i.field === "notice" && i.message === "noticeSourceInvalid")).toBe(true);
    expect(issues.some((i) => i.tab === "conditions" && i.field === "notice" && i.message === "conditionOperatorInvalid")).toBe(true);
    expect(issues.some((i) => i.tab === "conditions" && i.field === "notice" && i.message === "conditionOptionMissing")).toBe(true);
  });
});
