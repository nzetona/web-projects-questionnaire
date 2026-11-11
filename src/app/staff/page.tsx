import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Loader } from "@/components/ui/loader";
import { InboxScreen } from "@/features/staff/inbox-screen";
import { emptyInboxFilters, type InboxFilters } from "@/features/staff/inbox-model";
import { requireActiveSession } from "@/server/auth/access";
import { loadInbox } from "@/server/staff/inbox";

function one(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

export default function StaffPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense fallback={<Loader variant="section" aria-label="Loading the inbox" />}>
      <InboxLoader searchParams={searchParams} />
    </Suspense>
  );
}

async function InboxLoader({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");

  const params = await searchParams;
  const filters: InboxFilters = {
    ...emptyInboxFilters(),
    q: one(params.q),
    stage: one(params.stage),
    serviceId: one(params.serviceId),
    owner: one(params.owner),
  };
  const role = session.user.role === "admin" ? "admin" : "staff";
  const inbox = await loadInbox({ id: session.user.id, role }, filters);

  return (
    <InboxScreen
      rows={inbox.rows}
      counts={inbox.counts}
      owners={inbox.owners}
      viewerIsAdmin={inbox.viewerIsAdmin}
      filters={filters}
      serviceLabel={inbox.serviceLabel}
      services={inbox.services}
      publicLinks={inbox.publicLinks}
    />
  );
}
