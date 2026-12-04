import { describe, expect, it } from "vitest";
import {
  applicableAnswers,
  noticeVisible,
  questionIsVisible,
  runtimeSeed,
  toggleMulti,
  validateAnswers,
} from "../src/features/questionnaire";

const definition = runtimeSeed;

function question(id: string) {
  const found = definition.questions.find((item) => item.id === id);
  if (!found) throw new Error(id);
  return found;
}

describe("confirmed questionnaire rules", () => {
  it("requires a business existing URL only for redesign or improvement", () => {
    const redesign = {
      service: "business",
      b_name: "Acme",
      b_description: "Studio",
      b_audience: ["b2c"],
      b_project: "redesign",
      b_languages: ["en"],
      b_content_help: "no",
      contact_name: "Ada",
      contact_email: "ada@example.com",
    };
    expect(questionIsVisible(definition, redesign, "b_existing_url")).toBe(true);
    expect(questionIsVisible(definition, redesign, "b_existing_social")).toBe(false);
    expect(validateAnswers(definition, redesign).some((error) => error.id === "b_existing_url")).toBe(
      true,
    );

    const fresh = { ...redesign, b_project: "new" };
    expect(questionIsVisible(definition, fresh, "b_existing_url")).toBe(false);
    expect(questionIsVisible(definition, fresh, "b_existing_social")).toBe(true);
  });

  it("keeps the e-commerce current URL optional", () => {
    const answers = {
      service: "ecommerce",
      e_name: "Shop",
      e_sell: "Coffee",
      e_project: "migrate",
      contact_name: "Ada",
      contact_email: "ada@example.com",
    };
    expect(questionIsVisible(definition, answers, "e_existing_url")).toBe(true);
    expect(questionIsVisible(definition, answers, "e_current_platform")).toBe(true);
    expect(validateAnswers(definition, answers)).toEqual([]);
  });

  it("shows country pricing and duties only for the confirmed country combinations", () => {
    const base = { service: "ecommerce" };
    expect(questionIsVisible(definition, { ...base, e_countries: ["ksa"] }, "e_country_pricing")).toBe(
      false,
    );
    expect(questionIsVisible(definition, { ...base, e_countries: ["uae"] }, "e_duties")).toBe(false);
    expect(
      questionIsVisible(definition, { ...base, e_countries: ["uae", "ksa"] }, "e_country_pricing"),
    ).toBe(true);
    expect(questionIsVisible(definition, { ...base, e_countries: ["gcc"] }, "e_duties")).toBe(true);
    expect(questionIsVisible(definition, { ...base, e_countries: ["other"] }, "e_duties")).toBe(true);
    expect(
      questionIsVisible(definition, { ...base, e_countries: ["worldwide"] }, "e_priority"),
    ).toBe(true);
    expect(questionIsVisible(definition, { ...base, e_countries: ["unsure"] }, "e_priority")).toBe(
      false,
    );
  });

  it("keeps wholesale questions on the business step for B2B only", () => {
    const b2b = { service: "ecommerce", e_customers: "b2b" };
    expect(question("e_wholesale_registration").stepId).toBe("e_business::ecommerce");
    expect(question("e_wholesale_prices").stepId).toBe("e_business::ecommerce");
    expect(question("e_customers").stepId).toBe("e_business::ecommerce");
    expect(questionIsVisible(definition, b2b, "e_wholesale_prices")).toBe(true);
    expect(questionIsVisible(definition, { service: "ecommerce", e_customers: "b2c" }, "e_wholesale_registration")).toBe(
      false,
    );
  });

  it("lets business audience combine Other / Not sure and limits visual style to two", () => {
    const audience = question("b_audience");
    expect(audience.exclusive).toBeUndefined();
    expect(toggleMulti(audience, ["b2c"], "other_unsure")).toEqual(["b2c", "other_unsure"]);

    const style = question("b_style");
    const one = toggleMulti(style, [], "minimal");
    const two = toggleMulti(style, one, "functional");
    expect(toggleMulti(style, two, "bold")).toEqual(two);
    expect(toggleMulti(style, two, "unsure")).toEqual(["unsure"]);
    expect(question("e_style").type).toBe("single_choice");
    expect(question("b_style").help).toEqual({
      en: "Choose up to 2 options.",
      ar: "اختر خيارين كحد أقصى.",
    });
  });

  it("uses the approved wording", () => {
    expect(question("e_sell").label.ar).toBe("ما الذي تبيعه؟");
    expect(question("b_existing_social").label.en).toContain("if available");
    expect(question("b_style").options?.find((option) => option.value === "minimal")?.label.ar).toBe(
      "مينيمال / عصري",
    );
    expect(question("e_style").options?.find((option) => option.value === "functional")?.label.ar).toBe(
      "بسيط / عملي",
    );
  });

  it("drops hidden answers, including forged descendants", () => {
    const raw = {
      service: "ecommerce",
      e_variations: "no",
      e_variation_types: ["other"],
      e_variation_types_other: "engraving",
      e_name: "Shop",
    };
    const saved = applicableAnswers(definition, raw);
    expect(saved.e_variation_types).toBeUndefined();
    expect(saved.e_variation_types_other).toBeUndefined();
    expect(saved.e_name).toBe("Shop");
  });

  it("shows the timeline notice only for a normal option", () => {
    const features = question("b_features");
    expect(noticeVisible(features, { b_features: ["booking"] })).toBe(true);
    expect(noticeVisible(features, { b_features: ["unsure"] })).toBe(false);
    expect(noticeVisible(features, { b_features: [] })).toBe(false);
    expect(question("e_systems").notice?.text.en).toContain("timeline and cost");
  });
});
