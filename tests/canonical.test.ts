import { describe, expect, it } from "vitest";
import { canonicalAnswers } from "../src/features/questionnaire/canonical";
import { questionnaireSeed } from "../src/features/questionnaire/seed";
import { validateAnswers } from "../src/features/questionnaire/validate";

const business = {
  service: "business",
  b_name: "Acme",
  b_description: "Studio",
  b_audience: ["b2c"],
  b_project: "new",
  b_languages: ["en"],
  b_content_help: "no",
  contact_name: "Ada",
  contact_email: "Ada@Example.com",
  b_existing_url: "https://hidden.example",
};

describe("canonical submission answers", () => {
  it("drops hidden answers and normalizes stored values", () => {
    expect(validateAnswers(questionnaireSeed, business)).toEqual([]);
    const answers = canonicalAnswers(questionnaireSeed, business);
    expect(answers.b_existing_url).toBeUndefined();
    expect(answers.contact_email).toBe("ada@example.com");
    expect(answers.b_audience).toEqual(["b2c"]);
  });
});
