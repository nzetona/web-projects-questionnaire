import { Suspense } from "react";
import { SetupForm } from "@/features/staff/setup-form";

export default function SetupPage() {
  return (
    <Suspense>
      <SetupForm />
    </Suspense>
  );
}
