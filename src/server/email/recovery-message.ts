export type RecoveryEmail = {
  subject: string;
  html: string;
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
    subject: "Reset your Effective password",
    body: "A password reset was requested for this staff account. The link expires in 30 minutes.",
    action: "Choose a new password",
  },
  ar: {
    subject: "إعادة تعيين كلمة مرور إفكتيف",
    body: "طُلبت إعادة تعيين كلمة المرور لهذا الحساب. ينتهي الرابط خلال 30 دقيقة.",
    action: "اختيار كلمة مرور جديدة",
  },
} as const;

export function renderRecoveryEmail(input: { locale: "en" | "ar"; url: string }): RecoveryEmail {
  const text = copy[input.locale];
  const direction = input.locale === "ar" ? "rtl" : "ltr";
  const url = escapeHtml(input.url);
  return {
    subject: text.subject,
    html: `<!doctype html>
<html lang="${input.locale}" dir="${direction}">
  <body>
    <p>${escapeHtml(text.body)}</p>
    <p><a href="${url}">${escapeHtml(text.action)}</a></p>
  </body>
</html>`,
  };
}
