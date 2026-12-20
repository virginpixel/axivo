import Link from "next/link";
import { ClipboardList, LifeBuoy } from "lucide-react";
import { listMyTickets } from "@/modules/tickets/service";
import { db } from "@/shared/db";
import { MyTicketList } from "../_tickets/my-ticket-list";
import { staffPageUser } from "./staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "IT help" };

export default async function StaffHomePage() {
  const user = await staffPageUser("/my");
  const [open, person] = await Promise.all([
    listMyTickets(user.personId, false),
    db.person.findUnique({ where: { id: user.personId }, select: { firstName: true } }),
  ]);

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold tracking-tight">Hello {person?.firstName ?? user.displayName}</h1>

      <div className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/my/tickets/new"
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
            <span className="block font-semibold">Request something</span>
            <span className="block text-sm text-muted-foreground">Access, equipment and other forms</span>
          </span>
        </Link>
      </div>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-lg font-semibold">Your open tickets</h2>
          <Link href="/my/tickets" className="text-sm text-link underline-offset-4 hover:underline">
            All your tickets
          </Link>
        </div>
        <MyTicketList tickets={open.slice(0, 10)} empty="You have no open tickets." />
      </section>
    </div>
  );
}
