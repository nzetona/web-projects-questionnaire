export type EmailMode = "disabled" | "mailpit" | "live";

export function currentEmailMode(): EmailMode {
  if (process.env.EMAIL_MODE === "mailpit") return "mailpit";
  if (process.env.EMAIL_MODE === "live") return "live";
  return "disabled";
}
