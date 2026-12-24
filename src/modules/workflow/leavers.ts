import { db, type DbClient } from "@/shared/db";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { fullName } from "@/shared/utils";
import { DEPARTMENT_ROLE_KEYS, requestPartyIds, resolveApprovers, sendApprovalEmails } from "./engine";

/**
 * What a leaver approved, and who takes it over (SDS Doc 06 Ch7/11, Doc 11
 * Ch7). Somebody who has left is never asked to approve, so whatever still
 * points at them would wait for nobody.
 */

export type DutyKind = "DEPARTMENT" | "ROLE";

export interface ApproverDuty {
  /** The department head or approval role assignment. */
  id: string;
  kind: DutyKind;
  /** The department or the approval role. */
  name: string;
  companyId: string;
  companyName: string;
  /** Who else approves there already. */
  others: string[];
}

/** Every department somebody heads and every approval role they hold, at every company. */
export async function approverDuties(personId: string, client: DbClient = db): Promise<ApproverDuty[]> {
  const inUse = { isActive: true, deletedAt: null };
  const others = {
    where: { ...inUse, personId: { not: personId }, person: { isActive: true, deletedAt: null } },
    select: { person: { select: { firstName: true, lastName: true } } },
  };
  const [heads, roles] = await Promise.all([
    client.departmentHead.findMany({
      where: { ...inUse, personId, department: { deletedAt: null } },
      orderBy: { department: { name: "asc" } },
      include: { department: { include: { company: { select: { name: true } }, departmentHeads: others } } },
    }),
    client.approvalRoleAssignment.findMany({
      where: { ...inUse, personId, approvalRole: { deletedAt: null } },
      orderBy: { approvalRole: { name: "asc" } },
      include: { company: { select: { name: true } }, approvalRole: { select: { name: true } } },
    }),
  ]);
  const roleHolders = await Promise.all(
    roles.map((row) =>
      client.approvalRoleAssignment.findMany({
        ...others,
        where: { ...others.where, companyId: row.companyId, approvalRoleId: row.approvalRoleId },
      }),
    ),
  );
  return [
    ...heads.map((row) => ({
      id: row.id,
      kind: "DEPARTMENT" as const,
      name: row.department.name,
      companyId: row.department.companyId,
      companyName: row.department.company.name,
      others: row.department.departmentHeads.map((head) => fullName(head.person)),
    })),
    ...roles.map((row, index) => ({
      id: row.id,
      kind: "ROLE" as const,
      name: row.approvalRole.name,
      companyId: row.companyId,
      companyName: row.company.name,
      others: roleHolders[index]!.map((holder) => fullName(holder.person)),
    })),
  ];
}

/** End one duty of a leaver and give it to their replacement, if there is one. */
export async function replaceApprover(
  context: AuditContext,
  tx: DbClient,
  duty: ApproverDuty,
  leaver: { firstName: string; lastName: string },
  replacement: { id: string; firstName: string; lastName: string } | null,
): Promise<void> {
  const by = context.actorUserId ?? null;
  const ended = { isActive: false, deletedAt: new Date(), updatedById: by };
  const revived = { isActive: true, deletedAt: null, updatedById: by };
  if (duty.kind === "DEPARTMENT") {
    const { departmentId } = await tx.departmentHead.update({ where: { id: duty.id }, data: ended });
    if (replacement) {
      await tx.departmentHead.upsert({
        where: { departmentId_personId: { departmentId, personId: replacement.id } },
        create: { departmentId, personId: replacement.id, createdById: by },
        update: revived,
      });
    }
  } else {
    const { companyId, approvalRoleId } = await tx.approvalRoleAssignment.update({ where: { id: duty.id }, data: ended });
    if (replacement) {
      await tx.approvalRoleAssignment.upsert({
        where: { companyId_approvalRoleId_personId: { companyId, approvalRoleId, personId: replacement.id } },
        create: { companyId, approvalRoleId, personId: replacement.id, createdById: by },
        update: revived,
      });
    }
  }
  const what = duty.kind === "DEPARTMENT" ? `head of "${duty.name}"` : `approver for "${duty.name}"`;
  await recordAudit(
    { ...context, companyId: duty.companyId },
    {
      module: "organization",
      eventType: duty.kind === "DEPARTMENT" ? "department_head.replaced" : "approval_role_assignment.replaced",
      action: replacement
        ? `${fullName(replacement)} replaced ${fullName(leaver)} as ${what}`
        : `Removed ${fullName(leaver)} as ${what}, with no replacement yet`,
      targetType: duty.kind === "DEPARTMENT" ? "department_head" : "approval_role_assignment",
      targetId: duty.id,
      targetLabel: duty.name,
    },
    tx,
  );
}

