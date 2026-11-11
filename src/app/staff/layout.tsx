import { Suspense, type ReactNode } from "react";
import { redirect } from "next/navigation";
import { Loader } from "@/components/ui/loader";
import { StaffShell } from "@/features/staff/shell";
import { requireActiveSession } from "@/server/auth/access";
import { countNewDiscoveries } from "@/server/staff/inbox";

const themeScript = `(function(){try{var t=localStorage.getItem("staff-theme");var dark=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",dark);}catch(e){}})();`;

export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      <Suspense
        fallback={
          <main>
            <Loader variant="fullscreen" size="lg" aria-label="Loading dashboard" />
          </main>
        }
      >
        <AuthorizedStaff>{children}</AuthorizedStaff>
      </Suspense>
    </>
  );
}

async function AuthorizedStaff({ children }: { children: ReactNode }) {
  const session = await requireActiveSession();
  if (!session) redirect("/sign-in");
  const role = session.user.role === "admin" ? "admin" : "staff";
  const newInboxCount = await countNewDiscoveries({ id: session.user.id, role });

  return (
    <StaffShell
      user={{ name: session.user.name, email: session.user.email, role: session.user.role }}
      newInboxCount={newInboxCount}
    >
      {children}
    </StaffShell>
  );
}
