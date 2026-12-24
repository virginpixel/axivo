import { isGlobal } from "@/shared/auth/scope";
import Link from "next/link";
import { db } from "@/shared/db";
import { requirePermission } from "@/shared/auth/guard";
import { StatCard } from "@/shared/ui/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { StatusBadge } from "@/shared/ui/badge";
import { AutoRefresh } from "@/shared/ui/auto-refresh";
import { formatDateTime } from "@/shared/utils";
import { StatusDonut, TicketTrend } from "./dashboard-charts";
import { ticketDashboard } from "@/modules/reports/ticket-dashboard";
import { ticketCompanyIds } from "@/modules/tickets/service";
import { OPEN_STATUSES } from "@/modules/tickets/labels";

export const metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

const label = (value: string) =>
  value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/** Portal dashboard (SDS Doc 15 Ch4): live KPIs, charts and drill-down links. */
export default async function DashboardPage() {
  const { user } = await requirePermission("reports.view");
  const isGlobalAdmin = isGlobal(user);
  const companyFilter = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };

  const [
    pendingApprovals,
    pendingImplementations,
    correctionsPending,
    completedRequests,
    totalPeople,
    totalAssets,
    expiringContracts,
    recentRequests,
    assetsByStatus,
    requestsByStatus,
    categoryCounts,
    categories,
  ] = await Promise.all([
    db.requestItem.count({ where: { status: "PENDING_APPROVAL", request: { ...companyFilter, deletedAt: null } } }),
    db.requestItem.count({ where: { status: "IMPLEMENTATION_PENDING", request: { ...companyFilter, deletedAt: null } } }),
    db.requestItem.count({ where: { status: "CORRECTION_REQUESTED", request: { ...companyFilter, deletedAt: null } } }),
    db.request.count({ where: { ...companyFilter, deletedAt: null, status: "COMPLETED" } }),
    db.person.count({ where: { ...companyFilter, deletedAt: null, isActive: true } }),
    db.asset.count({ where: { ...companyFilter, deletedAt: null } }),
    db.contract.count({
      where: {
        ...companyFilter,
        deletedAt: null,
        status: { in: ["ACTIVE", "EXPIRING"] },
        endDate: { lte: new Date(Date.now() + 60 * 86_400_000), gte: new Date() },
      },
    }),
    db.request.findMany({
      where: { ...companyFilter, deletedAt: null },
      orderBy: { submittedAt: "desc" },
      take: 8,
      include: { items: { select: { id: true } } },
    }),
    db.asset.groupBy({ by: ["status"], where: { ...companyFilter, deletedAt: null }, _count: true }),
    db.request.groupBy({ by: ["status"], where: { ...companyFilter, deletedAt: null }, _count: true }),
    db.asset.groupBy({ by: ["categoryId"], where: { ...companyFilter, deletedAt: null }, _count: true }),
    db.assetCategory.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true },
    }),
  ]);

  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const categoryList = categoryCounts
    .map((entry) => ({ name: categoryNames.get(entry.categoryId) ?? "Unknown", count: entry._count }))
    .sort((a, b) => b.count - a.count);

  // Tickets waiting on this person: new ones in the properties they cover that
  // nobody has picked up, plus open ones assigned to them (Doc 26).
  let ticketQueue: (typeof queues)[number] | null = null;
  let tickets: Awaited<ReturnType<typeof ticketDashboard>> | null = null;
  if (user.permissions.has("tickets.view")) {
    const companyIds = await ticketCompanyIds(user);
    tickets = await ticketDashboard(companyIds);
    const [newTickets, myTickets] = await Promise.all([
      db.ticket.count({ where: { companyId: { in: companyIds }, status: "NEW" } }),
      db.ticket.count({ where: { assigneeUserId: user.userId, status: { in: OPEN_STATUSES } } }),
    ]);
    ticketQueue = {
      count: newTickets + myTickets,
      label: "Tickets",
      hint: `${newTickets} new, ${myTickets} assigned to you`,
      href: newTickets > 0 || myTickets === 0 ? "/tickets?view=new" : "/tickets?view=mine",
      action: "Open",
    };
  }

  const queues = [
    { count: pendingApprovals, label: "Approvals", hint: "Requests awaiting your decision", href: "/requests?status=PENDING_APPROVAL", action: "Review" },
    { count: pendingImplementations, label: "Implementations", hint: "Approved items awaiting IT", href: "/requests?status=IMPLEMENTATION_PENDING", action: "Open" },
    { count: correctionsPending, label: "Corrections", hint: "Items sent back for changes", href: "/requests?status=CORRECTION_REQUESTED", action: "View" },
  ];

  return (
    <div>
      <AutoRefresh />
      <h1 className="sr-only">Dashboard</h1>

      <section className="mb-6 mt-2">
        <div className="flex items-baseline gap-3">
          <h2 className="font-display text-2xl">Waiting on you</h2>
          <Link href="/requests" className="text-sm font-medium text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
            Open the queue
          </Link>
        </div>
        <div className={`mt-4 grid gap-4 ${ticketQueue ? "sm:grid-cols-2 xl:grid-cols-4" : "sm:grid-cols-3"}`}>
          {(ticketQueue ? [ticketQueue, ...queues] : queues).map((queue) => (
            <div key={queue.label} className="flex flex-col gap-3 rounded-2xl border bg-card p-5">
              <div className="flex items-center gap-3">
                <span className="font-display text-4xl leading-none text-link">{queue.count}</span>
                <span className="text-sm font-medium leading-tight">{queue.label}</span>
              </div>
              <p className="min-h-[2.5rem] text-sm text-muted-foreground">{queue.hint}</p>
              <Link
                href={queue.href}
                className="self-start rounded-full border border-input px-4 py-1.5 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {queue.action}
              </Link>
            </div>
          ))}
        </div>
      </section>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Link href="/requests?status=COMPLETED">
          <StatCard label="Completed requests" value={completedRequests} tone="success" />
        </Link>
        <Link href="/people">
          <StatCard label="Active employees" value={totalPeople} />
        </Link>
        <Link href="/assets">
          <StatCard label="Assets" value={totalAssets} />
        </Link>
        <Link href="/contracts">
          <StatCard label="Contracts expiring ≤60d" value={expiringContracts} tone={expiringContracts > 0 ? "warning" : "default"} />
        </Link>
      </div>

      {tickets ? (
        <Card className="mt-6">
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle>Tickets</CardTitle>
            <Link href="/reports?report=tickets-by" className="text-xs font-medium text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
              Ticket reports
            </Link>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 self-start">
              {[
                { label: "Open now", value: tickets.open, href: "/tickets?view=open" },
                { label: "New today", value: tickets.newToday, href: "/tickets?view=new" },
                { label: "Completed this week", value: tickets.completedThisWeek, href: "/reports?report=tickets-over-time" },
                { label: "Avg to acknowledge", value: tickets.avgAcknowledge, hint: "Last 30 days" },
                { label: "Avg to complete", value: tickets.avgComplete, hint: "Last 30 days" },
              ].map((stat) => (
                <div key={stat.label}>
                  <dt className="label-caps text-muted-foreground">{stat.label}</dt>
                  <dd className="mt-1 font-display text-3xl tabular-nums leading-none">
                    {stat.href ? <Link href={stat.href} className="hover:text-link">{stat.value}</Link> : stat.value}
                  </dd>
                  {stat.hint ? <dd className="mt-1 text-xs text-muted-foreground">{stat.hint}</dd> : null}
                </div>
              ))}
            </dl>
            <TicketTrend data={tickets.trend} />
          </CardContent>
        </Card>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Assets by status</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusDonut
              ariaLabel="Assets by status"
              totalLabel="assets"
              data={assetsByStatus.map((entry) => ({ name: label(entry.status), value: entry._count }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Requests by status</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusDonut
              ariaLabel="Requests by status"
              totalLabel="requests"
              data={requestsByStatus.map((entry) => ({ name: label(entry.status), value: entry._count }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Asset categories</CardTitle>
          </CardHeader>
          <CardContent>
            <StatusDonut
              ariaLabel="Assets by category"
              totalLabel="assets"
              data={categoryList.slice(0, 6).map((entry) => ({ name: entry.name, value: entry.count }))}
            />
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <CardTitle>Recent requests</CardTitle>
          <Link href="/requests" className="text-xs font-medium text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
            View all
          </Link>
        </CardHeader>
        <CardContent>
          {recentRequests.length === 0 ? (
            <p className="text-sm text-muted-foreground">No requests submitted yet.</p>
          ) : (
            <ul className="divide-y">
              {recentRequests.map((request) => (
                <li key={request.id} className="flex items-center gap-4 py-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                    {request.requestedForName
                      .split(" ")
                      .map((part) => part.charAt(0))
                      .slice(0, 2)
                      .join("")
                      .toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <Link href={`/requests/${request.id}`} className="font-register text-sm text-foreground hover:underline">
                      {request.requestNumber}
                    </Link>
                    <p className="truncate text-xs text-muted-foreground">
                      For {request.requestedForName} · {request.items.length} {request.items.length === 1 ? "item" : "items"} ·{" "}
                      {formatDateTime(request.submittedAt)}
                    </p>
                  </div>
                  <StatusBadge status={request.status} />
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
