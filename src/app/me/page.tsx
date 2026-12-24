import Link from "next/link";
import { ClipboardList, LifeBuoy } from "lucide-react";
import { listMyTickets } from "@/modules/tickets/service";
import { listMyRequests } from "@/modules/requests/mine";
import { db } from "@/shared/db";
import { MyTicketList } from "../_tickets/my-ticket-list";
import { MyRequestList } from "./requests/my-request-list";
import { staffPageUser } from "./staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "IT help" };

export default async function StaffHomePage() {
  const user = await staffPageUser("/me");
  const [open, requests, person] = await Promise.all([
    listMyTickets(user.personId, false),
    listMyRequests(user, false),
    db.person.findUnique({ where: { id: user.personId }, select: { firstName: true } }),
  ]);

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold tracking-tight">Hello {person?.firstName ?? user.displayName}</h1>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Link
          href="/me/tickets/new"
          className="flex items-center gap-4 rounded-2xl border bg-card p-5 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <LifeBuoy className="h-7 w-7 shrink-0 text-link" aria-hidden />
          <span>
            <span className="block font-semibold">Report a problem</span>
            <span className="block text-sm text-muted-foreground">Something is not working</span>
          </span>
        </Link>
        <Link
          href="/r"
          className="flex items-center gap-4 rounded-2xl border bg-card p-5 transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ClipboardList className="h-7 w-7 shrink-0 text-link" aria-hidden />
          <span>
            <span className="block font-semibold">Request forms</span>
            <span className="block text-sm text-muted-foreground">Ask for access, equipment and more</span>
          </span>
        </Link>
      </div>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Your open tickets</h2>
          <Link href="/me/tickets" className="text-sm text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
            All your tickets
          </Link>
        </div>
        <MyTicketList tickets={open.rows} empty="You have no open tickets." />
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Your open requests</h2>
          <Link href="/me/requests" className="text-sm text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
            All your requests
          </Link>
        </div>
        <MyRequestList requests={requests.rows} empty="You have no open requests." />
      </section>
    </div>
  );
}
