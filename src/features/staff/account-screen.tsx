"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmDialog } from "./confirm-dialog";

export function AccountScreen({ user }: { user: { name: string; email: string; role: "admin" | "staff" } }) {
  const t = useTranslations("staff");
  const router = useRouter();
  const { ask, confirm } = useConfirmDialog();
  const [name, setName] = useState(user.name);
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function saveName(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setNotice(null);
    const response = await fetch("/api/account", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "name", name }),
    });
    setPending(false);
    if (!response.ok) {
      setNotice(t("saveFailed"));
      document.getElementById("account-name")?.focus();
      return;
    }
    setNotice(t("usersSaved"));
    router.refresh();
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmation) {
      setNotice(t("passwordMismatch"));
      document.getElementById("account-confirm")?.focus();
      return;
    }
    setPending(true);
    setNotice(null);
    const response = await fetch("/api/account", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "password", currentPassword, password, confirmation }),
    });
    setPending(false);
    if (!response.ok) {
      setNotice(response.status === 401 ? t("reauthFailed") : t("saveFailed"));
      document.getElementById(response.status === 401 ? "account-current" : "account-password")?.focus();
      return;
    }
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <div className="grid max-w-xl gap-6">
      <h1 className="text-xl font-semibold">{t("myAccount")}</h1>
      <form onSubmit={saveName} className="grid gap-3 rounded-xl border bg-card p-4">
        <label className="grid gap-1.5" htmlFor="account-name">
          <span className="text-sm font-medium">
            {t("nameColumn")}
            <span className="text-destructive"> *</span>
          </span>
          <Input id="account-name" value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t("emailReadonly")}</span>
          <Input value={user.email} readOnly />
        </label>
        <p className="text-sm text-muted-foreground">{user.role === "admin" ? t("roleAdmin") : t("roleStaff")}</p>
        <Button type="submit" disabled={pending}>{t("saveChanges")}</Button>
      </form>
      <form onSubmit={savePassword} className="grid gap-3 rounded-xl border bg-card p-4">
        <p className="text-sm text-muted-foreground">{t("passwordPolicy")}</p>
        <label className="grid gap-1.5" htmlFor="account-current">
          <span className="text-sm font-medium">
            {t("currentPassword")}
            <span className="text-destructive"> *</span>
          </span>
          <Input id="account-current" type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} required />
        </label>
        <label className="grid gap-1.5" htmlFor="account-password">
          <span className="text-sm font-medium">
            {t("newPassword")}
            <span className="text-destructive"> *</span>
          </span>
          <Input id="account-password" type="password" autoComplete="new-password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} required />
        </label>
        <label className="grid gap-1.5" htmlFor="account-confirm">
          <span className="text-sm font-medium">
            {t("confirmPassword")}
            <span className="text-destructive"> *</span>
          </span>
          <Input id="account-confirm" type="password" autoComplete="new-password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} required />
        </label>
        <Button type="submit" disabled={pending}>{t("saveChanges")}</Button>
      </form>
      <Button
        type="button"
        variant="outline"
        onClick={() => ask({
          title: t("signOutEverywhere"),
          message: t("sessionEnded"),
          confirmLabel: t("signOutEverywhere"),
          cancelLabel: t("cancel"),
          onConfirm: async () => {
            await fetch("/api/account", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "sessions" }) });
            router.push("/sign-in");
            router.refresh();
          },
        })}
      >
        {t("signOutEverywhere")}
      </Button>
      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}
      {confirm}
    </div>
  );
}
