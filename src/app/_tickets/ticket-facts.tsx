import Link from "next/link";
import { formatDateTime, fullName } from "@/shared/utils";
import type { TicketDetail } from "@/modules/tickets/service";

/** The ticket's details as label/value rows. Shared by both views. */
export function TicketFacts({ ticket, forIt }: { ticket: TicketDetail; forIt: boolean }) {
  const subject = ticket.application?.name ?? ticket.topic;
  const rows: [string, React.ReactNode][] = [
    ["Property", ticket.company.name],
    ["Category", subject ? `${ticket.category.name}: ${subject}` : ticket.category.name],
    ["Location", ticket.location?.name ?? "Not set"],
    ["Device", ticket.asset ? (ticket.asset.assetTag ? `${ticket.asset.assetTag} · ${ticket.asset.name}` : ticket.asset.name) : "Not set"],
    ["From", fullName(ticket.requester)],
  ];
  if (ticket.requestedFor) rows.push(["For", fullName(ticket.requestedFor)]);
  if (ticket.loggedBy) rows.push(["Logged by", fullName(ticket.loggedBy.person)]);
  rows.push(["Assigned to", ticket.assignee ? fullName(ticket.assignee.person) : "Not yet"]);
  rows.push(["Raised", formatDateTime(ticket.createdAt)]);
  if (ticket.completedAt) rows.push(["Completed", formatDateTime(ticket.completedAt)]);
  if (ticket.relatedTicket) {
    rows.push([
      "Follows",
      <Link key="rel" href={`${forIt ? "/tickets" : "/me/tickets"}/${ticket.relatedTicket.id}`} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
        {ticket.relatedTicket.number}
      </Link>,
    ]);
  }
  if (ticket.followUps.length > 0) {
    rows.push([
      "Followed by",
      <span key="fu" className="flex flex-wrap gap-x-2">
        {ticket.followUps.map((followUp) => (
          <Link key={followUp.id} href={`${forIt ? "/tickets" : "/me/tickets"}/${followUp.id}`} className="text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
            {followUp.number}
          </Link>
        ))}
      </span>,
    ]);
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
