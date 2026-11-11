import { describe, expect, it } from "vitest";
import { catalogPriceSummary, catalogRuleLinks, catalogRuleUsage } from "../src/features/estimates/catalog-display.ts";

describe("catalog display", () => {
  it("summarizes an hourly item that uses the default rate", () => {
    expect(
      catalogPriceSummary(
        { pricingMethod: "hourly", defaultHours: "10", hourlyRateOverride: null, fixedAmount: null },
        "150.00",
      ),
    ).toEqual({ kind: "hourly", hours: "10", rate: "AED 150.00", amount: "AED 1,500.00", custom: false });
  });

  it("marks a custom hourly rate and a missing price", () => {
    expect(
      catalogPriceSummary(
        { pricingMethod: "hourly", defaultHours: "2", hourlyRateOverride: "200", fixedAmount: null },
        "150.00",
      ),
    ).toMatchObject({ kind: "hourly", custom: true, amount: "AED 400.00" });
    expect(
      catalogPriceSummary({ pricingMethod: "fixed", defaultHours: null, hourlyRateOverride: null, fixedAmount: null }, "150.00"),
    ).toEqual({ kind: "missing", reason: "missing_amount" });
    expect(
      catalogPriceSummary({ pricingMethod: "fixed", defaultHours: null, hourlyRateOverride: null, fixedAmount: "0" }, "150.00"),
    ).toEqual({ kind: "fixed", amount: "AED 0.00" });
  });

  it("lists published rules that reference a catalog item", () => {
    const links = catalogRuleLinks({
      services: [{ id: "business", label: { en: "Business", ar: "أعمال" } }],
      questions: [
        {
          id: "b_project",
          label: { en: "Project", ar: "المشروع" },
          options: [{ value: "new", label: { en: "New", ar: "جديد" } }],
        },
      ],
      estimateRules: [
        {
          id: "rule-1",
          serviceId: "business",
          questionId: "b_project",
          operator: "option_eq",
          optionIds: ["new"],
          value: null,
          catalogItemId: "item-1",
          enabled: true,
        },
      ],
    });
    const usage = catalogRuleUsage({
      live: null,
      draft: {
        services: [{ id: "business", label: { en: "Business", ar: "أعمال" } }],
        questions: [{ id: "b_project", label: { en: "Project", ar: "المشروع" } }],
        estimateRules: [
          {
            id: "draft-rule",
            serviceId: "business",
            questionId: "b_project",
            operator: "option_eq",
            optionIds: ["new"],
            value: null,
            catalogItemId: "item-1",
            enabled: true,
          },
        ],
      },
      history: [
        {
          versionNumber: 6,
          definition: {
            services: [{ id: "business", label: { en: "Business", ar: "أعمال" } }],
            questions: [{ id: "b_project", label: { en: "Project", ar: "المشروع" } }],
            estimateRules: [
              {
                id: "old-rule",
                serviceId: "business",
                questionId: "b_project",
                operator: "option_eq",
                optionIds: ["new"],
                value: null,
                catalogItemId: "item-1",
                enabled: true,
              },
            ],
          },
        },
      ],
    });
    expect(usage.map((link) => ({ scope: link.scope, ruleId: link.ruleId, versionNumber: link.versionNumber }))).toEqual([
      { scope: "draft", ruleId: "draft-rule", versionNumber: null },
      { scope: "history", ruleId: "old-rule", versionNumber: 6 },
    ]);

    expect(links).toEqual([
      {
        ruleId: "rule-1",
        catalogItemId: "item-1",
        enabled: true,
        operator: "option_eq",
        serviceLabel: { en: "Business", ar: "أعمال" },
        questionLabel: { en: "Project", ar: "المشروع" },
        detail: { en: "New", ar: "جديد" },
      },
    ]);
  });
});
