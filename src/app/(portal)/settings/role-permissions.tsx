"use client";

import { Fragment, useMemo, useState } from "react";
import { saveRolePermissionsAction } from "@/modules/roles/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { Table, TBody, TD, TH, THead, TR } from "@/shared/ui/table";

type Role = { id: string; key: string; name: string; locked: boolean; permissions: string[] };
type Group = { label: string; permissions: { key: string; description: string }[] };

/**
 * Settings → Roles & permissions: every permission down the side, every role
 * across the top. System Administrator and Staff are fixed.
 */
export function RolePermissionsMatrix({ roles, groups, canManage }: { roles: Role[]; groups: Group[]; canManage: boolean }) {
  const initial = useMemo(() => Object.fromEntries(roles.map((role) => [role.id, new Set(role.permissions)])), [roles]);
  const [granted, setGranted] = useState<Record<string, Set<string>>>(initial);
  const { run, loading } = useAction();

  const changedRoles = roles.filter((role) => {
    const now = granted[role.id]!;
    const before = initial[role.id]!;
    return now.size !== before.size || [...now].some((key) => !before.has(key));
  });
  const changeCount = changedRoles.reduce((total, role) => {
    const now = granted[role.id]!;
    const before = initial[role.id]!;
    return total + [...now].filter((key) => !before.has(key)).length + [...before].filter((key) => !now.has(key)).length;
  }, 0);

  function toggle(roleId: string, key: string) {
    setGranted((current) => {
      const next = new Set(current[roleId]);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...current, [roleId]: next };
    });
  }

  async function save() {
    await run(
      () => saveRolePermissionsAction({ roles: changedRoles.map((role) => ({ roleId: role.id, permissions: [...granted[role.id]!] })) }),
      { successMessage: "Permissions saved. They apply on each person's next page." },
    );
  }

  return (
    <div className="space-y-4">
      {canManage ? (
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-background/95 px-4 py-3 backdrop-blur">
          <p className="text-sm text-muted-foreground">
            {changeCount === 0 ? "No changes." : `${changeCount} change${changeCount === 1 ? "" : "s"} not saved yet.`}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" disabled={changeCount === 0 || loading} onClick={() => setGranted(initial)}>
              Undo changes
            </Button>
            <Button onClick={save} loading={loading} disabled={changeCount === 0}>
              Save
            </Button>
          </div>
        </div>
      ) : null}
      <Table pageSize={false}>
        <THead>
          <TR>
            <TH className="sticky left-0 z-[1] min-w-[11rem] bg-card">Permission</TH>
            {roles.map((role) => (
              <TH key={role.id} className="w-20 whitespace-normal text-center leading-tight">
                {role.name}
              </TH>
            ))}
          </TR>
        </THead>
        <TBody>
          {groups.map((group) => (
            <Fragment key={group.label}>
              <TR>
                <TD colSpan={roles.length + 1} className="bg-muted/40 py-2 text-sm font-semibold">
                  <span className="sticky left-4">{group.label}</span>
                </TD>
              </TR>
              {group.permissions.map((permission) => (
                <TR key={permission.key}>
                  {/* Pinned, so the name stays in view when the roles scroll sideways. */}
                  <TD className="sticky left-0 z-[1] min-w-[11rem] bg-card text-sm">{permission.description}</TD>
                  {roles.map((role) => {
                    const checked = granted[role.id]!.has(permission.key);
                    return (
                      <TD key={role.id} className="text-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canManage || role.locked}
                          onChange={() => toggle(role.id, permission.key)}
                          aria-label={`${role.name}: ${permission.description}`}
                          title={role.locked ? `${role.name} is fixed` : undefined}
                          className="h-4 w-4 rounded border-input disabled:opacity-50"
                        />
                      </TD>
                    );
                  })}
                </TR>
              ))}
            </Fragment>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
