"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, type ActionResult } from "@/shared/errors";
import { parseInput as parse, uuidSchema } from "@/shared/validation/common";
import { ALL_PERMISSIONS, type Permission } from "@/shared/auth/permissions";
import { setRolePermissions } from "@/modules/roles/service";

/**
 * Settings → Roles & permissions (Doc 00 §7). Only settings.security.manage,
 * which IT Administrators do not have, so nobody grants themselves more.
 */
const schema = z
  .object({
    roles: z
      .array(
        z.object({
          roleId: uuidSchema,
          permissions: z.array(z.enum(ALL_PERMISSIONS as [Permission, ...Permission[]])),
        }),
      )
      .min(1)
      .max(10),
  })
  .strict();

export async function saveRolePermissionsAction(raw: unknown): Promise<ActionResult<{ changed: number }>> {
  try {
    const { audit } = await requirePermission("settings.security.manage");
    const input = parse(schema, raw);
    let changed = 0;
    for (const role of input.roles) {
      const result = await setRolePermissions(audit, role.roleId, role.permissions);
      changed += result.added.length + result.removed.length;
    }
    revalidatePath("/settings");
    return ok({ changed });
  } catch (error) {
    return toActionError(error);
  }
}
