import { describe, expect, it } from "vitest";
import { buildProposalDocument } from "../src/features/proposals/document";
import { renderProposalHtml } from "../src/server/pdf/proposal-template";
import { buildQuestionnaireDocument } from "../src/server/pdf/document";
import { renderQuestionnaireHtml } from "../src/server/pdf/template";
import { questionnaireSeed } from "../src/features/questionnaire";

const fonts = { sans: "data:font/woff;base64,AA==", arabic: "data:font/woff;base64,BB==" };

describe("client proposal", () => {
  it("prices deliverables due to Effective and leaves out hours, rates, and notes", () => {
    const source = {
      locale: "en" as const,
      clientName: "Acme",
      reference: "MHYUL4KUNY5M867Z",
      lines: [
        {
          description: "Design <b>",
          pricingMethod: "hourly" as const,
          hours: "2.25",
          hourlyRate: "64.00",
          amount: "144.00",
          billingFrequency: "once" as const,
          billingParty: "effective" as const,
          showOnProposal: true,
          internalNotes: "Call the client tomorrow.",
          questionId: "b_name",
          origin: "manual" as const,
          catalogItemId: null,
          catalogRevision: null,
          ruleIds: [],
          sources: [],
        },
        {
          description: "Hosting",
          pricingMethod: "fixed" as const,
          hours: null,
          hourlyRate: null,
          amount: "50.00",
          billingFrequency: "yearly" as const,
          billingParty: "provider" as const,
          showOnProposal: true,
          internalNotes: null,
          questionId: null,
          origin: "manual" as const,
          catalogItemId: null,
          catalogRevision: null,
          ruleIds: [],
          sources: [],
        },
        {
          description: "Secret retainer",
          pricingMethod: "fixed" as const,
          hours: null,
          hourlyRate: null,
          amount: "777.77",
          billingFrequency: "monthly" as const,
          billingParty: "effective" as const,
          showOnProposal: false,
          internalNotes: "do-not-print",
          questionId: null,
          origin: "manual" as const,
          catalogItemId: null,
          catalogRevision: null,
          ruleIds: [],
          sources: [],
        },
      ],
    };
    const document = buildProposalDocument(source);
    const encoded = JSON.stringify(document);

    expect(document.deliverables).toEqual([
      {
        description: "Design <b>",
        price: "144.00",
        frequency: "once",
        frequencyLabel: "One-time",
        party: "effective",
        partyLabel: "Payable to Effective",
      },
    ]);
    expect(document.providerCharges).toEqual([
      {
        description: "Hosting",
        price: "50.00",
        frequency: "yearly",
        frequencyLabel: "Yearly",
        party: "provider",
        partyLabel: "Payable directly to provider",
      },
    ]);
    expect(document.totals).toEqual([
      { cadence: "once", cadenceLabel: "One-time", party: "effective", partyLabel: "Payable to Effective", currency: "AED", amount: "144.00" },
      { cadence: "monthly", cadenceLabel: "Monthly", party: "effective", partyLabel: "Payable to Effective", currency: "AED", amount: "0.00" },
      { cadence: "yearly", cadenceLabel: "Yearly", party: "effective", partyLabel: "Payable to Effective", currency: "AED", amount: "0.00" },
      { cadence: "once", cadenceLabel: "One-time", party: "provider", partyLabel: "Payable directly to provider", currency: "AED", amount: "0.00" },
      { cadence: "monthly", cadenceLabel: "Monthly", party: "provider", partyLabel: "Payable directly to provider", currency: "AED", amount: "0.00" },
      { cadence: "yearly", cadenceLabel: "Yearly", party: "provider", partyLabel: "Payable directly to provider", currency: "AED", amount: "50.00" },
    ]);
    expect(document.scope).toBe("Design <b>");
    expect(encoded).not.toContain("Call the client tomorrow");
    expect(encoded).not.toContain("2.25");
    expect(encoded).not.toContain("64.00");
    expect(encoded).not.toContain("b_name");
    expect(encoded).not.toContain("777.77");
    expect(encoded).not.toContain("do-not-print");
    expect(encoded).not.toContain("Secret retainer");
    expect("hours" in document).toBe(false);
    expect("notes" in document).toBe(false);

    const html = renderProposalHtml(document, fonts);
    expect(html).toContain('data-document="proposal"');
    expect(html).toContain("Acme");
    expect(html).toContain("Design &lt;b&gt;");
    expect(html).toContain('data-frequency="once"');
    expect(html).toContain('data-party="effective"');
    expect(html).toContain('data-frequency="yearly"');
    expect(html).toContain('data-party="provider"');
    expect(html).toContain('data-total-frequency="once"');
    expect(html).toContain('data-total-frequency="monthly"');
    expect(html).toContain('data-total-frequency="yearly"');
    expect(html).toContain("One-time · AED 144.00");
    expect(html).toContain("Yearly · AED 50.00");
    expect(html).toContain("Hosting");
    expect(html).toContain("Payable to Effective");
    expect(html).toContain("Payable directly to provider");
    expect(html).not.toContain("Call the client tomorrow");
    expect(html).not.toContain("2.25");
    expect(html).not.toContain("64.00");
    expect(html).not.toContain("777.77");
    expect(html).not.toContain("do-not-print");
    expect(html).not.toContain("<b>");
  });

  it("uses the project language direction and a separate template from the questionnaire", () => {
    const proposal = renderProposalHtml(
      buildProposalDocument({
        locale: "ar",
        clientName: "",
        reference: "مرجع",
        lines: [],
      }),
      fonts,
    );
    const questionnaire = renderQuestionnaireHtml(
      buildQuestionnaireDocument(questionnaireSeed, { service: "business", b_name: "Acme" }, "en"),
      fonts,
    );

    expect(proposal).toContain('dir="rtl"');
    expect(proposal).toContain("بدون اسم");
    expect(proposal).toContain("مرة واحدة · AED 0.00");
    expect(proposal).toContain("لا يوجد.");
    expect(questionnaire).toContain("Project questionnaire");
    expect(questionnaire).not.toContain('data-document="proposal"');
    expect(proposal).not.toContain('class="row"');
  });
});
