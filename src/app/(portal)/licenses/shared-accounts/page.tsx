import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { companyWhere, coversCompany, isGlobal } from "@/shared/auth/scope";
import { isUsableAt, usableAt } from "@/shared/auth/sharing";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { getLicenseAvailability } from "@/modules/licenses/service";
import { daysOnHold, HOLD_REVIEW_DAYS } from "@/modules/licenses/shared-accounts";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { Badge } from "@/shared/ui/badge";
import { LiveSearch } from "@/shared/ui/live-search";
import { QuerySelect } from "@/shared/ui/query-select";
import { formatDate, formatDateTime, fullName } from "@/shared/utils";
import { AddLicenseAssignmentDialog } from "../../people/[id]/person-quick-add";
import { LicenseTabs } from "../license-tabs";
import { GiveAccountButton, NewSharedAccountButton, SharedAccountMenu } from "./shared-account-dialogs";

export const metadata = { title: "Shared accounts" };
export const dynamic = "force-dynamic";

const SHOW: { value: string; label: string; where: Prisma.SharedAccountWhereInput }[] = [
  { value: "", label: "All open accounts", where: { isActive: true } },
  { value: "hold", label: "On hold", where: { isActive: true, heldSince: { not: null } } },
  { value: "unlisted", label: "No users listed", where: { isActive: true, heldSince: null, users: { none: { endedAt: null } } } },
  { value: "closed", label: "Closed or given", where: { isActive: false } },
];

