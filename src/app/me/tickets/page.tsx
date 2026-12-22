import Link from "next/link";
import { Plus } from "lucide-react";
import { listMyTickets } from "@/modules/tickets/service";
import { cn } from "@/shared/utils";
import { BackLink } from "@/shared/ui/navigation-memory";
import { Pagination } from "@/shared/ui/page";
import { MyTicketList } from "../../_tickets/my-ticket-list";
import { staffPageUser } from "../staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "My tickets" };

export default async function MyTicketsPage({ searchParams }: { searchParams: Promise<{ view?: string; page?: string }> }) {
  const { view, page: asked } = await searchParams;
  const closed = view === "closed";
  const hrefFor = (page: number) => {
    const query = [closed ? "view=closed" : "", page > 1 ? `page=${page}` : ""].filter(Boolean).join("&");
    return query ? `/me/tickets?${query}` : "/me/tickets";
  };
  const user = await staffPageUser(hrefFor(Number(asked) || 1));
  const { rows, page, pageCount, total } = await listMyTickets(user.personId, closed, Number(asked) || 1);

  const tab = (active: boolean) =>
    cn(
      "rounded-full px-4 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
    );

  return (
    <div className="space-y-5">
      <BackLink href="/me" label="Home" />
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">My tickets</h1>
        <Link
          href="/me/tickets/new"
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="h-4 w-4" aria-hidden /> New ticket
        </Link>
      </div>
      <nav aria-label="Ticket views" className="flex gap-1">
        <Link href="/me/tickets" className={tab(!closed)} aria-current={!closed ? "page" : undefined}>
          Open
        </Link>
        <Link href="/me/tickets?view=closed" className={tab(closed)} aria-current={closed ? "page" : undefined}>
          Closed
        </Link>
      </nav>
      <MyTicketList tickets={rows} empty={closed ? "No closed tickets yet." : "You have no open tickets."} />
      {pageCount > 1 ? <Pagination page={page} pageCount={pageCount} total={total} buildHref={hrefFor} /> : null}
    </div>
  );
}
