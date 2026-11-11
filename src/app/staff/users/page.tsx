import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loader } from "@/components/ui/loader";
import { UsersScreen } from "@/features/staff/users-screen";
import { requireActiveSession } from "@/server/auth/access";
import { listAccountAudit, listUsers } from "@/server/auth/accounts";

export default function UsersPage() {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading users" />}>
      <UsersLoader />
    </Suspense>
  );
}

async function UsersLoader() {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");
  if (session.user.role !== "admin") return <p className="text-sm text-muted-foreground">Only an admin can manage users.</p>;
  const actor = { id: session.user.id, role: session.user.role };
  const [users, audit] = await Promise.all([listUsers(actor), listAccountAudit(actor)]);
  if (users.kind !== "ok" || audit.kind !== "ok") return <p className="text-sm text-muted-foreground">The user list could not be loaded.</p>;
  return <UsersScreen actorId={session.user.id} users={users.users} events={audit.events} />;
}
