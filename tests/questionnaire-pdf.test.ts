import { describe, expect, it } from "vitest";
import { questionnaireSeed } from "../src/features/questionnaire";
import { buildQuestionnaireDocument } from "../src/server/pdf/document";
import { renderQuestionnaireHtml } from "../src/server/pdf/template";

const fonts = { sans: "data:font/woff;base64,AA==", arabic: "data:font/woff;base64,BB==" };

describe("questionnaire PDF document", () => {
  it("keeps applicable answers in order and drops the other flow", () => {
    const document = buildQuestionnaireDocument(
      questionnaireSeed,
      {
        service: "business",
        b_name: "Acme",
        b_description: "A <script>alert(1)</script> studio",
        e_name: "Hidden shop",
        b_references: ["https://example.com", "", "https://arabic.example/موقع"],
      },
      "en",
    );

    expect(document.rows.some((row) => row.value.includes("Hidden shop"))).toBe(false);
    expect(document.rows[0]?.label).toBe("What service do you need?");
    const links = document.rows.find((row) => row.label.startsWith("Are there any websites"));
    expect(links?.value).toBe(
      "1. https://example.com\n2. Not answered\n3. https://arabic.example/موقع",
    );
    const description = document.rows.find((row) => row.value.includes("<script>"));
    expect(description).toBeTruthy();

    const html = renderQuestionnaireHtml(document, fonts);
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("https://arabic.example/موقع");
    expect(html).not.toContain("href=");
  });

  it("renders Arabic direction, the unanswered marker, and a long answer", () => {
    const longAnswer = `تفصيل ${"طويل ".repeat(400)} mixed 123 info@example.com`;
    const document = buildQuestionnaireDocument(
      questionnaireSeed,
      {
        service: "ecommerce",
        e_sell: longAnswer,
        e_features: ["reviews"],
      },
      "ar",
    );

    expect(document.direction).toBe("rtl");
    const sell = document.rows.find((row) => row.label === "ما الذي تبيعه؟");
    expect(sell?.value).toBe(longAnswer);
    const name = document.rows.find((row) => row.label === "ما اسم نشاطك التجاري أو علامتك التجارية؟");
    expect(name?.value).toBe("لم تتم الإجابة");
    const features = document.rows.find((row) => row.notice);
    expect(features?.notice).toContain("مدة تنفيذ المشروع");

    const html = renderQuestionnaireHtml(document, fonts);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("Noto Naskh Arabic");
    expect(html).toContain(longAnswer.slice(0, 20));
    expect(html).toContain("break-inside: avoid");
  });

  it("hides the timeline notice when only Not sure is selected", () => {
    const document = buildQuestionnaireDocument(
      questionnaireSeed,
      { service: "business", b_features: ["unsure"] },
      "en",
    );
    const features = document.rows.find((row) => row.label.startsWith("Does your website require"));
    expect(features?.notice).toBeNull();
  });
});
