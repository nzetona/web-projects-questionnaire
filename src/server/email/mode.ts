export type EmailMode = "disabled" | "mailpit" | "live";

const DEFAULT_FROM = "Effective <proposals@effective.ae>";

export function currentEmailMode(): EmailMode {
  if (process.env.EMAIL_MODE === "mailpit") return "mailpit";
  if (process.env.EMAIL_MODE === "live") return "live";
  return "disabled";
}

export function emailFromAddress(): string {
  return process.env.EMAIL_FROM?.trim() || DEFAULT_FROM;
}

export function emailReplyToAddress(): string | undefined {
  const value = process.env.EMAIL_REPLY_TO?.trim();
  return value || undefined;
}

export function teamNotifyEmail(): string | undefined {
  const value = process.env.TEAM_NOTIFY_EMAIL?.trim().toLowerCase() ?? "";
  if (value.length === 0 || value.length > 255 || !/^[^\s@]+@[^\s@]+$/.test(value)) return undefined;
  return value;
}

export function isLiveEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

export function canQueueEmail(mode: EmailMode): boolean {
  return mode === "mailpit" || (mode === "live" && isLiveEmailConfigured());
}
