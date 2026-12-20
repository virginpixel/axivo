import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/shared/auth/session";
import { loadRuntimeConfig } from "@/shared/settings/runtime";

/**
 * Every /my page signs the visitor in first and comes back to the same page
 * afterwards, so a link in a ticket email lands where it points (Doc 26).
 */
export async function staffPageUser(path: string) {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(path)}`);
  if (!user.permissions.has("tickets.submit")) redirect("/dashboard");
  await loadRuntimeConfig();
  return user;
}
