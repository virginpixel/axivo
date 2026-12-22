import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Badge } from "@/shared/ui/badge";
import { formatDateTime, fullName } from "@/shared/utils";
import { STATUS_LABELS, STATUS_VARIANTS } from "@/modules/tickets/labels";
import type { listMyTickets } from "@/modules/tickets/service";

type Row = Awaited<ReturnType<typeof listMyTickets>>["rows"][number];

/** The requester's tickets as tappable rows. */
export function MyTicketList({ tickets, empty }: { tickets: Row[]; empty: string }) {
  if (tickets.length === 0) {
    return <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <ul className="divide-y overflow-hidden rounded-xl border bg-card">
      {tickets.map((ticket) => (
        <li key={ticket.id}>
          <Link
            href={`/me/tickets/${ticket.id}`}
            className="flex items-center gap-3 px-4 py-3 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-medium">{ticket.title}</span>
                <Badge variant={STATUS_VARIANTS[ticket.status]}>{STATUS_LABELS[ticket.status]}</Badge>
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {ticket.number} · {ticket.company.name} · {ticket.category.name}
                {ticket.assignee ? ` · ${fullName(ticket.assignee.person)}` : ""} · {formatDateTime(ticket.updatedAt)}
              </p>
            </div>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}
