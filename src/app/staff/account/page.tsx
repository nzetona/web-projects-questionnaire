import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loader } from "@/components/ui/loader";
import { AccountScreen } from "@/features/staff/account-screen";
import { requireActiveSession } from "@/server/auth/access";

export default function AccountPage() {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading your account" />}>
      <AccountLoader />
    </Suspense>
  );
}

async function AccountLoader() {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");
  return <AccountScreen user={session.user} />;
}
