import { renderBrandedEmail } from "./layout.ts";

export type RecoveryEmail = {
  subject: string;
  html: string;
};

const copy = {
  en: {
    subject: "Reset your Effective password",
    preheader: "Choose a new password for your Effective staff account.",
    heading: "Reset your password",
    body: "A password reset was requested for your Effective staff account. Use the button below to choose a new password.",
    action: "Choose a new password",
    footnote: "This link expires in 30 minutes. If you did not request a password reset, you can safely ignore this email.",
    signoff: "The Effective team",
  },
  ar: {
    subject: "إعادة تعيين كلمة مرور إفكتيف",
    preheader: "اختر كلمة مرور جديدة لحسابك في إفكتيف.",
    heading: "إعادة تعيين كلمة المرور",
    body: "طُلبت إعادة تعيين كلمة المرور لحسابك في إفكتيف. استخدم الزر أدناه لاختيار كلمة مرور جديدة.",
    action: "اختيار كلمة مرور جديدة",
    footnote: "ينتهي هذا الرابط خلال 30 دقيقة. إذا لم تطلب إعادة تعيين كلمة المرور، يمكنك تجاهل هذه الرسالة.",
    signoff: "فريق إفكتيف",
  },
} as const;

export function renderRecoveryEmail(input: { locale: "en" | "ar"; url: string }): RecoveryEmail {
  const locale = input.locale === "ar" ? "ar" : "en";
  const text = copy[locale];
  return {
    subject: text.subject,
    html: renderBrandedEmail({
      locale,
      subject: text.subject,
      preheader: text.preheader,
      heading: text.heading,
      paragraphs: [text.body],
      action: {
        label: text.action,
        url: input.url,
      },
      footnote: text.footnote,
      signoff: text.signoff,
    }),
  };
}
