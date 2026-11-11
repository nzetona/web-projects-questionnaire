"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";

const copy = {
  en: {
    title: "Confirm email",
    intro: "The current sign-in address stays in place until this confirmation succeeds.",
    submit: "Confirm email",
    pending: "Confirming…",
    missing: "This confirmation link is not valid.",
    invalid: "This confirmation link is not valid.",
    conflict: "That email already has an account.",
    success: "Email confirmed. Sign in again.",
    signIn: "Sign in",
  },
  ar: {
    title: "تأكيد البريد",
    intro: "يبقى بريد تسجيل الدخول الحالي كما هو إلى أن ينجح هذا التأكيد.",
    submit: "تأكيد البريد",
    pending: "جارٍ التأكيد…",
    missing: "رابط التأكيد غير صالح.",
    invalid: "رابط التأكيد غير صالح.",
    conflict: "هذا البريد مرتبط بحساب بالفعل.",
    success: "تم تأكيد البريد. سجّل الدخول مرة أخرى.",
    signIn: "تسجيل الدخول",
  },
} as const;

export function ConfirmEmailForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const locale = params.get("locale") === "ar" ? "ar" : "en";
  const text = copy[locale];
  const [message, setMessage] = useState<string | null>(token ? null : text.missing);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    const response = await fetch("/api/email-change/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    setPending(false);
    if (response.status === 409) {
      setMessage(text.conflict);
      return;
    }
    if (!response.ok) {
      setMessage(text.invalid);
      return;
    }
    setDone(true);
    setMessage(text.success);
  }

  return (
    <main className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center px-4 py-16">
      <div dir={locale === "ar" ? "rtl" : "ltr"} className="grid gap-4 rounded-xl border bg-card p-6 shadow-sm">
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold">{text.title}</h1>
          <p className="text-sm text-muted-foreground">{text.intro}</p>
        </div>
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        <Button type="button" disabled={pending || done || !token} onClick={() => void confirm()}>{pending ? text.pending : text.submit}</Button>
        <Link href="/sign-in" className="text-sm text-muted-foreground underline-offset-4 hover:underline">{text.signIn}</Link>
      </div>
    </main>
  );
}
