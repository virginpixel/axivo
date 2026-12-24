import { chosenCompany, isGlobal } from "@/shared/auth/scope";
import { requirePermission } from "@/shared/auth/guard";
import { db } from "@/shared/db";
import { PageHeader, Pagination } from "@/shared/ui/page";
import { EmptyState } from "@/shared/ui/table";
import { StatusBadge, Badge } from "@/shared/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { CompanyPill } from "@/shared/ui/filter-pill";
import {
  WorkflowDialog,
  WorkflowToggleButton,
  WorkflowDeleteButton,
} from "./workflow-dialogs";

export const metadata = { title: "Workflows" };
export const dynamic = "force-dynamic";

/** Workflow definitions and versions (SDS Doc 13). Delegations have their own page. */
export default async function WorkflowsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; company?: string }>;
}) {
  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = 25;
  const { user } = await requirePermission("workflows.view");
  const isGlobalAdmin = isGlobal(user);
  const canManage = user.permissions.has("workflows.manage");
  const companyScope = isGlobalAdmin ? {} : { companyId: { in: user.companyIds } };
  const picked = chosenCompany(user, params.company);
  const companyFilter = picked ? { companyId: picked } : {};
  const workflowWhere = { deletedAt: null, ...companyScope, ...companyFilter };

  const [workflows, workflowTotal, approvalRoles, companies] = await Promise.all([
    db.workflow.findMany({
      where: workflowWhere,
      skip: (page - 1) * pageSize,
      take: pageSize,
      orderBy: [{ company: { name: "asc" } }, { name: "asc" }],
      include: {
        company: { select: { name: true } },
        versions: {
          where: { isActive: true },
          include: { steps: { orderBy: { stepOrder: "asc" }, include: { approvalRole: true } } },
        },
        forms: { where: { deletedAt: null }, select: { id: true, name: true, status: true } },
      },
    }),
    db.workflow.count({ where: workflowWhere }),
    db.approvalRole.findMany({
      where: { deletedAt: null, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, key: true },
    }),
    db.company.findMany({
      where: { deletedAt: null, isActive: true, ...(isGlobalAdmin ? {} : { id: { in: user.companyIds } }) },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="Workflows"
        description="Approval chains. Requests already under way keep the version they started on."
        actions={canManage ? <WorkflowDialog companies={companies} approvalRoles={approvalRoles} /> : undefined}
      />

      {companies.length > 1 ? (
        <nav aria-label="Filter by company" className="mb-4 flex flex-wrap gap-2">
          <CompanyPill href="/workflows" label="All companies" active={!params.company} />
          {companies.map((company) => (
            <CompanyPill
              key={company.id}
              href={`/workflows?company=${company.id}`}
              label={company.name}
              active={params.company === company.id}
            />
          ))}
        </nav>
      ) : null}

      {workflows.length === 0 ? (
        <EmptyState
          title="No workflows"
          description="Create a workflow to define the approval chain used by request forms."
        />
      ) : (
        <div className="space-y-4">
          {workflows.map((workflow) => {
            const version = workflow.versions[0];
            return (
              <Card key={workflow.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <CardTitle>
                        {workflow.name}
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                          {workflow.company.name} · v{version?.versionNumber ?? "None"}
                        </span>
                      </CardTitle>
                      {workflow.description ? (
                        <p className="mt-1 text-sm text-muted-foreground">{workflow.description}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={workflow.isActive ? "ACTIVE" : "CANCELLED"} />
                      {canManage ? (
                        <>
                          <WorkflowDialog
                            companies={companies}
                            approvalRoles={approvalRoles}
                            workflow={{
                              id: workflow.id,
                              companyId: workflow.companyId,
                              name: workflow.name,
                              description: workflow.description,
                              isDefault: workflow.isDefault,
                              steps: (version?.steps ?? []).map((step) => ({
                                stepName: step.stepName,
                                stepType: step.stepType,
                                approvalRoleId: step.approvalRoleId,
                                approvalRule: step.approvalRule,
                                allowDelegation: step.allowDelegation,
                                commentsRequired: step.commentsRequired,
                              })),
                            }}
                          />
                          <WorkflowToggleButton id={workflow.id} isActive={workflow.isActive} />
                          <WorkflowDeleteButton id={workflow.id} name={workflow.name} />
                        </>
                      ) : null}
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <ol className="flex flex-wrap items-center gap-2">
                    {(version?.steps ?? []).map((step, index) => (
                      <li key={step.id} className="flex items-center gap-2">
                        {index > 0 ? <span className="text-muted-foreground">→</span> : null}
                        <span
                          className={`rounded-full border px-3 py-1 text-xs font-medium ${
                            step.stepType === "IT_IMPLEMENTATION"
                              ? "border-primary/40 bg-primary/10 text-link"
                              : "bg-card"
                          }`}
                        >
                          {step.stepName}
                          <span className="ml-1 text-muted-foreground">
                            ({step.approvalRole.name}
                            {step.approvalRule === "ALL" ? " · all must approve" : ""})
                          </span>
                        </span>
                      </li>
                    ))}
                  </ol>
                  {workflow.forms.length > 0 ? (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {workflow.forms.map((form) => (
                        <Badge key={form.id} variant="default">{form.name}</Badge>
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Pagination
        page={page}
        pageCount={Math.max(1, Math.ceil(workflowTotal / pageSize))}
        total={workflowTotal}
        buildHref={(next) => {
          const search = new URLSearchParams();
          if (params.company) search.set("company", params.company);
          search.set("page", String(next));
          return `/workflows?${search.toString()}`;
        }}
      />
    </div>
  );
}
