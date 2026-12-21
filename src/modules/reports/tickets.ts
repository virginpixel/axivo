import type { Prisma } from "@prisma/client";
import { db } from "@/shared/db";
import { formatDate, fullName } from "@/shared/utils";
import type { AuthenticatedUser } from "@/shared/auth/session";
import { ticketCompanyIds } from "@/modules/tickets/service";
import { formatDuration, OPEN_STATUSES, STATUS_LABELS } from "@/modules/tickets/labels";
import type { ReportDefinition, ReportFilter, ReportFilters } from "./definitions";

/**
 * Ticket reports (SDS Doc 26). Each one covers the ticket properties the
 * user works, takes a property filter, and a date range on when tickets
 * were raised (or reopened). "Repeat" means more than one ticket in the
 * range picked (decided 2026-12-21). All IT roles see the per-person
 * figures.
 */

const CATEGORY = "Tickets";

/** The properties this user's ticket reports cover, narrowed by the filter. */
async function scopedCompanies(user: AuthenticatedUser, filters?: ReportFilters): Promise<string[]> {
  const scope = await ticketCompanyIds(user);
  return filters?.companyId && scope.includes(filters.companyId) ? [filters.companyId] : scope;
}

async function propertyFilter(user: AuthenticatedUser): Promise<ReportFilter[]> {
  const scope = await ticketCompanyIds(user);
  if (scope.length < 2) return [];
  const companies = await db.company.findMany({ where: { id: { in: scope } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  return [{ key: "companyId", label: "Property", options: companies.map((company) => ({ value: company.id, label: company.name })) }];
}

/** The from/to range as dates; "to" includes the whole day. */
function range(filters?: ReportFilters): { gte?: Date; lte?: Date } | undefined {
  const from = filters?.from ? new Date(`${filters.from}T00:00:00`) : null;
  const to = filters?.to ? new Date(`${filters.to}T23:59:59.999`) : null;
  if (!from && !to) return undefined;
  return { ...(from && !Number.isNaN(from.getTime()) ? { gte: from } : {}), ...(to && !Number.isNaN(to.getTime()) ? { lte: to } : {}) };
}

const seconds = (from: Date, to: Date | null) => (to ? (to.getTime() - from.getTime()) / 1000 : null);

function average(values: (number | null)[]): string {
  const kept = values.filter((value): value is number => value != null);
  if (kept.length === 0) return "-";
  return formatDuration(kept.reduce((total, value) => total + value, 0) / kept.length);
}

const isOpen = (status: string) => (OPEN_STATUSES as string[]).includes(status);

const TICKET_SELECT = {
  id: true,
  number: true,
  title: true,
  status: true,
  createdAt: true,
  acknowledgedAt: true,
  firstCompletedAt: true,
  holdSeconds: true,
  reopenCount: true,
  assetId: true,
  applicationId: true,
  company: { select: { name: true } },
  category: { select: { name: true } },
  application: { select: { name: true } },
  asset: { select: { name: true, assetTag: true } },
  requester: { select: { id: true, firstName: true, lastName: true, department: { select: { name: true } } } },
  assignee: { select: { id: true, person: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.TicketSelect;

type ReportTicket = Prisma.TicketGetPayload<{ select: typeof TICKET_SELECT }>;

async function ticketsRaised(user: AuthenticatedUser, filters?: ReportFilters, extra: Prisma.TicketWhereInput = {}): Promise<ReportTicket[]> {
  const companyIds = await scopedCompanies(user, filters);
  const createdAt = range(filters);
  return db.ticket.findMany({
    where: { companyId: { in: companyIds }, ...(createdAt ? { createdAt } : {}), ...extra },
    orderBy: { createdAt: "desc" },
    select: TICKET_SELECT,
  });
}

// ---------------------------------------------------------------------------
// Tickets by property, requester, department, category, application or IT person
// ---------------------------------------------------------------------------

const GROUPS: Record<string, { label: string; key: (ticket: ReportTicket) => string }> = {
  property: { label: "Property", key: (ticket) => ticket.company.name },
  requester: { label: "Requester", key: (ticket) => fullName(ticket.requester) },
  department: { label: "Department", key: (ticket) => ticket.requester.department?.name ?? "No department" },
  category: { label: "Category", key: (ticket) => ticket.category.name },
  application: { label: "Application", key: (ticket) => ticket.application?.name ?? "No application" },
  assignee: { label: "IT person", key: (ticket) => (ticket.assignee ? fullName(ticket.assignee.person) : "Not assigned") },
};

const ticketsBy: ReportDefinition = {
  key: "tickets-by",
  name: "Tickets by Property, Person or Category",
  category: CATEGORY,
  description: "How many tickets, how many still open, and the average time to acknowledge and to complete, grouped the way you pick.",
  permission: "tickets.view",
  rangeInRun: "Raised",
  filters: async (user) => [
    {
      key: "group",
      label: "Group by",
      emptyLabel: "Property",
      options: Object.entries(GROUPS)
        .filter(([key]) => key !== "property")
        .map(([value, group]) => ({ value, label: group.label })),
    },
    ...(await propertyFilter(user)),
  ],
  run: async (user, filters) => {
    const group = GROUPS[filters?.group ?? ""] ?? GROUPS.property!;
    const tickets = await ticketsRaised(user, filters);
    const groups = new Map<string, ReportTicket[]>();
    for (const ticket of tickets) {
      const key = group.key(ticket);
      groups.set(key, [...(groups.get(key) ?? []), ticket]);
    }
    const rows = [...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([name, list]) => [
        name,
        String(list.length),
        String(list.filter((ticket) => isOpen(ticket.status)).length),
        String(list.filter((ticket) => ticket.status === "COMPLETED").length),
        String(list.filter((ticket) => ticket.status === "CANCELLED").length),
        String(list.filter((ticket) => ticket.reopenCount > 0).length),
        average(list.map((ticket) => seconds(ticket.createdAt, ticket.acknowledgedAt))),
        average(list.map((ticket) => seconds(ticket.createdAt, ticket.firstCompletedAt))),
        average(list.filter((ticket) => ticket.holdSeconds > 0).map((ticket) => ticket.holdSeconds)),
      ]);
    return {
      headers: [group.label, "Tickets", "Open", "Completed", "Cancelled", "Reopened", "Avg to acknowledge", "Avg to complete", "Avg on hold"],
      rows,
    };
  },
};

// ---------------------------------------------------------------------------
// Tickets over time
// ---------------------------------------------------------------------------

type Period = "day" | "week" | "month";

/** The start of the day, week (Monday) or month holding this date, in local time. */
function periodStart(date: Date, period: Period): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), period === "month" ? 1 : date.getDate());
  if (period === "week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  return start;
}

function nextPeriod(date: Date, period: Period): Date {
  const next = new Date(date);
  if (period === "day") next.setDate(next.getDate() + 1);
  else if (period === "week") next.setDate(next.getDate() + 7);
  else next.setMonth(next.getMonth() + 1);
  return next;
}

function periodLabel(start: Date, period: Period): string {
  if (period === "month") return start.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const day = formatDate(start);
  return period === "week" ? `Week of ${day}` : day;
}

const ticketsOverTime: ReportDefinition = {
  key: "tickets-over-time",
  name: "Tickets Over Time",
  category: CATEGORY,
  description: "Tickets raised and completed each day, week or month. With no dates picked, the last 12 periods.",
  permission: "tickets.view",
  rangeInRun: "Period",
  filters: async (user) => [
    { key: "period", label: "Each", emptyLabel: "Week", options: [{ value: "day", label: "Day" }, { value: "month", label: "Month" }] },
    ...(await propertyFilter(user)),
  ],
  run: async (user, filters) => {
    const period: Period = filters?.period === "day" || filters?.period === "month" ? filters.period : "week";
    const picked = range(filters);
    const now = new Date();
    let first = periodStart(picked?.gte ?? now, period);
    if (!picked?.gte) {
      for (let i = 0; i < 11; i += 1) {
        first = periodStart(new Date(first.getTime() - 86400_000), period);
      }
    }
    const end = picked?.lte ?? now;
    const companyIds = await scopedCompanies(user, filters);
    const [raised, completed] = await Promise.all([
      db.ticket.findMany({
        where: { companyId: { in: companyIds }, createdAt: { gte: first, lte: end } },
        select: { createdAt: true, acknowledgedAt: true, firstCompletedAt: true, status: true },
      }),
      db.ticket.findMany({
        where: { companyId: { in: companyIds }, firstCompletedAt: { gte: first, lte: end } },
        select: { createdAt: true, firstCompletedAt: true },
      }),
    ]);
    const rows: string[][] = [];
    for (let start = first; start <= end; start = nextPeriod(start, period)) {
      const stop = nextPeriod(start, period);
      const inPeriod = raised.filter((ticket) => ticket.createdAt >= start && ticket.createdAt < stop);
      const done = completed.filter((ticket) => ticket.firstCompletedAt! >= start && ticket.firstCompletedAt! < stop);
      rows.push([
        periodLabel(start, period),
        String(inPeriod.length),
        String(done.length),
        String(inPeriod.filter((ticket) => isOpen(ticket.status)).length),
        average(inPeriod.map((ticket) => seconds(ticket.createdAt, ticket.acknowledgedAt))),
        average(done.map((ticket) => seconds(ticket.createdAt, ticket.firstCompletedAt))),
      ]);
    }
    return {
      headers: ["Period", "Raised", "Completed", "Raised and still open", "Avg to acknowledge", "Avg to complete"],
      rows: rows.reverse(),
    };
  },
};

// ---------------------------------------------------------------------------
// Open tickets and their age
// ---------------------------------------------------------------------------

const openTickets: ReportDefinition = {
  key: "open-tickets",
  name: "Open Tickets and Their Age",
  category: CATEGORY,
  description: "Every ticket not yet completed or cancelled, oldest first.",
  permission: "tickets.view",
  searchPlaceholder: "Ticket, title, requester or IT person",
  dateColumn: "Raised",
  filters: propertyFilter,
  run: async (user, filters) => {
    const tickets = await ticketsRaised(user, { ...filters, from: undefined, to: undefined }, { status: { in: OPEN_STATUSES } });
    const now = Date.now();
    const rows = [...tickets]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((ticket) => [
        ticket.number,
        ticket.company.name,
        ticket.title,
        fullName(ticket.requester),
        STATUS_LABELS[ticket.status],
        ticket.assignee ? fullName(ticket.assignee.person) : "Not assigned",
        formatDate(ticket.createdAt),
        formatDuration((now - ticket.createdAt.getTime()) / 1000),
      ]);
    return { headers: ["Ticket", "Property", "Title", "Requester", "Status", "Assigned to", "Raised", "Age"], rows };
  },
};

// ---------------------------------------------------------------------------
// Repeat requesters, and repeat assets and applications
// ---------------------------------------------------------------------------

function recentTitles(list: ReportTicket[]): string {
  return list
    .slice(0, 3)
    .map((ticket) => `${ticket.number} ${ticket.title}`)
    .join("; ");
}

const repeatRequesters: ReportDefinition = {
  key: "repeat-requesters",
  name: "Repeat Requesters",
  category: CATEGORY,
  description: "People who raised more than one ticket in the dates picked, most first.",
  permission: "tickets.view",
  rangeInRun: "Raised",
  searchPlaceholder: "Name, department or ticket",
  filters: propertyFilter,
  run: async (user, filters) => {
    const tickets = await ticketsRaised(user, filters);
    const byPerson = new Map<string, ReportTicket[]>();
    for (const ticket of tickets) byPerson.set(ticket.requester.id, [...(byPerson.get(ticket.requester.id) ?? []), ticket]);
    const rows = [...byPerson.values()]
      .filter((list) => list.length > 1)
      .sort((a, b) => b.length - a.length)
      .map((list) => {
        const latest = list[0]!;
        return [
          fullName(latest.requester),
          latest.requester.department?.name ?? "None",
          [...new Set(list.map((ticket) => ticket.company.name))].join(", "),
          String(list.length),
          String(list.filter((ticket) => isOpen(ticket.status)).length),
          formatDate(latest.createdAt),
          recentTitles(list),
        ];
      });
    return { headers: ["Requester", "Department", "Property", "Tickets", "Open", "Last ticket", "Latest tickets"], rows };
  },
};

const repeatItems: ReportDefinition = {
  key: "repeat-assets-applications",
  name: "Repeat Assets and Applications",
  category: CATEGORY,
  description: "Devices and systems with more than one ticket in the dates picked, most first.",
  permission: "tickets.view",
  rangeInRun: "Raised",
  searchPlaceholder: "Asset, application or ticket",
  filters: propertyFilter,
  run: async (user, filters) => {
    const tickets = await ticketsRaised(user, filters, { OR: [{ assetId: { not: null } }, { applicationId: { not: null } }] });
    const items = new Map<string, { name: string; kind: string; list: ReportTicket[] }>();
    for (const ticket of tickets) {
      if (ticket.asset && ticket.assetId) {
        const key = `asset:${ticket.assetId}`;
        const name = ticket.asset.assetTag ? `${ticket.asset.assetTag} ${ticket.asset.name}` : ticket.asset.name;
        const entry = items.get(key) ?? { name, kind: "Asset", list: [] };
        entry.list.push(ticket);
        items.set(key, entry);
      }
      if (ticket.application && ticket.applicationId) {
        const key = `app:${ticket.applicationId}`;
        const entry = items.get(key) ?? { name: ticket.application.name, kind: "Application", list: [] };
        entry.list.push(ticket);
        items.set(key, entry);
      }
    }
    const rows = [...items.values()]
      .filter((item) => item.list.length > 1)
      .sort((a, b) => b.list.length - a.list.length)
      .map((item) => [
        item.name,
        item.kind,
        [...new Set(item.list.map((ticket) => ticket.company.name))].join(", "),
        String(item.list.length),
        String(new Set(item.list.map((ticket) => ticket.requester.id)).size),
        formatDate(item.list[0]!.createdAt),
        recentTitles(item.list),
      ]);
    return { headers: ["Asset or application", "Kind", "Property", "Tickets", "Different people", "Last ticket", "Latest tickets"], rows };
  },
};

// ---------------------------------------------------------------------------
// Reopened tickets
// ---------------------------------------------------------------------------

const reopenedTickets: ReportDefinition = {
  key: "reopened-tickets",
  name: "Reopened Tickets",
  category: CATEGORY,
  description: "Tickets reopened after they were completed, with the latest reason.",
  permission: "tickets.view",
  searchPlaceholder: "Ticket, title, requester or reason",
  dateColumn: "Last reopened",
  filters: propertyFilter,
  run: async (user, filters) => {
    const companyIds = await scopedCompanies(user, filters);
    const tickets = await db.ticket.findMany({
      where: { companyId: { in: companyIds }, reopenCount: { gt: 0 } },
      select: {
        ...TICKET_SELECT,
        events: { where: { type: "REOPENED" }, orderBy: { createdAt: "desc" }, take: 1, select: { createdAt: true, note: true } },
      },
    });
    const rows = tickets
      .map((ticket) => ({ ticket, last: ticket.events[0] }))
      .sort((a, b) => (b.last?.createdAt.getTime() ?? 0) - (a.last?.createdAt.getTime() ?? 0))
      .map(({ ticket, last }) => [
        ticket.number,
        ticket.company.name,
        ticket.title,
        fullName(ticket.requester),
        String(ticket.reopenCount),
        last?.note ?? "None",
        last ? formatDate(last.createdAt) : "None",
        STATUS_LABELS[ticket.status],
        ticket.assignee ? fullName(ticket.assignee.person) : "Not assigned",
      ]);
    return {
      headers: ["Ticket", "Property", "Title", "Requester", "Times reopened", "Latest reason", "Last reopened", "Status", "With"],
      rows,
    };
  },
};

export const TICKET_REPORTS: ReportDefinition[] = [ticketsBy, ticketsOverTime, openTickets, repeatRequesters, repeatItems, reopenedTickets];
