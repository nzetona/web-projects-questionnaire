import { renderBrandedEmail } from "./layout.ts";

const copy = {
  invitation: {
    en: {
      subject: "Set up your Effective account",
      preheader: "You have been invited to the Effective staff portal.",
      heading: "Welcome to Effective",
      body: "An administrator invited you to the Effective questionnaire portal. Choose your password to activate your account.",
      action: "Choose a password",
      footnote: "This invitation link expires in 48 hours. If you were not expecting this invitation, you can ignore this email.",
      signoff: "The Effective team",
    },
    ar: {
      subject: "إعداد حسابك في إفكتيف",
      preheader: "تمت دعوتك إلى بوابة فريق إفكتيف.",
      heading: "مرحبًا بك في إفكتيف",
      body: "دعاك أحد المسؤولين إلى بوابة استبيان إفكتيف. اختر كلمة المرور الخاصة بك لتفعيل حسابك.",
      action: "اختيار كلمة المرور",
      footnote: "ينتهي هذا الرابط خلال 48 ساعة. إذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.",
      signoff: "فريق إفكتيف",
    },
  },
  email_change: {
    en: {
      subject: "Confirm your new Effective email",
      preheader: "Confirm your updated sign-in email address.",
      heading: "Confirm your email address",
      body: "An administrator requested an update to your Effective sign-in email. Confirm this new address before it replaces your current one.",
      action: "Confirm email",
      footnote: "This confirmation link expires in 48 hours. If you did not expect this change, please contact an administrator.",
      signoff: "The Effective team",
    },
    ar: {
      subject: "تأكيد بريد إفكتيف الجديد",
      preheader: "أكد عنوان بريد تسجيل الدخول الجديد.",
      heading: "تأكيد البريد الإلكتروني",
      body: "طلب أحد المسؤولين تحديث بريد تسجيل الدخول لحسابك في إفكتيف. أكد هذا العنوان الجديد قبل أن يحل محل البريد الحالي.",
      action: "تأكيد البريد",
      footnote: "ينتهي هذا الرابط خلال 48 ساعة. إذا لم تكن تتوقع هذا التغيير، يرجى التواصل مع أحد المسؤولين.",
      signoff: "فريق إفكتيف",
    },
  },
  email_notice: {
    en: {
      subject: "Your Effective sign-in email is changing",
      preheader: "Security notice regarding your Effective account email.",
      heading: "Sign-in email change started",
      body: "An administrator started a change to the sign-in email for your Effective account.",
      calloutLabel: "Account status",
      calloutValue: "Your current email address remains active until the new address is confirmed.",
      footnote: "If you did not expect this change, contact an administrator right away.",
      signoff: "The Effective team",
    },
    ar: {
      subject: "بريد تسجيل الدخول في إفكتيف قيد التغيير",
      preheader: "إشعار أمني بخصوص بريد حسابك في إفكتيف.",
      heading: "تم بدء تغيير بريد تسجيل الدخول",
      body: "بدأ أحد المسؤولين تغيير بريد تسجيل الدخول لحسابك في إفكتيف.",
      calloutLabel: "حالة الحساب",
      calloutValue: "يبقى بريدك الإلكتروني الحالي فعالاً حتى يتم تأكيد العنوان الجديد.",
      footnote: "إذا لم تكن تتوقع هذا التغيير، تواصل مع أحد المسؤولين فورًا.",
      signoff: "فريق إفكتيف",
    },
  },
} as const;

export function renderAccountEmail(input: {
  kind: "invitation" | "email_change" | "email_notice";
  locale: "en" | "ar";
  url?: string;
}) {
  const locale = input.locale === "ar" ? "ar" : "en";
  if (input.kind === "email_notice") {
    const text = copy.email_notice[locale];
    return {
      subject: text.subject,
      html: renderBrandedEmail({
        locale,
        subject: text.subject,
        preheader: text.preheader,
        heading: text.heading,
        paragraphs: [text.body],
        callout: {
          label: text.calloutLabel,
          value: text.calloutValue,
        },
        footnote: text.footnote,
        signoff: text.signoff,
      }),
    };
  }

  const text = copy[input.kind][locale];
  return {
    subject: text.subject,
    html: renderBrandedEmail({
      locale,
      subject: text.subject,
      preheader: text.preheader,
      heading: text.heading,
      paragraphs: [text.body],
      action: input.url ? { label: text.action, url: input.url } : undefined,
      footnote: text.footnote,
      signoff: text.signoff,
    }),
  };
}
