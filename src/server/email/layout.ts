import { publicBaseUrl } from "../config/public-url.ts";

const SITE = "https://effective.ae/";
const CONTACT = "https://effective.ae/contact/";

const chromeCopy = {
  en: {
    kicker: "Branding & digital agency",
    slogan: "Crafting successful brand stories",
    contact: "Contact Effective",
    fallbackHint: "If the button does not work, copy and paste this link into your browser:",
  },
  ar: {
    kicker: "وكالة هوية وتجارب رقمية",
    slogan: "نصنع قصص علامات ناجحة",
    contact: "تواصل مع إفكتيف",
    fallbackHint: "إذا لم يعمل الزر، انسخ هذا الرابط والصقه في المتصفح:",
  },
} as const;

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type BrandedEmailInput = {
  locale: "en" | "ar";
  subject: string;
  preheader: string;
  heading: string;
  paragraphs: string[];
  details?: {
    label: string;
    value: string;
  }[];
  callout?: {
    label: string;
    value: string;
  };
  action?: {
    label: string;
    url: string;
  };
  footnote?: string;
  signoff?: string;
};

export function renderBrandedEmail(input: BrandedEmailInput): string {
  const locale = input.locale === "ar" ? "ar" : "en";
  const chrome = chromeCopy[locale];
  const direction = locale === "ar" ? "rtl" : "ltr";
  const align = locale === "ar" ? "right" : "left";
  const font =
    locale === "ar"
      ? "'Noto Sans Arabic', Tahoma, Arial, sans-serif"
      : "Montserrat, 'Segoe UI', Helvetica, Arial, sans-serif";
  const logo = `${publicBaseUrl()}/brand/effective-logo-light.png`;
  const year = new Date().getFullYear();

  const bodyParagraphs = input.paragraphs
    .map(
      (paragraph, index) =>
        `<p style="margin:0 0 ${index === input.paragraphs.length - 1 ? 24 : 12}px;font-size:16px;line-height:1.6;">${escapeHtml(paragraph)}</p>`,
    )
    .join("\n                ");

  const labelPad = locale === "ar" ? "10px 0 10px 12px" : "10px 12px 10px 0";
  const detailsRows = (input.details ?? [])
    .map((item, index) => {
      const divider = index > 0 ? "border-top:1px solid #e7e7e4;" : "";
      return `<tr>
                          <td width="34%" valign="top" align="${align}" style="padding:${labelPad};${divider}font-family:${font};font-size:13px;line-height:1.5;color:#595959;text-align:${align};white-space:nowrap;">${escapeHtml(item.label)}</td>
                          <td valign="top" align="${align}" style="padding:10px 0;${divider}font-family:${font};font-size:14px;line-height:1.5;font-weight:600;color:#111111;text-align:${align};word-break:break-word;">${escapeHtml(item.value)}</td>
                        </tr>`;
    })
    .join("\n                        ");

  const detailsHtml =
    input.details && input.details.length > 0
      ? `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
                  <tr>
                    <td bgcolor="#f7f7f5" style="background:#f7f7f5;border:1px solid #e7e7e4;border-radius:10px;padding:4px 18px;">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                        ${detailsRows}
                      </table>
                    </td>
                  </tr>
                </table>`
      : "";

  const calloutHtml = input.callout
    ? `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
                  <tr>
                    <td bgcolor="#f7f7f5" align="${align}" style="background:#f7f7f5;border-radius:8px;padding:14px 18px;font-family:${font};text-align:${align};">
                      <div style="font-size:12px;line-height:1.4;color:#595959;">${escapeHtml(input.callout.label)}</div>
                      <div style="margin-top:4px;font-size:16px;line-height:1.4;font-weight:600;color:#111111;">${escapeHtml(input.callout.value)}</div>
                    </td>
                  </tr>
                </table>`
    : "";

  const actionHtml = input.action
    ? `
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;">
                  <tr>
                    <td align="${align}" style="text-align:${align};">
                      <table role="presentation" cellpadding="0" cellspacing="0">
                        <tr>
                          <td bgcolor="#111111" style="background:#111111;border-radius:8px;">
                            <a href="${escapeHtml(input.action.url)}" style="display:inline-block;padding:12px 24px;font-family:${font};font-size:15px;font-weight:600;line-height:1.4;color:#ffffff;text-decoration:none;">${escapeHtml(input.action.label)}</a>
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
                  <tr>
                    <td bgcolor="#f7f7f5" align="${align}" style="background:#f7f7f5;border-radius:8px;padding:12px 16px;font-family:${font};font-size:13px;line-height:1.6;color:#595959;text-align:${align};">
                      <div>${escapeHtml(chrome.fallbackHint)}</div>
                      <div style="margin-top:4px;word-break:break-all;">
                        <a href="${escapeHtml(input.action.url)}" style="color:#111111;text-decoration:underline;word-break:break-all;">${escapeHtml(input.action.url)}</a>
                      </div>
                    </td>
                  </tr>
                </table>`
    : "";

  const footnoteHtml = input.footnote
    ? `
                <p style="margin:0 0 ${input.signoff ? 24 : 0}px;font-size:14px;line-height:1.6;color:#595959;">${escapeHtml(input.footnote)}</p>`
    : "";

  const signoffHtml = input.signoff
    ? `
                <p style="margin:0;font-size:16px;line-height:1.6;color:#111111;">${escapeHtml(input.signoff)}</p>`
    : "";

  return `<!doctype html>
<html lang="${locale}" dir="${direction}">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(input.subject)}</title>
  </head>
  <body style="margin:0;padding:0;background:#f7f7f5;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(input.preheader)}</div>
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
                <p style="margin:0 0 8px;font-size:12px;line-height:1.4;letter-spacing:0.08em;text-transform:uppercase;color:#595959;">${escapeHtml(chrome.kicker)}</p>
                <h1 style="margin:0 0 20px;font-size:28px;line-height:1.3;font-weight:600;color:#111111;">${escapeHtml(input.heading)}</h1>
                ${bodyParagraphs}${detailsHtml}${calloutHtml}${actionHtml}${footnoteHtml}${signoffHtml}
              </td>
            </tr>
            <tr>
              <td bgcolor="#111111" align="${align}" style="background:#111111;padding:24px 32px;font-family:${font};font-size:12px;line-height:1.6;color:#c6c6c6;text-align:${align};">
                <p style="margin:0 0 8px;color:#ffffff;">Effective · ${year}</p>
                <p style="margin:0 0 8px;letter-spacing:0.04em;text-transform:uppercase;">${escapeHtml(chrome.slogan)}</p>
                <p style="margin:0;">
                  <a href="${SITE}" style="color:#ffffff;text-decoration:underline;">effective.ae</a>
                  <span aria-hidden="true"> · </span>
                  <a href="${CONTACT}" style="color:#ffffff;text-decoration:underline;">${escapeHtml(chrome.contact)}</a>
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}
