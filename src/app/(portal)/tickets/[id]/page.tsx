import { recordTitle } from "@/shared/auth/record-title";
import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { eligibleWorkers, getTicketForIt, withinReopenWindow } from "@/modules/tickets/service";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";
import { CHANNEL_LABELS, formatDuration, STATUS_LABELS, STATUS_VARIANTS, type TicketPriorityValue } from "@/modules/tickets/labels";
import { PageHeader } from "@/shared/ui/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Badge } from "@/shared/ui/badge";
import { fullName } from "@/shared/utils";
import { TicketTimeline } from "../../../_tickets/ticket-timeline";
import { TicketFacts } from "../../../_tickets/ticket-facts";
import { CommentBox } from "../../../_tickets/ticket-actions";
import { ItTicketActions, PrioritySelect } from "./it-ticket-actions";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordTitle("tickets.view", "Ticket", async (user) => (await getTicketForIt(user, id))?.title);
}
export const dynamic = "force-dynamic";

export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { user } = await requirePermission("tickets.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ticket = await getTicketForIt(user, id);
  if (!ticket) notFound();

  const canWork = user.permissions.has("tickets.work");
  const [{ reopenDays }, workers] = await Promise.all([
    getSetting<{ reopenDays: number }>(SETTING_KEYS.TICKET_SETTINGS),
    canWork ? eligibleWorkers(ticket.companyId) : Promise.resolve([]),
  ]);
  const canReopen = canWork && ticket.status === "COMPLETED" && withinReopenWindow(ticket.completedAt, reopenDays);
  const isOpen = ticket.status !== "COMPLETED" && ticket.status !== "CANCELLED";
  const canComment = canWork && ticket.status !== "CANCELLED" && (isOpen || canReopen);

  const seconds = (from: Date, to: Date | null) => (to ? (to.getTime() - from.getTime()) / 1000 : null);
  const heldNow = ticket.status === "ON_HOLD" && ticket.holdStartedAt ? (Date.now() - ticket.holdStartedAt.getTime()) / 1000 : 0;

  return (
    <div>
      <PageHeader title={ticket.title} backHref="/tickets" backLabel="Tickets" />
      <div className="-mt-5 mb-6 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{ticket.number}</span>
        <Badge variant={STATUS_VARIANTS[ticket.status]}>{STATUS_LABELS[ticket.status]}</Badge>
        {ticket.channel !== "PORTAL" ? <Badge variant="outline">{CHANNEL_LABELS[ticket.channel]}</Badge> : null}
        <span className="ml-1 flex items-center gap-2">
          <span className="text-muted-foreground">Priority</span>
          <PrioritySelect ticketId={ticket.id} value={ticket.priority as TicketPriorityValue} disabled={!canWork} />
        </span>
      </div>

      {canWork ? (
        <div className="mb-6">
          <ItTicketActions
            ticketId={ticket.id}
            status={ticket.status}
            isAssignee={ticket.assigneeUserId === user.userId}
            hasAssignee={!!ticket.assigneeUserId}
            selfUserId={user.userId}
            canReopen={canReopen}
            workers={workers.map((worker) => ({ id: worker.id, name: fullName(worker.person) }))}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent>
              <TicketTimeline ticket={ticket} />
            </CardContent>
          </Card>
          {canComment ? (
            <Card>
              <CardContent className="pt-6">
                <CommentBox ticketId={ticket.id} allowInternal internalOnly={ticket.status === "COMPLETED"} />
              </CardContent>
            </Card>
          ) : null}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle>Details</CardTitle>
            </CardHeader>
            <CardContent>
              <TicketFacts ticket={ticket} forIt />
              {ticket.requester.email || ticket.requester.extension ? (
                <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
                  {[ticket.requester.email, ticket.requester.extension ? `Ext. ${ticket.requester.extension}` : null].filter(Boolean).join(" · ")}
                  {" · "}
                  <Link href={`/people/${ticket.requester.id}`} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
                    Profile
                  </Link>
                </p>
              ) : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>Times</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <dt className="text-muted-foreground">To acknowledge</dt>
                <dd>{formatDuration(seconds(ticket.createdAt, ticket.acknowledgedAt))}</dd>
                <dt className="text-muted-foreground">To complete</dt>
                <dd>{formatDuration(seconds(ticket.createdAt, ticket.firstCompletedAt))}</dd>
                <dt className="text-muted-foreground">On hold</dt>
                <dd>{formatDuration(ticket.holdSeconds + heldNow)}</dd>
                <dt className="text-muted-foreground">Reopened</dt>
                <dd>{ticket.reopenCount === 0 ? "Never" : `${ticket.reopenCount} time${ticket.reopenCount === 1 ? "" : "s"}`}</dd>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
