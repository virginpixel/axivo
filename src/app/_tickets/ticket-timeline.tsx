import { Lock, MessageSquare, Phone, Send } from "lucide-react";
import { formatDateTime } from "@/shared/utils";
import { EVENT_LABELS, STATUS_LABELS, type TicketStatusValue } from "@/modules/tickets/labels";
import type { TicketDetail } from "@/modules/tickets/service";

/**
 * The ticket's history, oldest first. Server-rendered so dates use the
 * organisation's timezone. Internal notes are only passed in for IT.
 */
export function TicketTimeline({ ticket }: { ticket: TicketDetail }) {
  return (
    <ol className="space-y-4">
      {ticket.events.map((event) => {
        const isComment = event.type === "COMMENT" || event.type === "INTERNAL_NOTE";
        const assignedTo = event.type === "ASSIGNED" ? (event.data as { toName?: string } | null)?.toName : null;
        const label =
          event.type === "ASSIGNED" && assignedTo
            ? `Assigned it to ${assignedTo}`
            : (EVENT_LABELS[event.type] ?? event.type);
        return (
          <li
            key={event.id}
            className={
              event.internal
                ? "rounded-xl border border-warning/40 bg-warning/10 p-3"
                : isComment
                  ? "rounded-xl border bg-card p-3"
                  : "px-3"
            }
          >
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
              {event.internal ? <Lock className="h-3.5 w-3.5 self-center text-warning" aria-hidden /> : null}
              {isComment && !event.internal ? (
                <MessageSquare className="h-3.5 w-3.5 self-center text-muted-foreground" aria-hidden />
              ) : null}
              <span className="font-medium">{event.actorName}</span>
              <span className="text-muted-foreground">
                {event.internal ? "Internal note" : label}
                {event.type === "REOPENED" && event.toStatus
                  ? ` · now ${STATUS_LABELS[event.toStatus as TicketStatusValue].toLowerCase()}`
                  : ""}
              </span>
              {event.source === "TELEGRAM" ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Send className="h-3 w-3" aria-hidden /> Telegram
                </span>
              ) : null}
              {event.type === "CREATED" && ticket.channel !== "PORTAL" ? (
                <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                  <Phone className="h-3 w-3" aria-hidden /> Logged by IT
                </span>
              ) : null}
              <time className="ml-auto text-xs text-muted-foreground" dateTime={event.createdAt.toISOString()}>
                {formatDateTime(event.createdAt)}
              </time>
            </div>
            {event.type === "CREATED" ? (
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{ticket.description}</p>
            ) : event.note ? (
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed">{event.note}</p>
            ) : null}
            {event.attachments.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {event.attachments.map((attachment) => (
                  <a
                    key={attachment.id}
                    href={`/api/tickets/attachments/${attachment.id}`}
                    target="_blank"
                    rel="noreferrer"
                    className="block h-20 w-20 overflow-hidden rounded-md border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={attachment.fileName}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/tickets/attachments/${attachment.id}`}
                      alt={attachment.fileName}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </a>
                ))}
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
