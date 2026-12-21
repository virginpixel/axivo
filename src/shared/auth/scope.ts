import { db } from "@/shared/db";
import { BusinessRuleError, NotFoundError } from "@/shared/errors";
import type { AuthenticatedUser } from "@/shared/auth/session";

/**
 * Company scope for server actions (SDS Doc 05 Ch3, step 3): a System
 * Administrator works at every property; everyone else only at their own.
 * A record of another property is answered as "not found", the same as the
 * pages do, so its existence is not confirmed.
 */

export function isGlobal(user: Pick<AuthenticatedUser, "systemRoleKey">): boolean {
  return user.systemRoleKey === "SYSTEM_ADMINISTRATOR";
}

export function assertInCompany(user: AuthenticatedUser, companyId: string | null | undefined, what = "Record"): void {
  if (isGlobal(user)) return;
  if (!companyId || companyId !== user.companyId) throw new NotFoundError(`${what} not found.`);
}

/** The property each kind of record belongs to. */
const OWNER: Record<string, { label: string; find: (id: string) => Promise<string | null | undefined> }> = {
  asset: { label: "Asset", find: async (id) => (await db.asset.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  assetAssignment: {
    label: "Assignment",
    find: async (id) => (await db.assetAssignment.findUnique({ where: { id }, select: { asset: { select: { companyId: true } } } }))?.asset.companyId,
  },
  assetCheckout: { label: "Checkout", find: async (id) => (await db.assetCheckout.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  handover: { label: "Handover", find: async (id) => (await db.handover.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  clearance: { label: "Clearance", find: async (id) => (await db.clearance.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  clearanceItem: {
    label: "Clearance item",
    find: async (id) => (await db.clearanceItem.findUnique({ where: { id }, select: { clearance: { select: { companyId: true } } } }))?.clearance.companyId,
  },
  maintenance: {
    label: "Maintenance record",
    find: async (id) => (await db.assetMaintenance.findUnique({ where: { id }, select: { asset: { select: { companyId: true } } } }))?.asset.companyId,
  },
  license: { label: "License", find: async (id) => (await db.license.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  licensePurchase: {
    label: "Purchase",
    find: async (id) => (await db.licensePurchase.findUnique({ where: { id }, select: { license: { select: { companyId: true } } } }))?.license.companyId,
  },
  contract: { label: "Contract", find: async (id) => (await db.contract.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  contractLink: {
    label: "Link",
    find: async (id) => (await db.contractLink.findUnique({ where: { id }, select: { contract: { select: { companyId: true } } } }))?.contract.companyId,
  },
  person: { label: "Employee", find: async (id) => (await db.person.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  systemUser: {
    label: "Account",
    find: async (id) => (await db.systemUser.findUnique({ where: { id }, select: { person: { select: { companyId: true } } } }))?.person.companyId,
  },
  department: { label: "Department", find: async (id) => (await db.department.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  departmentHead: {
    label: "Department head",
    find: async (id) => (await db.departmentHead.findUnique({ where: { id }, select: { department: { select: { companyId: true } } } }))?.department.companyId,
  },
  location: { label: "Location", find: async (id) => (await db.location.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  position: { label: "Position", find: async (id) => (await db.position.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  approvalRoleAssignment: {
    label: "Assignment",
    find: async (id) => (await db.approvalRoleAssignment.findUnique({ where: { id }, select: { companyId: true } }))?.companyId,
  },
  document: { label: "Document", find: async (id) => (await db.document.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  request: { label: "Request", find: async (id) => (await db.request.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  credentialDelivery: {
    label: "Credential delivery",
    find: async (id) => (await db.credentialDelivery.findUnique({ where: { id }, select: { person: { select: { companyId: true } } } }))?.person.companyId,
  },
  stepInstance: {
    label: "Step",
    find: async (id) =>
      (
        await db.workflowStepInstance.findUnique({
          where: { id },
          select: { workflowInstance: { select: { requestItem: { select: { request: { select: { companyId: true } } } } } } },
        })
      )?.workflowInstance.requestItem.request.companyId,
  },
  requestType: { label: "Request type", find: async (id) => (await db.requestType.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  workflow: { label: "Workflow", find: async (id) => (await db.workflow.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  delegation: { label: "Delegation", find: async (id) => (await db.delegation.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  application: { label: "Application", find: async (id) => (await db.application.findUnique({ where: { id }, select: { companyId: true } }))?.companyId },
  applicationRole: {
    label: "Role",
    find: async (id) => (await db.applicationRole.findUnique({ where: { id }, select: { application: { select: { companyId: true } } } }))?.application.companyId,
  },
  credentialField: {
    label: "Field",
    find: async (id) =>
      (await db.applicationCredentialField.findUnique({ where: { id }, select: { application: { select: { companyId: true } } } }))?.application.companyId,
  },
};

export type ScopedKind = keyof typeof OWNER;

/** Throws "not found" unless the record belongs to the user's property. */
export async function requireInScope(user: AuthenticatedUser, kind: ScopedKind, id: string | null | undefined): Promise<void> {
  const owner = OWNER[kind]!;
  if (!id) throw new NotFoundError(`${owner.label} not found.`);
  if (isGlobal(user)) return;
  let companyId: string | null | undefined;
  try {
    companyId = await owner.find(id);
  } catch {
    // A malformed id is simply not found.
    companyId = null;
  }
  assertInCompany(user, companyId, owner.label);
}

/** The same check for several records at once. */
export async function requireAllInScope(user: AuthenticatedUser, kind: ScopedKind, ids: readonly string[]): Promise<void> {
  for (const id of ids) await requireInScope(user, kind, id);
}

/**
 * Who may manage an account or give a role (Doc 00 §7). Nobody changes their
 * own role. Only someone who holds every permission of a role may give it,
 * or touch an account that has it, so an IT Administrator cannot make
 * anyone a System Administrator or take over one's account.
 */
export async function assertCanManageAccount(
  user: AuthenticatedUser,
  target: { systemUserId?: string | null; giveRoleId?: string | null },
): Promise<void> {
  if (target.systemUserId) {
    await requireInScope(user, "systemUser", target.systemUserId);
    if (target.giveRoleId && target.systemUserId === user.userId) {
      throw new BusinessRuleError("You cannot change your own role.");
    }
    const account = await db.systemUser.findUnique({
      where: { id: target.systemUserId },
      select: { systemRole: { select: { key: true, name: true, permissions: { select: { permission: true } } } } },
    });
    if (account && !holdsRole(user, account.systemRole)) {
      throw new BusinessRuleError(`Only a System Administrator can change a ${account.systemRole.name} account.`);
    }
  }
  if (target.giveRoleId) {
    const role = await db.systemRole.findUnique({
      where: { id: target.giveRoleId },
      select: { key: true, name: true, permissions: { select: { permission: true } } },
    });
    if (role && !holdsRole(user, role)) {
      throw new BusinessRuleError(`Only a System Administrator can give the ${role.name} role.`);
    }
  }
}

function holdsRole(user: AuthenticatedUser, role: { key: string; permissions: { permission: string }[] }): boolean {
  if (isGlobal(user)) return true;
  // System Administrator also means every property, which no permission covers.
  if (role.key === "SYSTEM_ADMINISTRATOR") return false;
  return role.permissions.every((p) => user.permissions.has(p.permission as never));
}
