import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getTicketForRequester, withinReopenWindow } from "@/modules/tickets/service";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { Badge } from "@/shared/ui/badge";
import { OPEN_STATUSES, STATUS_LABELS, STATUS_VARIANTS } from "@/modules/tickets/labels";
import { TicketTimeline } from "../../../_tickets/ticket-timeline";
import { TicketFacts } from "../../../_tickets/ticket-facts";
import { CommentBox, RequesterActions } from "../../../_tickets/ticket-actions";
import { staffPageUser } from "../../staff-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Ticket" };

export default async function MyTicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await staffPageUser(`/me/tickets/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ticket = await getTicketForRequester(user.personId, id);
  if (!ticket) notFound();
  const { reopenDays } = await getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS);

  const isOpen = OPEN_STATUSES.includes(ticket.status);
  const canReopen = ticket.status === "COMPLETED" && withinReopenWindow(ticket.completedAt, reopenDays);
  const closedForGood = ticket.status === "CANCELLED" || (ticket.status === "COMPLETED" && !canReopen);

  return (
    <div className="space-y-6">
      <Link href="/me/tickets" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" aria-hidden /> My tickets
      </Link>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">{ticket.number}</span>
          <Badge variant={STATUS_VARIANTS[ticket.status]}>{STATUS_LABELS[ticket.status]}</Badge>
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{ticket.title}</h1>
      </div>

      <RequesterActions
        ticketId={ticket.id}
        canReopen={canReopen}
        canCancel={isOpen}
        newFromHref={ticket.status !== "NEW" && !isOpen ? `/me/tickets/new?from=${ticket.id}` : null}
      />

      <div className="rounded-2xl border bg-card p-5">
        <TicketFacts ticket={ticket} forIt={false} />
      </div>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold">History</h2>
        <TicketTimeline ticket={ticket} />
      </section>

      {closedForGood ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          This ticket is closed. If you still need help, raise a new ticket from it.
        </p>
      ) : ticket.status === "COMPLETED" ? (
        <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
          This ticket is completed. If it is still not working, reopen it above.
        </p>
      ) : (
        <div className="rounded-2xl border bg-card p-5">
          <CommentBox ticketId={ticket.id} allowInternal={false} />
        </div>
      )}
    </div>
  );
}