export interface MovedApprovals {
  /** Requests now waiting on somebody who still works here. */
  moved: { requestNumber: string; companyId: string }[];
  /** Requests nobody can approve until IT transfers them. */
  stuck: { requestNumber: string; companyId: string }[];
}

/**
 * Hand the approvals still waiting on people who left to whoever approves that
 * step now, and email only those newly asked. A step where nobody else can
 * approve is left as it is and reported, so it can be transferred by hand.
 *
 * With departmentId, only that department's requests are looked at, and those
 * that reached the step while it had no head at all are included.
 */
export async function moveWaitingApprovals(
  context: AuditContext,
  { leaverIds, departmentId }: { leaverIds: string[]; departmentId?: string },
): Promise<MovedApprovals> {
  const ofLeaver = { actedAt: null, OR: [{ personId: { in: leaverIds } }, { delegatedFromPersonId: { in: leaverIds } }] };
  const roles = await db.approvalRole.findMany({ select: { id: true, key: true } });
  const departmentRoles = roles.filter((role) => DEPARTMENT_ROLE_KEYS.has(role.key)).map((role) => role.id);
  const steps = await db.workflowStepInstance.findMany({
    where: {
      status: "ACTIVE",
      stepType: { not: "IT_IMPLEMENTATION" },
      ...(departmentId
        ? {
            approvalRoleId: { in: departmentRoles },
            workflowInstance: { requestItem: { request: { requestedForDepartmentId: departmentId } } },
            OR: [{ assignments: { some: ofLeaver } }, { assignments: { none: {} } }],
          }
        : { assignments: { some: ofLeaver } }),
    },
    orderBy: { activatedAt: "asc" },
    include: {
      assignments: true,
      workflowInstance: {
        include: { workflowVersion: { include: { steps: true } }, requestItem: { include: { request: true } } },
      },
    },
  });

  const result: MovedApprovals = { moved: [], stuck: [] };
  for (const step of steps) {
    const request = step.workflowInstance.requestItem.request;
    const entry = { requestNumber: request.requestNumber, companyId: request.companyId };
    const definition = step.workflowInstance.workflowVersion.steps.find((row) => row.stepOrder === step.stepOrder);
    const approvers = await resolveApprovers(db, {
      companyId: request.companyId,
      approvalRoleId: step.approvalRoleId,
      requestedForDepartmentId: request.requestedForDepartmentId,
      allowDelegation: definition?.allowDelegation ?? true,
      excludePersonIds: await requestPartyIds(db, request),
    });
    const now = new Set(approvers.map((approver) => approver.person.id));
    const asked = new Set(step.assignments.map((row) => row.personId));
    const added = approvers.filter((approver) => !asked.has(approver.person.id));
    // Somebody who stood in for the leaver stays when they approve here anyway.
    const dropped = step.assignments.filter(
      (row) =>
        !row.actedAt &&
        !now.has(row.personId) &&
        (leaverIds.includes(row.personId) || (!!row.delegatedFromPersonId && leaverIds.includes(row.delegatedFromPersonId))),
    );
    const stillAsked = step.assignments.some((row) => !row.actedAt && !dropped.includes(row));
    if (added.length === 0 && !stillAsked) {
      result.stuck.push(entry);
      continue;
    }

    const done = await db.$transaction(async (tx) => {
      // Decided by somebody else in the meantime: nothing left to hand over.
      const open = await tx.workflowStepInstance.findFirst({ where: { id: step.id, status: "ACTIVE" }, select: { id: true } });
      if (!open) return false;
      await tx.approvalAssignment.deleteMany({ where: { id: { in: dropped.map((row) => row.id) }, actedAt: null } });
      await tx.approvalAssignment.createMany({
        data: added.map((approver) => ({
          workflowStepInstanceId: step.id,
          personId: approver.person.id,
          delegatedFromPersonId: approver.delegatedFrom?.id ?? null,
        })),
        skipDuplicates: true,
      });
      // Only the links of those no longer asked; the others keep theirs.
      await tx.secureToken.updateMany({
        where: {
          targetType: "workflow_step_instance",
          targetId: step.id,
          personId: { in: dropped.map((row) => row.personId) },
          consumedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
      if (added.length > 0) {
        await recordAudit(
          { ...context, companyId: request.companyId },
          {
            module: "workflow",
            eventType: "workflow.approver_transferred",
            action: `Moved step "${step.stepName}" on ${request.requestNumber} to ${added.map((approver) => fullName(approver.person)).join(", ")}, because its approver left`,
            targetType: "workflow_step_instance",
            targetId: step.id,
            targetLabel: step.stepName,
          },
          tx,
        );
      }
      return true;
    });
    if (!done || added.length === 0) continue;
    await sendApprovalEmails(context, step.id, { personIds: added.map((approver) => approver.person.id) });
    result.moved.push(entry);
  }
  return result;
}
