const UNCONFIRMED = "The email provider did not confirm delivery. The message was not sent again.";

export function deliveryIsUncertain(job: {
  status: string;
  deliveryUncertain: boolean | number | null;
  error: string | null;
}) {
  if (job.status === "queued" || job.status === "accepted" || job.status === "bounced") return false;
  if (job.deliveryUncertain === true || job.deliveryUncertain === 1) return true;
  const error = job.error ?? "";
  return error.startsWith("Uncertain delivery:") || error === UNCONFIRMED;
}
