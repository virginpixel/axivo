import { db } from "@/shared/db";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { BusinessRuleError, NotFoundError } from "@/shared/errors";
import { ALL_PERMISSIONS, PERMISSIONS, type Permission } from "@/shared/auth/permissions";

/**
 * Role permissions, set in Settings (Doc 00 §7). System Administrator always
 * has everything, so nobody can lock the system out of its own settings, and
 * Staff only raise tickets, because they have no IT console.
 */
export const LOCKED_ROLE_KEYS = ["SYSTEM_ADMINISTRATOR", "STAFF"] as const;

export const ROLE_ORDER = ["SYSTEM_ADMINISTRATOR", "IT_ADMINISTRATOR", "IT_SUPPORT", "READ_ONLY", "STAFF"];

/** Section headings for the permission list, in the order they show. */
export const PERMISSION_GROUPS: { prefix: string; label: string }[] = [
  { prefix: "tickets", label: "Tickets" },
  { prefix: "people", label: "People" },
  { prefix: "organization", label: "Organization" },
  { prefix: "applications", label: "Applications" },
  { prefix: "licenses", label: "Licenses" },
  { prefix: "assets", label: "Assets" },
  { prefix: "contracts", label: "Contracts" },
  { prefix: "infrastructure", label: "Infrastructure" },
  { prefix: "budgets", label: "Budgets" },
  { prefix: "forms", label: "Forms" },
  { prefix: "workflows", label: "Workflows" },
  { prefix: "requests", label: "Requests" },
  { prefix: "documents", label: "Documents" },
  { prefix: "notifications", label: "Notifications" },
  { prefix: "reports", label: "Reports" },
  { prefix: "audit", label: "Audit" },
  { prefix: "settings", label: "Settings" },
];

export function groupedPermissions() {
  return PERMISSION_GROUPS.map((group) => ({
    label: group.label,
    permissions: ALL_PERMISSIONS.filter((key) => key.split(".")[0] === group.prefix).map((key) => ({
      key,
      description: PERMISSIONS[key],
    })),
  })).filter((group) => group.permissions.length > 0);
}

export async function listRoles() {
  const roles = await db.systemRole.findMany({
    where: { isActive: true },
    include: {
      permissions: { select: { permission: true } },
      _count: { select: { users: { where: { deletedAt: null, isEnabled: true } } } },
    },
  });
  return roles
    .sort((a, b) => ROLE_ORDER.indexOf(a.key) - ROLE_ORDER.indexOf(b.key))
    .map((role) => ({
      id: role.id,
      key: role.key,
      name: role.name,
      description: role.description,
      users: role._count.users,
      locked: (LOCKED_ROLE_KEYS as readonly string[]).includes(role.key),
      permissions: role.key === "SYSTEM_ADMINISTRATOR" ? [...ALL_PERMISSIONS] : role.permissions.map((p) => p.permission as Permission),
    }));
}

/**
 * Replace a role's permissions. Changes apply on each user's next page,
 * since sessions read permissions from the role every request.
 */
export async function setRolePermissions(context: AuditContext, roleId: string, wanted: Permission[]) {
  const role = await db.systemRole.findUnique({ where: { id: roleId }, include: { permissions: true } });
  if (!role || !role.isActive) throw new NotFoundError("Role not found.");
  if ((LOCKED_ROLE_KEYS as readonly string[]).includes(role.key)) {
    throw new BusinessRuleError(`${role.name} permissions cannot be changed.`);
  }
  const next = new Set(wanted.filter((key) => key in PERMISSIONS));
  const current = new Set(role.permissions.map((p) => p.permission));
  const added = [...next].filter((key) => !current.has(key)).sort();
  const removed = [...current].filter((key) => !next.has(key as Permission)).sort();
  if (added.length === 0 && removed.length === 0) return { added, removed };

  await db.$transaction(async (tx) => {
    if (removed.length > 0) {
      await tx.rolePermission.deleteMany({ where: { systemRoleId: role.id, permission: { in: removed } } });
    }
    if (added.length > 0) {
      await tx.rolePermission.createMany({ data: added.map((permission) => ({ systemRoleId: role.id, permission })), skipDuplicates: true });
    }
    await recordAudit(
      context,
      {
        module: "settings",
        eventType: "role.permissions_changed",
        action: `Changed the permissions of ${role.name}`,
        targetType: "system_role",
        targetId: role.id,
        targetLabel: role.name,
        details: { added, removed },
        fieldChanges: [
          ...added.map((key) => ({ field: key, previousValue: "No", newValue: "Yes" })),
          ...removed.map((key) => ({ field: key, previousValue: "Yes", newValue: "No" })),
        ],
      },
      tx,
    );
  });
  return { added, removed };
}
