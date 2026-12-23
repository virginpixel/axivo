import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { companyWhere, coversCompany, isGlobal } from "@/shared/auth/scope";
import { isUsableAt, usableAt } from "@/shared/auth/sharing";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { getLicenseAvailability } from "@/modules/licenses/service";
import { deleteSharedAccountAction } from "@/modules/licenses/actions";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { DeleteButton } from "@/shared/ui/delete-button";
import { LiveSearch } from "@/shared/ui/live-search";
import { fullName } from "@/shared/utils";
import { AddLicenseAssignmentDialog } from "../../people/[id]/person-quick-add";
import { LicenseTabs } from "../license-tabs";
import { SharedAccountDialog } from "./shared-account-dialogs";

export const metadata = { title: "Shared accounts" };
export const dynamic = "force-dynamic";

/** Mailboxes and sign-ins several people use, and the licenses they hold (SDS Doc 10 Ch4). */
export default async function SharedAccountsPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string }> }) {
  const { user } = await requirePermission("licenses.view");
  const params = await searchParams;
  const q = params.q?.trim() ?? "";
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const canManage = user.permissions.has("licenses.manage");
  const canAssign = user.permissions.has("licenses.assignments.manage");
  const scope = companyWhere(user);
  const text = { contains: q, mode: "insensitive" as const };
  const where: Prisma.SharedAccountWhereInput = {
    deletedAt: null,
    ...scope,
    ...(q
      ? {
          OR: [
            { name: text },
            { email: text },
            { company: { name: text } },
            { department: { name: text } },
            // Every word has to be somewhere in the name.
            { responsible: { AND: q.split(/\s+/).map((word) => ({ OR: [
              { firstName: { contains: word, mode: "insensitive" as const } },
              { lastName: { contains: word, mode: "insensitive" as const } },
            ] })) } },
          ],
        }
      : {}),
  };

  const [accounts, total, companies, departments, people, licenses] = await Promise.all([
    db.sharedAccount.findMany({
      where,
      orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        company: { select: { name: true } },
        department: { select: { name: true } },
        responsible: { select: { id: true, firstName: true, lastName: true, isActive: true, companyId: true } },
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
      ? db.person.findMany({
          where: { deletedAt: null, isActive: true, ...scope },
          orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
          select: { id: true, firstName: true, lastName: true, company: { select: { name: true } } },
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
  const free = (
    await Promise.all(licenses.map(async (license) => ({ license, available: (await getLicenseAvailability(license.id)).available })))
  ).filter((entry) => entry.available > 0);
  const peopleOptions = people.map((person) => ({ id: person.id, name: fullName(person), hint: person.company.name }));

  return (
    <div>
      <PageHeader
        title="Licenses"
        description="Mailboxes and sign-ins several people use, and the licenses they hold."
        actions={canManage ? <SharedAccountDialog companies={companies} departments={departments} people={peopleOptions} /> : undefined}
      />
      <LicenseTabs active="shared-accounts" />
      <div className="mb-4">
        <LiveSearch placeholder="Search shared accounts" />
      </div>

      {accounts.length === 0 ? (
        <EmptyState
          title={q ? "No shared accounts match" : "No shared accounts"}
          description={q ? "Try another search." : "Add a team mailbox or shared sign-in so it can hold a license of its own."}
        />
      ) : (
        <Table>
          <THead>
            <TR>
              <TH>Account</TH>
              <TH>Company</TH>
              <TH>Responsible person</TH>
              <TH>Licenses</TH>
              <TH>Status</TH>
              {canManage || canAssign ? <TH className="text-right">Actions</TH> : null}
            </TR>
          </THead>
          <TBody>
            {accounts.map((account) => {
              const name = fullName(account.responsible);
              // The person responsible now stays pickable even when they left
              // or are from a property this user does not cover.
              const options = peopleOptions.some((option) => option.id === account.responsibleId)
                ? peopleOptions
                : [{ id: account.responsibleId, name }, ...peopleOptions];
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
                    {user.permissions.has("people.view") && coversCompany(user, account.responsible.companyId) ? (
                      <Link href={`/people/${account.responsible.id}`} className="hover:underline">{name}</Link>
                    ) : (
                      name
                    )}
                    {account.responsible.isActive ? null : (
                      <Badge variant="warning" className="ml-2">No longer here</Badge>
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
                  <TD><StatusBadge status={account.isActive ? "ACTIVE" : "INACTIVE"} /></TD>
                  {canManage || canAssign ? (
                    <TD>
                      <div className="flex items-center justify-end gap-1">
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
                        {canManage ? (
                          <>
                            <SharedAccountDialog
                              companies={companies.some((company) => company.id === account.companyId)
                                ? companies
                                : [{ id: account.companyId, name: account.company.name }, ...companies]}
                              departments={departments}
                              people={options}
                              account={{
                                id: account.id,
                                companyId: account.companyId,
                                departmentId: account.departmentId,
                                responsibleId: account.responsibleId,
                                name: account.name,
                                email: account.email,
                                isActive: account.isActive,
                              }}
                            />
                            <DeleteButton
                              action={deleteSharedAccountAction}
                              id={account.id}
                              entityLabel={account.name}
                              message="This removes the shared account from the list. One that still holds a license cannot be deleted."
                              successMessage="Shared account deleted."
                            />
                          </>
                        ) : null}
                      </div>
                    </TD>
                  ) : null}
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
          search.set("page", String(next));
          return `/licenses/shared-accounts?${search.toString()}`;
        }}
      />
    </div>
  );
}
