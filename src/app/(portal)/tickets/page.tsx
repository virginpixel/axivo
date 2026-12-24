import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { listQueue, ticketCompanyIds, type QueueView } from "@/modules/tickets/service";
import { PRIORITY_LABELS, PRIORITY_VARIANTS, STATUS_LABELS, STATUS_VARIANTS } from "@/modules/tickets/labels";
import { LiveSearch } from "@/shared/ui/live-search";
import { QuerySelect } from "@/shared/ui/query-select";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { Badge } from "@/shared/ui/badge";
import { cn, formatDateTime, fullName } from "@/shared/utils";

export const metadata = { title: "Tickets" };
export const dynamic = "force-dynamic";

const VIEWS: { value: QueueView; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "new", label: "New" },
  { value: "mine", label: "Mine" },
  { value: "hold", label: "On hold" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
];

/** The IT ticket queue (Doc 26), for the properties the user covers. */
export default async function TicketsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; property?: string; q?: string; page?: string }>;
}) {
  const { user } = await requirePermission("tickets.view");
  const params = await searchParams;
  const view = (VIEWS.find((item) => item.value === params.view)?.value ?? "open") as QueueView;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const scope = await ticketCompanyIds(user);
  const companies = await db.company.findMany({
    where: { id: { in: scope } },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  const { rows, total, counts } = await listQueue(user, {
    view,
    companyId: params.property,
    q: params.q,
    page,
    pageSize,
  });
  const canWork = user.permissions.has("tickets.work");

  const hrefFor = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged = { view, property: params.property, q: params.q, ...changes };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const query = next.toString();
    return query ? `/tickets?${query}` : "/tickets";
  };
  const countFor: Partial<Record<QueueView, number>> = {
    open: counts.open,
    new: counts.new,
    mine: counts.mine,
    hold: counts.hold,
  };

  return (
    <div>
      <PageHeader
        title="Tickets"
        description="Problems staff have reported, for the properties you cover."
        actions={
          canWork ? (
            <Link
              href="/tickets/new"
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-4 w-4" aria-hidden /> Log a ticket
            </Link>
          ) : undefined
        }
      />

      <nav aria-label="Ticket views" className="mb-4 flex flex-wrap gap-1">
        {VIEWS.map((item) => {
          const active = item.value === view;
          const count = countFor[item.value];
          return (
            <Link
              key={item.value}
              href={hrefFor({ view: item.value === "open" ? undefined : item.value, page: undefined })}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {item.label}
              {count !== undefined ? (
                <span className={cn("tabular-nums text-xs", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{count}</span>
              ) : null}
            </Link>
          );
        })}
      </nav>

      <div className="mb-4 flex flex-wrap items-end gap-2">
        <LiveSearch placeholder="Search number, title, person, application" className="w-full sm:w-80" />
        {companies.length > 1 ? (
          <QuerySelect
            param="property"
            label="Filter by property"
            className="w-full sm:w-56"
            options={[{ value: "", label: "All my properties" }, ...companies.map((company) => ({ value: company.id, label: company.name }))]}
          />
        ) : null}
      </div>

      {rows.length === 0 ? (
        <EmptyState
          noMatch={params.q || params.property ? { what: "tickets", clearHref: `/tickets?view=${view}` } : null}
          title="No tickets here"
          description={view === "open" || view === "new" ? "Nothing is waiting." : "Tickets show here once they reach this view."}
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Ticket</TH>
              {companies.length > 1 ? <TH>Property</TH> : null}
              <TH>Category</TH>
              <TH>From</TH>
              <TH>Priority</TH>
              <TH>Status</TH>
              <TH>Assigned to</TH>
              <TH>Raised</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((ticket) => (
              <TR key={ticket.id}>
                <TD className="min-w-56 max-w-[22rem]">
                  <Link href={`/tickets/${ticket.id}`} className="font-medium text-foreground hover:underline">
                    {ticket.title}
                  </Link>
                  <p className="whitespace-nowrap text-xs text-muted-foreground">{ticket.number}</p>
                </TD>
                {companies.length > 1 ? <TD>{ticket.company.name}</TD> : null}
                <TD>
                  {ticket.category.name}
                  {ticket.application?.name || ticket.topic ? (
                    <p className="max-w-48 truncate text-xs text-muted-foreground">{ticket.application?.name ?? ticket.topic}</p>
                  ) : null}
                </TD>
                <TD>
                  {fullName(ticket.requester)}
                  {ticket.requestedFor ? <p className="text-xs text-muted-foreground">for {fullName(ticket.requestedFor)}</p> : null}
                </TD>
                <TD>
                  <Badge variant={PRIORITY_VARIANTS[ticket.priority]}>{PRIORITY_LABELS[ticket.priority]}</Badge>
                </TD>
                <TD>
                  <Badge variant={STATUS_VARIANTS[ticket.status]}>{STATUS_LABELS[ticket.status]}</Badge>
                </TD>
                <TD>{ticket.assignee ? fullName(ticket.assignee.person) : <span className="text-muted-foreground">Nobody yet</span>}</TD>
                <TD className="whitespace-nowrap text-xs">{formatDateTime(ticket.createdAt)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(total / pageSize))}
        total={total}
        buildHref={(target) => hrefFor({ page: String(target) })}
      />
    </div>
  );
}
