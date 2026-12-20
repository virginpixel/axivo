import { redirect } from "next/navigation";
import { getCurrentUser } from "@/shared/auth/session";
import { landingPath } from "@/modules/auth/landing";

export const dynamic = "force-dynamic";

/**
 * The site root. Nothing here is public any more (Doc 26): signed-out visitors
 * go to sign-in, and everyone else to their own home (Staff to /me, IT to the
 * dashboard). The request forms live at /r.
 */
export default async function RootPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  redirect(landingPath(user.systemRoleKey));
}
