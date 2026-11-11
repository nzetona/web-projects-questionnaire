import type { ProposalDocument } from "../../features/proposals/document.ts";

export type ProposalEmail = {
  subject: string;
  html: string;
  filename: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const copy = {
  en: {
    subject: (clientName: string) => `Proposal for ${clientName}`,
    body: (clientName: string, reference: string) => `The proposal for ${clientName} (${reference}) is attached.`,
  },
  ar: {
    subject: (clientName: string) => `عرض السعر لـ ${clientName}`,
    body: (clientName: string, reference: string) => `عرض السعر لـ ${clientName} (${reference}) مرفق.`,
  },
} as const;

export function renderProposalEmail(document: Pick<ProposalDocument, "locale" | "clientName" | "reference">): ProposalEmail {
  const locale = document.locale === "ar" ? "ar" : "en";
  const text = copy[locale];
  const direction = locale === "ar" ? "rtl" : "ltr";
  const subject = text.subject(document.clientName);
  const body = text.body(document.clientName, document.reference);
  return {
    subject,
    filename: `proposal-${document.reference}.pdf`,
    html: `<!doctype html>
<html lang="${locale}" dir="${direction}">
  <body>
    <p>${escapeHtml(body)}</p>
  </body>
</html>`,
  };
}
