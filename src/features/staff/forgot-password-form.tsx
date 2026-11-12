"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const copy = {
  en: {
    title: "Reset password",
    intro: "Enter the email on your staff account.",
    email: "Email",
    language: "Language",
    submit: "Send reset link",
    pending: "Sending…",
    disabled: "Email is turned off.",
    unavailable: "Live email is not available.",
    invalid: "Enter a valid email.",
    queued: "If this email can sign in, the reset message is queued.",
    signIn: "Back to sign in",
  },
  ar: {
    title: "إعادة تعيين كلمة المرور",
    intro: "أدخل البريد المسجّل لحساب الموظفين.",
    email: "البريد",
    language: "اللغة",
    submit: "إرسال رابط إعادة التعيين",
    pending: "جارٍ الإرسال…",
    disabled: "البريد متوقف.",
    unavailable: "البريد المباشر غير متاح.",
    invalid: "أدخل بريدًا صالحًا.",
    queued: "إذا كان هذا البريد يستطيع تسجيل الدخول، فستُضاف رسالة إعادة التعيين.",
    signIn: "العودة لتسجيل الدخول",
  },
} as const;

export function ForgotPasswordForm() {
  const [locale, setLocale] = useState<"en" | "ar">("en");
  const [email, setEmail] = useState("");
  const [notice, setNotice] = useState<"disabled" | "unavailable" | "invalid" | "queued" | null>(null);
  const [pending, setPending] = useState(false);
  const text = copy[locale];

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setNotice(null);
    const response = await fetch("/api/password-reset", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, locale }),
    });
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    setPending(false);
    if (body?.error === "disabled" || body?.error === "unavailable") {
      setNotice(body.error);
      return;
    }
    if (!response.ok) {
      setNotice("invalid");
      return;
    }
    setNotice("queued");
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center px-4 py-16">
      <form
        onSubmit={onSubmit}
        dir={locale === "ar" ? "rtl" : "ltr"}
        className="grid gap-4 rounded-xl border bg-card p-6 text-card-foreground shadow-sm"
      >
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold">{text.title}</h1>
          <p className="text-sm text-muted-foreground">{text.intro}</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="locale">{text.language}</Label>
          <div className="flex gap-2">
            <Button type="button" variant={locale === "en" ? "default" : "outline"} onClick={() => setLocale("en")}>
              English
            </Button>
            <Button type="button" variant={locale === "ar" ? "default" : "outline"} onClick={() => setLocale("ar")}>
              العربية
            </Button>
          </div>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="email">
            {text.email} <span className="text-destructive">*</span>
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        {notice ? <p className="text-sm text-muted-foreground">{text[notice]}</p> : null}
        <Button type="submit" disabled={pending}>
          {pending ? text.pending : text.submit}
        </Button>
        <Link href="/sign-in" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {text.signIn}
        </Link>
      </form>
    </main>
  );
}
