import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import { mayManageShared, servesAny, sharedWithNames } from "@/shared/auth/sharing";
import Link from "next/link";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { publicBaseUrl } from "@/shared/settings/runtime";
import { NameList } from "@/shared/ui/name-list";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { Table, THead, TBody, TR, TH, TD, EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Select } from "@/shared/ui/input";
import { Plus } from "lucide-react";
import { FormRowActions, CopyLinkButton } from "./form-actions-ui";

export const metadata = { title: "Forms" };
export const dynamic = "force-dynamic";

/** The request-type kinds a public form can carry, with friendly labels. */
const FORM_REQUEST_KINDS: { value: string; label: string }[] = [
  { value: "APPLICATION_ACCESS", label: "Application access" },
  { value: "ASSET_REQUEST", label: "Asset request" },
  { value: "ASSET_CHECKOUT", label: "Asset checkout" },
  { value: "ROLE_CHANGE", label: "Role change" },
];

/** Forms list (SDS Doc 22): draft/published/archived with public links. */
export default async function FormsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; company?: string; kind?: string }>;
}) {
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const { user } = await requirePermission("forms.view");
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("forms.manage");
  // The forms that serve a company the user covers: its own, and shared ones.
  const companyScope = isGlobalAdmin ? {} : servesAny(user.companyIds);
  const picked = chosenCompany(user, params.company);
  const companyFilter = picked ? servesAny([picked]) : {};
  const kindFilter =
    params.kind && FORM_REQUEST_KINDS.some((entry) => entry.value === params.kind)
      ? { requestType: { kind: params.kind as never } }
      : {};
  const formWhere = { deletedAt: null, AND: [companyScope, companyFilter], ...kindFilter };

  const [forms, formTotal, companies] = await Promise.all([
    db.form.findMany({
      where: formWhere,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
      include: {
        company: { select: { name: true } },
        companies: { select: { companyId: true, company: { select: { name: true } } } },
        requestType: { select: { name: true, kind: true } },
        workflow: { select: { name: true } },
        currentVersion: { select: { versionNumber: true, publishedAt: true } },
        _count: { select: { requests: true } },
      },
    }),
    db.form.count({ where: formWhere }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const baseUrl = await publicBaseUrl();

  return (
    <div>
      <PageHeader
        title="Forms"
        description={`Public request forms, each with its own workflow. Requesters find them at ${baseUrl}/r.`}
        actions={
          canManage ? (
            <Link href="/forms/builder">
              <Button size="sm">
                <Plus className="h-4 w-4" /> New form
              </Button>
            </Link>
          ) : undefined
        }
      />

      {companies.length > 1 || FORM_REQUEST_KINDS.length > 0 ? (
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          {companies.length > 1 ? (
            <Select name="company" defaultValue={params.company ?? ""} className="w-full sm:w-44" aria-label="Filter by company">
              <option value="">All companies</option>
              {companies.map((company) => (
                <option key={company.id} value={company.id}>{company.name}</option>
              ))}
            </Select>
          ) : null}
          <Select name="kind" defaultValue={params.kind ?? ""} className="w-full sm:w-48" aria-label="Filter by request type">
            <option value="">All request types</option>
            {FORM_REQUEST_KINDS.map((entry) => (
              <option key={entry.value} value={entry.value}>{entry.label}</option>
            ))}
          </Select>
          <button type="submit" className="h-9 rounded-full border border-input bg-card px-4 text-sm font-medium transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground">Filter</button>
        </form>
      ) : null}

      {forms.length === 0 ? (
        <EmptyState
          noMatch={params.company || params.kind ? { what: "forms", clearHref: "/forms" } : null}
          title="No forms yet"
          description="Build a form and publish it to receive requests through its public link."
        />
      ) : (
        <Table pinLast>
          <THead>
            <TR>
              <TH>Form</TH><TH>Company</TH><TH>Request type / workflow</TH><TH>Requests</TH><TH>Status</TH>
              <TH className="text-right">Actions</TH>
            </TR>
          </THead>
          <TBody>
            {forms.map((form) => (
              <TR key={form.id}>
                <TD>
                  <span className="font-medium">{form.name}</span>
                  {form.status === "PUBLISHED" ? (
                    <p className="mt-0.5 flex max-w-72 items-center gap-1 text-xs text-muted-foreground">
                      <span className="truncate">{`${baseUrl}/r/${form.slug}`}</span>
                      <CopyLinkButton url={`${baseUrl}/r/${form.slug}`} />
                    </p>
                  ) : null}
                </TD>
                <TD>
                  {form.company ? (
                    form.company.name
                  ) : (
                    form.companies.length === 0
                      ? <Badge variant="info">All companies</Badge>
                      : <NameList title="Also for" items={sharedWithNames(form.companies.map((row) => row.company.name))} />
                  )}
                </TD>
                <TD>
                  {form.requestType.name}
                  <p className="text-xs text-muted-foreground">{form.workflow.name}</p>
                </TD>
                <TD>{form._count.requests}</TD>
                <TD>
                  <StatusBadge status={form.status} />
                  {form.currentVersion ? (
                    <p className="mt-1 text-xs text-muted-foreground">Version {form.currentVersion.versionNumber}</p>
                  ) : null}
                </TD>
                <TD className="text-right">
                  {canManage && mayManageShared({ all: isGlobalAdmin, companyIds: user.companyIds }, form) ? (
                    <FormRowActions
                      formId={form.id}
                      formName={form.name}
                      status={form.status}
                      hasUnpublishedChanges={!!form.currentVersion && !form.currentVersion.publishedAt}
                    />
                  ) : null}
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(formTotal / pageSize))}
        total={formTotal}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (params.company) search.set("company", params.company);
          if (params.kind) search.set("kind", params.kind);
          search.set("page", String(next));
          return `/forms?${search.toString()}`;
        }}
      />
    </div>
  );
}
