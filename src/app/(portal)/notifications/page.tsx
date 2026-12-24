import { deliveryProblem, eventCodesFor, eventLabel } from "@/modules/notifications/wording";
import { coversCompany, isGlobal } from "@/shared/auth/scope";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { getEmailChrome } from "@/modules/notifications/service";
import { NameList } from "@/shared/ui/name-list";
import { LiveSearch } from "@/shared/ui/live-search";
import { PageHeader, StatCard, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge } from "@/shared/ui/badge";
import { CompanyPill } from "@/shared/ui/filter-pill";
import { enumLabel, formatDateTime } from "@/shared/utils";
import { NotificationRowActions, TemplateDialog, ClearFailedButton } from "./notification-ui";
import type { Prisma, NotificationStatus } from "@prisma/client";

export const metadata = { title: "Notifications" };
export const dynamic = "force-dynamic";

const STATUSES: NotificationStatus[] = ["QUEUED", "SENDING", "DELIVERED", "FAILED", "CANCELLED", "EXPIRED"];

/** Notification monitoring and templates (SDS Doc 14 Ch8). */
export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const { user } = await requirePermission("notifications.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 10;
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("notifications.manage");
  const canEditTemplates = canManage && isGlobalAdmin;
  const companyScope = isGlobalAdmin ? {} : { OR: [{ companyId: { in: user.companyIds } }, { companyId: null }] };

  const where: Prisma.NotificationWhereInput = {
    ...companyScope,
    ...(params.status && STATUSES.includes(params.status as NotificationStatus)
      ? { status: params.status as NotificationStatus }
      : {}),
    ...(q
      ? {
          OR: [
            { subject: { contains: q, mode: "insensitive" } },
            ...eventCodesFor(q).map((code) => ({ eventType: { contains: code, mode: "insensitive" as const } })),
            { recipients: { some: { email: { contains: q, mode: "insensitive" } } } },
          ],
        }
      : {}),
  };

  // The same chrome delivery uses, so the preview is faithful. The logo depends
  // on the company an email is about; the viewer's own stands in for it.
  const emailChrome = await getEmailChrome(user.companyId);
  // Loaded from wherever this page is open; an email carries the full address.
  if (emailChrome.logoUrl) {
    const { pathname, search } = new URL(emailChrome.logoUrl);
    emailChrome.logoUrl = pathname + search;
  }
  const [rows, total, statusCounts, templates] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { recipients: true },
    }),
    db.notification.count({ where }),
    db.notification.groupBy({ by: ["status"], _count: true }),
    db.notificationTemplate.findMany({
      where: { isActive: true },
      orderBy: { key: "asc" },
    }),
  ]);
  const counts = Object.fromEntries(statusCounts.map((entry) => [entry.status, entry._count]));
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div>
      <PageHeader
        title="Notifications"
        description="Emails Axivo sends: the queue, the history and the templates."
        actions={
          canManage && (counts.FAILED ?? 0) > 0 ? <ClearFailedButton /> : undefined
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Queued" value={counts.QUEUED ?? 0} tone="info" />
        <StatCard label="Delivered" value={counts.DELIVERED ?? 0} tone="success" />
        <StatCard label="Failed" value={counts.FAILED ?? 0} tone={(counts.FAILED ?? 0) > 0 ? "destructive" : "default"} />
        <StatCard label="Cancelled / expired" value={(counts.CANCELLED ?? 0) + (counts.EXPIRED ?? 0)} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
          <CompanyPill href={`/notifications${q ? `?q=${encodeURIComponent(q)}` : ""}`} label="All statuses" active={!params.status} />
          {STATUSES.map((status) => (
            <CompanyPill
              key={status}
              href={`/notifications?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
              label={status.charAt(0) + status.slice(1).toLowerCase()}
              active={params.status === status}
            />
          ))}
        </nav>
        <LiveSearch placeholder="Search subject, event, recipient" className="w-full sm:w-72" />
      </div>

      {rows.length === 0 ? (
        <EmptyState noMatch={q || params.status ? { what: "emails", clearHref: "/notifications" } : null} title="No emails yet" description="Emails generated by workflows and reminders appear here with delivery status." />
      ) : (
        <>
          <Table pinLast>
            <THead>
              <TR>
                <TH>Subject</TH><TH>Event</TH><TH>Recipients</TH><TH>Attempts</TH><TH>Created</TH><TH>Status</TH>
                {canManage ? <TH className="text-right">Actions</TH> : null}
              </TR>
            </THead>
            <TBody>
              {rows.map((notification) => (
                <TR key={notification.id}>
                  <TD className="max-w-72">
                    <span className="block truncate font-medium">{notification.subject}</span>
                    {notification.lastError ? (
                      <span className="block text-xs text-danger" title={notification.lastError}>{deliveryProblem(notification.lastError)}</span>
                    ) : null}
                  </TD>
                  <TD className="text-xs">{eventLabel(notification.eventType)}</TD>
                  <TD className="max-w-72 text-xs">
                    <NameList title="Also sent to" items={notification.recipients.map((recipient) => recipient.email)} />
                  </TD>
                  <TD>{notification.attempts}</TD>
                  <TD className="whitespace-nowrap text-xs">{formatDateTime(notification.createdAt)}</TD>
                  <TD><StatusBadge status={notification.status} /></TD>
                  {canManage ? (
                    <TD className="text-right">
                      {coversCompany(user, notification.companyId) ? (
                        <NotificationRowActions notificationId={notification.id} status={notification.status} />
                      ) : null}
                    </TD>
                  ) : null}
                </TR>
              ))}
            </TBody>
          </Table>
          <Pagination
            page={page}
            pageCount={pageCount}
            total={total}
            buildHref={(p) => {
              const search = new URLSearchParams();
              if (q) search.set("q", q);
              if (params.status) search.set("status", params.status);
              search.set("page", String(p));
              return `/notifications?${search.toString()}`;
            }}
          />
        </>
      )}

      <section aria-label="Notification templates" className="mt-8">
        <h2 className="text-base font-semibold">Templates</h2>
        <p className="mb-3 mt-1 text-sm text-muted-foreground">
          Every property uses these{canManage && !canEditTemplates ? ", so only someone who covers every property can change them" : ""}.
        </p>
        <Table pinLast>
          <THead>
            <TR>
              <TH>Name</TH><TH>Type</TH><TH>Subject</TH><TH>Version</TH>
              {canEditTemplates ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {templates.map((template) => (
              <TR key={template.id}>
                <TD className="font-medium">{template.name}</TD>
                <TD className="text-xs">{enumLabel(template.type)}</TD>
                <TD className="max-w-72 truncate text-xs">{template.subject}</TD>
                <TD>v{template.version}</TD>
                {canEditTemplates ? (
                  <TD className="text-right">
                    <TemplateDialog
                      template={{
                        key: template.key,
                        name: template.name,
                        type: template.type,
                        subject: template.subject,
                        body: template.body,
                        variables: (template.variables as string[] | null) ?? [],
                      }}
                      chrome={emailChrome}
                    />
                  </TD>
                ) : null}
              </TR>
            ))}
          </TBody>
        </Table>
      </section>
    </div>
  );
}
