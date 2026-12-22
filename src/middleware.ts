import { NextResponse, type NextRequest } from "next/server";
import { cleanQuery } from "@/shared/query-guard";

/**
 * Content Security Policy for pages (SDS Doc 05 Ch12). Each page gets a random
 * nonce, and only scripts carrying it run. Text that slips through as markup
 * therefore cannot run as a script. Styles stay inline: the interface sets
 * positions and sizes that way.
 */
export function middleware(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const development = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    // Files of this site too: Cloudflare adds one of its own that puts back the
    // email addresses it hides. Nothing uploaded is ever served as a script.
    `script-src 'self' 'nonce-${nonce}'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    // The handover form is previewed in an <object>.
    "object-src 'self'",
    "frame-src 'self' blob:",
    // Same-origin framing enables the in-app PDF preview; other sites cannot frame Axivo.
    "frame-ancestors 'self'",
    "form-action 'self'",
    "base-uri 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("x-nonce", nonce);
  headers.set("content-security-policy", policy);
  const query = request.method === "GET" ? cleanQuery(request.nextUrl.pathname, request.nextUrl.searchParams) : null;
  let response: NextResponse;
  if (query) {
    const url = request.nextUrl.clone();
    url.search = query.toString();
    response = NextResponse.rewrite(url, { request: { headers } });
  } else {
    response = NextResponse.next({ request: { headers } });
  }
  response.headers.set("content-security-policy", policy);
  return response;
}

export const config = {
  // Pages only: files, API answers and built assets carry their own headers.
  matcher: ["/((?!api/|_next/static|_next/image|.*\\.(?:png|ico|svg|webp|jpg|woff2)$).*)"],
};
