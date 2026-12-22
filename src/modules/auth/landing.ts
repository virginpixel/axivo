/**
 * Where a user lands after signing in. Client-safe: no server imports.
 * Staff have no IT console, so they go to their own page (Doc 26).
 */
export function landingPath(systemRoleKey: string): string {
  return systemRoleKey === "STAFF" ? "/me" : "/dashboard";
}

/** Accept only a same-site path, so a sign-in link cannot send people elsewhere. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/")) return null;
  // Read it the way a browser does: it drops tabs and line breaks and takes a
  // backslash for a slash, so "/<tab>/other.site" would leave this one.
  let url: URL;
  try {
    url = new URL(next, "http://axivo.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://axivo.invalid" || url.pathname.startsWith("//")) return null;
  if (url.pathname.startsWith("/login") || url.pathname.startsWith("/api/")) return null;
  return url.pathname + url.search + url.hash;
}
