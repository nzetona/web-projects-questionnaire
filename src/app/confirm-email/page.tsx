import { Suspense } from "react";
import { ConfirmEmailForm } from "@/features/staff/confirm-email-form";

export default function ConfirmEmailPage() {
  return (
    <Suspense>
      <ConfirmEmailForm />
    </Suspense>
  );
}
