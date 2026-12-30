import { describe, expect, it } from "vitest";
import { canonicalAnswers } from "../src/features/questionnaire/canonical";
import {
  composeE164Phone,
  COUNTRIES,
  COUNTRY_BY_CODE,
  DEFAULT_PHONE_COUNTRY_CODE,
  filterCountries,
  isValidCountryCode,
  parseE164Phone,
} from "../src/features/questionnaire/countries";
import { formatAnswer } from "../src/features/questionnaire/format";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import type { Definition, Question } from "../src/features/questionnaire/types";
import { validateQuestionnaireV2 } from "../src/features/questionnaire/v2";
import { validateAnswers } from "../src/features/questionnaire/validate";
import { boundedPreviewAnswers } from "../src/server/pdf/preview-input";

const countryQuestion: Question = {
  id: "target_countries",
  stepId: "s1",
  type: "country_multi",
  required: true,
  visibleWhen: { op: "always" },
  label: { en: "Target countries", ar: "الدول المستهدفة" },
};

const optionalCountryQuestion: Question = {
  ...countryQuestion,
  id: "optional_countries",
  required: false,
};

const phoneQuestion: Question = {
  id: "contact_phone",
  stepId: "s1",
  type: "phone",
  required: false,
  visibleWhen: { op: "always" },
  label: { en: "Phone", ar: "الهاتف" },
};

const testDef: Definition = {
  id: "country-phone-test",
  steps: [{ id: "s1", title: { en: "Step 1", ar: "الخطوة 1" }, flow: "first" }],
  questions: [countryQuestion, optionalCountryQuestion, phoneQuestion],
};

describe("countries dataset and helpers", () => {
  it("contains unique uppercase ISO codes, valid dial codes, EN/AR names, and AE default", () => {
    const codes = new Set<string>();
    for (const item of COUNTRIES) {
      expect(item.code).toMatch(/^[A-Z]{2}$/);
      expect(codes.has(item.code)).toBe(false);
      codes.add(item.code);
      expect(item.dialCode).toMatch(/^\+[1-9]\d{0,3}$/);
      expect(item.name.en.trim().length).toBeGreaterThan(0);
      expect(item.name.ar.trim().length).toBeGreaterThan(0);
    }
    expect(DEFAULT_PHONE_COUNTRY_CODE).toBe("AE");
    expect(COUNTRY_BY_CODE.get("AE")?.dialCode).toBe("+971");
  });

  it("filters by EN name, AR name, ISO code, and dial code", () => {
    expect(filterCountries("emirates").some((c) => c.code === "AE")).toBe(true);
    expect(filterCountries("الإمارات").some((c) => c.code === "AE")).toBe(true);
    expect(filterCountries("sa").some((c) => c.code === "SA")).toBe(true);
    expect(filterCountries("+971").some((c) => c.code === "AE")).toBe(true);
    expect(filterCountries("971").some((c) => c.code === "AE")).toBe(true);
    expect(filterCountries("zzzznotacountry")).toEqual([]);
  });

  it("validates ISO codes case-insensitively", () => {
    expect(isValidCountryCode("AE")).toBe(true);
    expect(isValidCountryCode("ae")).toBe(true);
    expect(isValidCountryCode("XX")).toBe(false);
    expect(isValidCountryCode("")).toBe(false);
  });

  it("parses E.164 phone numbers with longest prefix and AE fallback", () => {
    expect(parseE164Phone("")).toEqual({
      country: COUNTRY_BY_CODE.get("AE"),
      national: "",
    });
    expect(parseE164Phone("+971501234567")).toEqual({
      country: COUNTRY_BY_CODE.get("AE"),
      national: "501234567",
    });
    expect(parseE164Phone("+12425551234")).toEqual({
      country: COUNTRY_BY_CODE.get("BS"),
      national: "5551234",
    });
    expect(parseE164Phone("+12025551234")).toEqual({
      country: COUNTRY_BY_CODE.get("US"),
      national: "2025551234",
    });
  });

  it("composes E.164 phone numbers and keeps empty national input empty", () => {
    expect(composeE164Phone("+971", "")).toBe("");
    expect(composeE164Phone("+971", "   ")).toBe("");
    expect(composeE164Phone("+971", "050 123-4567")).toBe("+971501234567");
    expect(composeE164Phone("+966", "(055) 111 2222")).toBe("+966551112222");
  });
});

describe("country_multi and phone questionnaire integration", () => {
  it("validates country_multi required and valid ISO codes", () => {
    expect(validateAnswers(testDef, {})).toEqual([{ id: "target_countries", code: "required" }]);
    expect(validateAnswers(testDef, { target_countries: [] })).toEqual([
      { id: "target_countries", code: "required" },
    ]);
    expect(validateAnswers(testDef, { target_countries: ["AE", "ZZ"] })).toEqual([
      { id: "target_countries", code: "choice" },
    ]);
    expect(validateAnswers(testDef, { target_countries: ["AE", "SA"] })).toEqual([]);
  });

  it("canonicalizes and formats country_multi and phone answers", () => {
    const canonical = canonicalAnswers(testDef, {
      target_countries: ["sa", "AE", "ae"],
      contact_phone: "+971 50-123 4567",
    });
    expect(canonical.target_countries).toEqual(["AE", "SA"]);
    expect(canonical.contact_phone).toBe("+971501234567");

    expect(formatAnswer(countryQuestion, ["AE", "SA"], "en", "Not answered")).toBe(
      "United Arab Emirates, Saudi Arabia",
    );
    expect(formatAnswer(countryQuestion, ["AE", "SA"], "ar", "لم تتم الإجابة")).toBe(
      "الإمارات العربية المتحدة, المملكة العربية السعودية",
    );
  });

  it("validates PDF preview answers for country_multi", () => {
    expect(boundedPreviewAnswers(testDef, { target_countries: ["AE", "EG"] })).toEqual({
      target_countries: ["AE", "EG"],
    });
    expect(boundedPreviewAnswers(testDef, { target_countries: ["INVALID"] })).toBeNull();
  });

  it("validates v2 definitions and conditions referencing country_multi", () => {
    const base = structuredClone(questionnaireSeed);
    const contactStep = base.sharedLayout.terminal.find((s) => s.stepId === "contact")!;
    base.questions.push({
      id: "q_target_countries",
      type: "country_multi",
      required: false,
      label: { en: "Target countries", ar: "الدول المستهدفة" },
    });
    base.questions.push({
      id: "q_uae_note",
      type: "short_text",
      required: false,
      label: { en: "UAE note", ar: "ملاحظة الإمارات" },
    });
    contactStep.questions.push(
      { questionId: "q_target_countries", visibleWhen: { op: "always" } },
      {
        questionId: "q_uae_note",
        visibleWhen: { op: "has", field: "q_target_countries", value: "AE" },
      },
    );
    expect(validateQuestionnaireV2(base)).toEqual([]);

    const badOp = structuredClone(base);
    badOp.sharedLayout.terminal
      .find((s) => s.stepId === "contact")!
      .questions.find((q) => q.questionId === "q_uae_note")!.visibleWhen = {
      op: "eq",
      field: "q_target_countries",
      value: "AE",
    };
    expect(validateQuestionnaireV2(badOp).length).toBeGreaterThan(0);

    const badCode = structuredClone(base);
    badCode.sharedLayout.terminal
      .find((s) => s.stepId === "contact")!
      .questions.find((q) => q.questionId === "q_uae_note")!.visibleWhen = {
      op: "any",
      field: "q_target_countries",
      values: ["AE", "XX"],
    };
    expect(validateQuestionnaireV2(badCode).length).toBeGreaterThan(0);
  });
});
