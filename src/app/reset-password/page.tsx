import { Suspense } from "react";
import { ResetPasswordForm } from "@/features/staff/reset-password-form";

export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPasswordForm />
    </Suspense>
  );
}
