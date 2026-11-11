function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const copy = {
  invitation: {
    en: {
      subject: "Set up your Effective account",
      body: "An administrator invited you to the Effective questionnaire. This link expires in 48 hours.",
      action: "Choose a password",
    },
    ar: {
      subject: "إعداد حسابك في إفكتيف",
      body: "دعاك أحد المسؤولين إلى استبيان إفكتيف. ينتهي هذا الرابط خلال 48 ساعة.",
      action: "اختيار كلمة المرور",
    },
  },
  email_change: {
    en: {
      subject: "Confirm your new Effective email",
      body: "Confirm this address before it replaces the current sign-in email. This link expires in 48 hours.",
      action: "Confirm email",
    },
    ar: {
      subject: "تأكيد بريد إفكتيف الجديد",
      body: "أكد هذا العنوان قبل أن يحل محل بريد تسجيل الدخول الحالي. ينتهي الرابط خلال 48 ساعة.",
      action: "تأكيد البريد",
    },
  },
  email_notice: {
    en: {
      subject: "Your Effective sign-in email is changing",
      body: "An administrator started a change to the sign-in email for this account. The current address stays active until the new address is confirmed.",
      action: "",
    },
    ar: {
      subject: "بريد تسجيل الدخول في إفكتيف قيد التغيير",
      body: "بدأ أحد المسؤولين تغيير بريد تسجيل الدخول لهذا الحساب. يبقى العنوان الحالي فعالاً حتى يتم تأكيد العنوان الجديد.",
      action: "",
    },
  },
} as const;

export function renderAccountEmail(input: {
  kind: "invitation" | "email_change" | "email_notice";
  locale: "en" | "ar";
  url?: string;
}) {
  const text = copy[input.kind][input.locale];
  const direction = input.locale === "ar" ? "rtl" : "ltr";
  const link = input.url ? `<p><a href="${escapeHtml(input.url)}">${escapeHtml(text.action)}</a></p>` : "";
  return {
    subject: text.subject,
    html: `<!doctype html>
<html lang="${input.locale}" dir="${direction}">
  <body>
    <p>${escapeHtml(text.body)}</p>
    ${link}
  </body>
</html>`,
  };
}