/** Mailboxes and sign-ins several people use, and those kept for a replacement (SDS Doc 10 Ch4). */
export default async function SharedAccountsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; show?: string }> }) {
  const { user } = await requirePermission("licenses.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const show = SHOW.find((option) => option.value === params.show) ?? SHOW[0]!;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const canManage = user.permissions.has("licenses.manage");
  const canAssign = user.permissions.has("licenses.assignments.manage");
  const canOpenPeople = user.permissions.has("people.view");
  const scope = companyWhere(user);
  const text = { contains: q, mode: "insensitive" as const };
  // Every word has to be somewhere in the name.
  const named = {
    AND: q.split(/\s+/).map((word) => ({
      OR: [
        { firstName: { contains: word, mode: "insensitive" as const } },
        { lastName: { contains: word, mode: "insensitive" as const } },
      ],
    })),
  };
  const where: Prisma.SharedAccountWhereInput = {
    deletedAt: null,
    ...show.where,
    ...scope,
    ...(q
      ? {
          OR: [
            { name: text },
            { email: text },
            { company: { name: text } },
            { department: { name: text } },
            { AND: [{ users: { some: { endedAt: null, person: named } } }] },
            { givenTo: named },
          ],
        }
      : {}),
  };
  const personName = { select: { id: true, firstName: true, lastName: true, isActive: true, companyId: true } };

  const [accounts, total, companies, departments, positions, people, licenses] = await Promise.all([
    db.sharedAccount.findMany({
      where,
      // The longest on hold first, when that is what is asked for.
      orderBy: show.value === "hold" ? [{ heldSince: "asc" }] : [{ company: { name: "asc" } }, { name: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        company: { select: { name: true } },
        department: { select: { name: true } },
        heldFrom: personName,
        heldPosition: { select: { name: true } },
        givenTo: personName,
        users: { orderBy: { startedAt: "asc" }, include: { person: personName } },
        licenseAssignments: {
          where: { deletedAt: null, status: { in: ["PENDING", "ACTIVE", "SUSPENDED"] } },
          include: { license: { select: { id: true, name: true } } },
          orderBy: { assignedAt: "asc" },
        },
      },
    }),
    db.sharedAccount.count({ where }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobal(user) ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    canManage
      ? db.department.findMany({
          where: { deletedAt: null, isActive: true, ...scope },
          orderBy: { name: "asc" },
          select: { id: true, name: true, companyId: true },
        })
      : [],
    canManage
      ? db.position.findMany({
          where: { deletedAt: null, isActive: true, ...scope },
          orderBy: { name: "asc" },
          select: { id: true, name: true, companyId: true },
        })
      : [],
    canManage || canAssign
      ? db.person.findMany({
          where: { deletedAt: null, isActive: true, ...scope },
          orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
          select: { id: true, firstName: true, lastName: true, email: true, company: { select: { name: true } } },
        })
      : [],
    canAssign
      ? db.license.findMany({
          where: { deletedAt: null, isActive: true, status: "ACTIVE", ...(isGlobal(user) ? {} : usableAt(user.companyIds)) },
          orderBy: { name: "asc" },
          include: { usedAt: { select: { companyId: true } } },
        })
      : [],
  ]);
  const [events, availability] = await Promise.all([
    db.auditEvent.findMany({
      where: { targetType: "shared_account", targetId: { in: accounts.map((account) => account.id) } },
      orderBy: { occurredAt: "desc" },
      select: { id: true, targetId: true, action: true, actorLabel: true, occurredAt: true },
    }),
    Promise.all(licenses.map(async (license) => ({ license, available: (await getLicenseAvailability(license.id)).available }))),
  ]);
  const free = availability.filter((entry) => entry.available > 0);
  const peopleOptions = people.map((person) => ({ id: person.id, name: fullName(person), hint: person.company.name, email: person.email }));
  const options = { companies, departments, positions, people: peopleOptions };

  const PersonName = ({ person }: { person: { id: string; firstName: string; lastName: string; companyId: string } }) =>
    canOpenPeople && coversCompany(user, person.companyId) ? (
      <Link href={`/people/${person.id}`} className="hover:underline">{fullName(person)}</Link>
    ) : (
      <>{fullName(person)}</>
    );

  return (
    <div>
      <PageHeader
        title="Licenses"
        description="Mailboxes and sign-ins several people use, and those kept for a replacement."
        actions={canManage ? <NewSharedAccountButton options={options} /> : undefined}
      />
      <LicenseTabs active="shared-accounts" user={user} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <LiveSearch placeholder="Search shared accounts" />
        <QuerySelect
          param="show"
          label="Show"
          className="w-52"
          options={SHOW.map(({ value, label }) => ({ value, label }))}
        />
      </div>

      {accounts.length === 0 ? (
        <EmptyState
          title={q || show.value ? "No shared accounts match" : "No shared accounts"}
          description={q || show.value ? "Try another search or list." : "Add a team mailbox or shared sign-in so it can hold a license of its own."}
        />
      ) : (
        <Table className="max-xl:[&_td]:px-3 max-xl:[&_th]:px-3">
          <THead>
            <TR>
              <TH>Account</TH>
              <TH>Company</TH>
              <TH>Used by</TH>
              <TH>Licenses</TH>
              <TH>Status</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {accounts.map((account) => {
              const current = account.users.filter((row) => !row.endedAt);
              const held = account.heldSince ? daysOnHold(account.heldSince) : null;
              const seats = account.licenseAssignments.map((seat) => seat.license.name);
              return (
                <TR key={account.id}>
                  <TD>
                    <p className="font-medium text-foreground">{account.name}</p>
                    <p className="text-xs text-muted-foreground">{account.email}</p>
                  </TD>
                  <TD>
                    {account.company.name}
                    {account.department ? <p className="text-xs text-muted-foreground">{account.department.name}</p> : null}
                  </TD>
                  <TD>
                    {account.givenTo ? (
                      <>
                        <span className="whitespace-nowrap"><PersonName person={account.givenTo} /></span>
                        <p className="whitespace-nowrap text-xs text-muted-foreground">Since {formatDate(account.givenAt)}</p>
                      </>
                    ) : held !== null ? (
                      <>
                        <span className="text-muted-foreground">Nobody</span>
                        {account.heldFrom || account.heldPosition ? (
                          <p className="text-xs text-muted-foreground">
                            {[
                              // A leaver's own mailbox already carries their name.
                              account.heldFrom && fullName(account.heldFrom) !== account.name ? `Was ${fullName(account.heldFrom)}` : null,
                              account.heldPosition?.name,
                            ].filter(Boolean).join(" · ")}
                          </p>
                        ) : null}
                      </>
                    ) : current.length === 0 ? (
                      <span className="text-muted-foreground">Nobody</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {current.slice(0, 3).map((row) => (
                          <li key={row.id} className="whitespace-nowrap">
                            <PersonName person={row.person} />
                            {row.person.isActive ? null : <Badge variant="warning" className="ml-2">No longer here</Badge>}
                          </li>
                        ))}
                        {current.length > 3 ? (
                          <li
                            className="text-xs text-muted-foreground"
                            title={current.slice(3).map((row) => fullName(row.person)).join(", ")}
                          >
                            and {current.length - 3} more
                          </li>
                        ) : null}
                      </ul>
                    )}
                  </TD>
                  <TD>
                    {account.licenseAssignments.length === 0 ? (
                      <span className="text-muted-foreground">None</span>
                    ) : (
                      <ul className="space-y-0.5">
                        {account.licenseAssignments.map((seat) => (
                          <li key={seat.id}>
                            <Link href={`/licenses/${seat.license.id}`} className="hover:underline">{seat.license.name}</Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </TD>
                  <TD>
                    {account.givenTo ? (
                      <Badge>Given</Badge>
                    ) : !account.isActive ? (
                      <Badge>Closed</Badge>
                    ) : held !== null ? (
                      <>
                        <Badge variant={held >= HOLD_REVIEW_DAYS ? "warning" : "info"}>On hold</Badge>
                        <p className={held >= HOLD_REVIEW_DAYS ? "mt-0.5 text-xs text-warning" : "mt-0.5 text-xs text-muted-foreground"}>
                          {held === 0 ? "Since today" : `${held} day${held === 1 ? "" : "s"}`}
                        </p>
                      </>
                    ) : current.length === 0 ? (
                      <Badge variant="warning">No users listed</Badge>
                    ) : (
                      <Badge variant="success">In use</Badge>
                    )}
                  </TD>
                  <TD>
                    <div className="flex items-center justify-end gap-1">
                      {canAssign && held !== null ? (
                        <GiveAccountButton
                          account={{ id: account.id, name: account.name, email: account.email, companyId: account.companyId, departmentId: account.departmentId, licenses: seats }}
                          people={peopleOptions}
                          canShare={canManage}
                          canChangeEmail={user.permissions.has("people.manage")}
                        />
                      ) : null}
                      {canAssign && account.isActive ? (
                        <AddLicenseAssignmentDialog
                          holder={{ sharedAccountId: account.id }}
                          holderName={account.name}
                          licenses={free
                            .filter(
                              ({ license }) =>
                                isUsableAt(license, account.companyId) &&
                                !account.licenseAssignments.some((seat) => seat.licenseId === license.id),
                            )
                            .map(({ license, available }) => ({ id: license.id, label: license.name, available }))}
                        />
                      ) : null}
                      <SharedAccountMenu
                        canManage={canManage}
                        canClose={canManage && (canAssign || seats.length === 0)}
                        options={{
                          ...options,
                          companies: companies.some((company) => company.id === account.companyId)
                            ? companies
                            : [{ id: account.companyId, name: account.company.name }, ...companies],
                        }}
                        account={{
                          id: account.id,
                          companyId: account.companyId,
                          departmentId: account.departmentId,
                          name: account.name,
                          email: account.email,
                          isActive: account.isActive,
                          users: current.map((row) => ({ id: row.personId, name: fullName(row.person) })),
                          heldSince: account.heldSince?.toISOString().slice(0, 10) ?? null,
                          heldPositionId: account.heldPositionId,
                          licenses: seats,
                          history: {
                            users: account.users.map((row) => ({
                              id: row.id,
                              name: fullName(row.person),
                              from: formatDate(row.startedAt),
                              until: row.endedAt ? formatDate(row.endedAt) : null,
                            })),
                            events: events
                              .filter((event) => event.targetId === account.id)
                              .map((event) => ({ id: event.id, at: formatDateTime(event.occurredAt), action: event.action, by: event.actorLabel })),
                          },
                        }}
                      />
                    </div>
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(total / pageSize))}
        total={total}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (q) search.set("q", q);
          if (show.value) search.set("show", show.value);
          search.set("page", String(next));
          return `/licenses/shared-accounts?${search.toString()}`;
        }}
      />
    </div>
  );
}
