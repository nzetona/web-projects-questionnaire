import { publicBaseUrl } from "../config/public-url.ts";
import { renderBrandedEmail } from "./layout.ts";

export type BriefEmail = {
  subject: string;
  html: string;
  filename: string;
};

const receiptCopy = {
  en: {
    subject: (reference: string) => `We received your project brief (${reference})`,
    preheader: "Thank you for submitting your project brief. A PDF copy of your answers is attached.",
    heading: "Your project brief has been received",
    greeting: (clientName?: string) => (clientName ? `Hello ${clientName},` : "Hello,"),
    introWithService: (serviceName: string) =>
      `Thank you for sharing your ${serviceName} brief with Effective. Our team will review your answers and get in touch about the next steps.`,
    introGeneric:
      "Thank you for sharing your project brief with Effective. Our team will review your answers and get in touch about the next steps.",
    calloutLabel: "Brief reference",
    footnote:
      "A PDF copy of your submitted answers is attached to this email. Reply to this message if you would like to add or update anything.",
    signoff: "The Effective team",
  },
  ar: {
    subject: (reference: string) => `استلمنا ملخص مشروعك (${reference})`,
    preheader: "شكرًا لإرسال ملخص مشروعك. نسخة PDF من إجاباتك مرفقة مع هذه الرسالة.",
    heading: "تم استلام ملخص مشروعك",
    greeting: (clientName?: string) => (clientName ? `مرحبًا ${clientName}،` : "مرحبًا،"),
    introWithService: (serviceName: string) =>
      `شكرًا لمشاركتك ملخص ${serviceName} مع إفكتيف. سيراجع فريقنا إجاباتك ويتواصل معك بخصوص الخطوات القادمة.`,
    introGeneric:
      "شكرًا لمشاركتك ملخص مشروعك مع إفكتيف. سيراجع فريقنا إجاباتك ويتواصل معك بخصوص الخطوات القادمة.",
    calloutLabel: "مرجع الملخص",
    footnote:
      "نسخة PDF من إجاباتك مرفقة مع هذه الرسالة. يمكنك الرد على هذه الرسالة إذا رغبت في إضافة أو تعديل أي تفاصيل.",
    signoff: "فريق إفكتيف",
  },
} as const;

export function renderBriefReceiptEmail(input: {
  locale: "en" | "ar";
  reference: string;
  clientName?: string;
  serviceName?: string;
}): BriefEmail {
  const locale = input.locale === "ar" ? "ar" : "en";
  const text = receiptCopy[locale];
  const clientName = input.clientName?.trim() || undefined;
  const serviceName = input.serviceName?.trim() || undefined;
  const subject = text.subject(input.reference);

  return {
    subject,
    filename: `questionnaire-${input.reference}.pdf`,
    html: renderBrandedEmail({
      locale,
      subject,
      preheader: text.preheader,
      heading: text.heading,
      paragraphs: [
        text.greeting(clientName),
        serviceName ? text.introWithService(serviceName) : text.introGeneric,
      ],
      callout: {
        label: text.calloutLabel,
        value: input.reference,
      },
      footnote: text.footnote,
      signoff: text.signoff,
    }),
  };
}

export function renderBriefNotificationEmail(input: {
  reference: string;
  submissionId: string;
  locale: "en" | "ar";
  clientName?: string;
  contactEmail?: string;
  projectName?: string;
  serviceName?: string;
}): BriefEmail {
  const projectName = input.projectName?.trim() || "";
  const clientName = input.clientName?.trim() || "";
  const contactEmail = input.contactEmail?.trim() || "";
  const serviceName = input.serviceName?.trim() || "";
  const languageLabel = input.locale === "ar" ? "Arabic" : "English";

  const subject = projectName
    ? `New project brief: ${projectName} (${input.reference})`
    : `New project brief received (${input.reference})`;

  const details: { label: string; value: string }[] = [
    { label: "Reference", value: input.reference },
  ];
  if (clientName) details.push({ label: "Client", value: clientName });
  if (contactEmail) details.push({ label: "Email", value: contactEmail });
  if (projectName) details.push({ label: "Project", value: projectName });
  if (serviceName) details.push({ label: "Service", value: serviceName });
  details.push({ label: "Language", value: languageLabel });

  return {
    subject,
    filename: `questionnaire-${input.reference}.pdf`,
    html: renderBrandedEmail({
      locale: "en",
      subject,
      preheader: "A new questionnaire submission has been saved in the staff dashboard.",
      heading: "New project brief received",
      paragraphs: [
        "A new questionnaire submission has been saved in the staff dashboard. A PDF copy of the client's answers is attached.",
      ],
      details,
      action: {
        label: "Open in staff portal",
        url: `${publicBaseUrl()}/staff/projects/${encodeURIComponent(input.submissionId)}`,
      },
      signoff: "Effective Questionnaire Portal",
    }),
  };
}
