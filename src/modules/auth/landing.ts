/**
 * Where a user lands after signing in. Client-safe: no server imports.
 * Staff have no IT console, so they go to their own page (Doc 26).
 */
export function landingPath(systemRoleKey: string): string {
  return systemRoleKey === "STAFF" ? "/my" : "/dashboard";
}

/** Accept only a same-site path, so a sign-in link cannot send people elsewhere. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next) return null;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  if (next.startsWith("/login") || next.startsWith("/api/")) return null;
  return next;
}
