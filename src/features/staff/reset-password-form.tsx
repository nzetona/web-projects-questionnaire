"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const copy = {
  en: {
    title: "Choose a new password",
    intro: "Use at least 8 characters.",
    password: "New password",
    confirmation: "Confirm password",
    mismatch: "The passwords do not match.",
    submit: "Update password",
    pending: "Updating…",
    missing: "This reset link is not valid.",
    invalid: "This reset link is not valid.",
    success: "Password updated.",
    signIn: "Sign in",
  },
  ar: {
    title: "اختيار كلمة مرور جديدة",
    intro: "استخدم 8 أحرف على الأقل.",
    password: "كلمة المرور الجديدة",
    confirmation: "تأكيد كلمة المرور",
    mismatch: "كلمتا المرور غير متطابقتين.",
    submit: "تحديث كلمة المرور",
    pending: "جارٍ التحديث…",
    missing: "رابط إعادة التعيين غير صالح.",
    invalid: "رابط إعادة التعيين غير صالح.",
    success: "تم تحديث كلمة المرور.",
    signIn: "تسجيل الدخول",
  },
} as const;

export function ResetPasswordForm() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const locale = params.get("locale") === "ar" ? "ar" : "en";
  const text = copy[locale];
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState<string | null>(token ? null : text.missing);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    if (password !== confirmation) {
      setMessage(text.mismatch);
      document.getElementById("confirmation")?.focus();
      return;
    }
    setPending(true);
    setMessage(null);
    const response = await fetch("/api/password-reset/confirm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password }),
    });
    setPending(false);
    if (!response.ok) {
      setMessage(text.invalid);
      return;
    }
    setDone(true);
    setMessage(text.success);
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
          <Label htmlFor="password">
            {text.password} <span className="text-destructive">*</span>
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirmation">
            {text.confirmation} <span className="text-destructive">*</span>
          </Label>
          <Input
            id="confirmation"
            name="confirmation"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </div>
        {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
        <Button type="submit" disabled={pending || done || !token}>
          {pending ? text.pending : text.submit}
        </Button>
        <Link href="/sign-in" className="text-sm text-muted-foreground underline-offset-4 hover:underline">
          {text.signIn}
        </Link>
      </form>
    </main>
  );
}
