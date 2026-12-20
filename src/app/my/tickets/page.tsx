import Link from "next/link";
import { Plus } from "lucide-react";
import { listMyTickets } from "@/modules/tickets/service";
import { cn } from "@/shared/utils";
import { MyTicketList } from "../../_tickets/my-ticket-list";
import { staffPageUser } from "../staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "My tickets" };

export default async function MyTicketsPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const { view } = await searchParams;
  const closed = view === "closed";
  const user = await staffPageUser(closed ? "/my/tickets?view=closed" : "/my/tickets");
  const tickets = await listMyTickets(user.personId, closed);

  const tab = (active: boolean) =>
    cn(
      "rounded-full px-4 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">My tickets</h1>
        <Link
          href="/my/tickets/new"
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden /> New ticket
        </Link>
      </div>
      <nav aria-label="Ticket views" className="flex gap-1">
        <Link href="/my/tickets" className={tab(!closed)} aria-current={!closed ? "page" : undefined}>
          Open
        </Link>
        <Link href="/my/tickets?view=closed" className={tab(closed)} aria-current={closed ? "page" : undefined}>
          Closed
        </Link>
      </nav>
      <MyTicketList tickets={tickets} empty={closed ? "No closed tickets yet." : "You have no open tickets."} />
    </div>
  );
}
