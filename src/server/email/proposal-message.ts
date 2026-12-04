import { publicBaseUrl } from "../config/public-url.ts";
import type { ProposalDocument } from "../../features/proposals/document.ts";

export type ProposalEmail = {
  subject: string;
  html: string;
  filename: string;
};

const SITE = "https://effective.ae/";
const CONTACT = "https://effective.ae/contact/";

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
    preheader: "Your Effective proposal is attached.",
    kicker: "Branding & digital agency",
    heading: "Your proposal is ready",
    greeting: (clientName: string) => `Hello ${clientName},`,
    intro: "The proposal for your project is attached as a PDF. Review it, then reply to this email if anything needs to change.",
    referenceLabel: "Reference",
    attachment: "The PDF is attached to this email.",
    signoff: "The Effective team",
    slogan: "Crafting successful brand stories",
    contact: "Contact Effective",
  },
  ar: {
    subject: (clientName: string) => `عرض السعر لـ ${clientName}`,
    preheader: "عرض السعر من إفكتيف مرفق.",
    kicker: "وكالة هوية وتجارب رقمية",
    heading: "عرض السعر جاهز",
    greeting: (clientName: string) => `مرحبًا ${clientName}،`,
    intro: "عرض السعر لمشروعك مرفق كملف PDF. راجعه، ثم أعد الرد على هذه الرسالة إذا احتجت إلى أي تعديل.",
    referenceLabel: "المرجع",
    attachment: "ملف PDF مرفق مع هذه الرسالة.",
    signoff: "فريق إفكتيف",
    slogan: "نصنع قصص علامات ناجحة",
    contact: "تواصل مع إفكتيف",
  },
} as const;

export function renderProposalEmail(document: Pick<ProposalDocument, "locale" | "clientName" | "reference">): ProposalEmail {
  const locale = document.locale === "ar" ? "ar" : "en";
  const text = copy[locale];
  const direction = locale === "ar" ? "rtl" : "ltr";
  const align = locale === "ar" ? "right" : "left";
  const font =
    locale === "ar"
      ? "'Noto Sans Arabic', Tahoma, Arial, sans-serif"
      : "Montserrat, 'Segoe UI', Helvetica, Arial, sans-serif";
  const reference = escapeHtml(document.reference);
  const logo = `${publicBaseUrl()}/brand/effective-logo-light.png`;
  const year = new Date().getFullYear();
  const subject = text.subject(document.clientName);

  return {
    subject,
    filename: `proposal-${document.reference}.pdf`,
    html: `<!doctype html>
<html lang="${locale}" dir="${direction}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f7f7f5;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(text.preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f7f7f5" style="background:#f7f7f5;margin:0;padding:0;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;">
            <tr>
              <td bgcolor="#111111" align="${align}" style="background:#111111;padding:28px 32px;text-align:${align};">
                <img src="${escapeHtml(logo)}" width="168" alt="Effective" style="display:block;width:168px;max-width:100%;height:auto;border:0;">
              </td>
            </tr>
            <tr>
              <td align="${align}" style="padding:32px;font-family:${font};color:#181818;text-align:${align};">
                <p style="margin:0 0 8px;font-size:12px;line-height:1.4;letter-spacing:0.08em;text-transform:uppercase;color:#595959;">${escapeHtml(text.kicker)}</p>
                <h1 style="margin:0 0 20px;font-size:28px;line-height:1.3;font-weight:600;color:#111111;">${escapeHtml(text.heading)}</h1>
                <p style="margin:0 0 12px;font-size:16px;line-height:1.6;">${escapeHtml(text.greeting(document.clientName))}</p>
                <p style="margin:0 0 24px;font-size:16px;line-height:1.6;">${escapeHtml(text.intro)}</p>
                <table role="presentation" align="${align}" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
                  <tr>
                    <td bgcolor="#f7f7f5" style="background:#f7f7f5;border-radius:8px;padding:12px 16px;font-family:${font};">
                      <div style="font-size:12px;line-height:1.4;color:#595959;">${escapeHtml(text.referenceLabel)}</div>
                      <div style="margin-top:4px;font-size:16px;line-height:1.4;font-weight:600;color:#111111;">${reference}</div>
                    </td>
                  </tr>
                </table>
                <p style="margin:0 0 24px;font-size:14px;line-height:1.6;color:#595959;">${escapeHtml(text.attachment)}</p>
                <p style="margin:0;font-size:16px;line-height:1.6;color:#111111;">${escapeHtml(text.signoff)}</p>
              </td>
            </tr>
            <tr>
              <td bgcolor="#111111" align="${align}" style="background:#111111;padding:24px 32px;font-family:${font};font-size:12px;line-height:1.6;color:#c6c6c6;text-align:${align};">
                <p style="margin:0 0 8px;color:#ffffff;">Effective · ${year}</p>
                <p style="margin:0 0 8px;letter-spacing:0.04em;text-transform:uppercase;">${escapeHtml(text.slogan)}</p>
                <p style="margin:0;">
                  <a href="${SITE}" style="color:#ffffff;text-decoration:underline;">effective.ae</a>
                  <span aria-hidden="true"> · </span>
                  <a href="${CONTACT}" style="color:#ffffff;text-decoration:underline;">${escapeHtml(text.contact)}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`,
  };
}
