import "server-only";
import { getCurrentUser, type AuthenticatedUser } from "@/shared/auth/session";
import type { Permission } from "@/shared/auth/permissions";

/**
 * The browser tab's title for one record: its name, for someone who may open
 * it, and only the kind of record for anyone else. A title is sent even when
 * the page itself is refused, so `load` has to limit its query to the user's
 * properties exactly as the page does.
 */
export async function recordTitle(
  permission: Permission,
  kind: string,
  load: (user: AuthenticatedUser) => Promise<string | null | undefined>,
): Promise<{ title: string }> {
  const user = await getCurrentUser();
  if (!user?.permissions.has(permission)) return { title: kind };
  // A malformed id is simply a record without a name.
  const name = await load(user).catch(() => null);
  return { title: name || kind };
}
