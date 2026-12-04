import type { ProposalDocument } from "../../features/proposals/document.ts";
import { renderBrandedEmail } from "./layout.ts";

export type ProposalEmail = {
  subject: string;
  html: string;
  filename: string;
};

const copy = {
  en: {
    subject: (clientName: string) => `Proposal for ${clientName}`,
    preheader: "Your Effective proposal is attached.",
    heading: "Your proposal is ready",
    greeting: (clientName: string) => `Hello ${clientName},`,
    intro: "The proposal for your project is attached as a PDF. Review it, then reply to this email if anything needs to change.",
    referenceLabel: "Reference",
    attachment: "The PDF is attached to this email.",
    signoff: "The Effective team",
  },
  ar: {
    subject: (clientName: string) => `عرض السعر لـ ${clientName}`,
    preheader: "عرض السعر من إفكتيف مرفق.",
    heading: "عرض السعر جاهز",
    greeting: (clientName: string) => `مرحبًا ${clientName}،`,
    intro: "عرض السعر لمشروعك مرفق كملف PDF. راجعه، ثم أعد الرد على هذه الرسالة إذا احتجت إلى أي تعديل.",
    referenceLabel: "المرجع",
    attachment: "ملف PDF مرفق مع هذه الرسالة.",
    signoff: "فريق إفكتيف",
  },
} as const;

export function renderProposalEmail(document: Pick<ProposalDocument, "locale" | "clientName" | "reference">): ProposalEmail {
  const locale = document.locale === "ar" ? "ar" : "en";
  const text = copy[locale];
  const subject = text.subject(document.clientName);

  return {
    subject,
    filename: `proposal-${document.reference}.pdf`,
    html: renderBrandedEmail({
      locale,
      subject,
      preheader: text.preheader,
      heading: text.heading,
      paragraphs: [text.greeting(document.clientName), text.intro],
      callout: {
        label: text.referenceLabel,
        value: document.reference,
      },
      footnote: text.attachment,
      signoff: text.signoff,
    }),
  };
}
