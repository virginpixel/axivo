/**
 * Each company has one logo (SDS Doc 06 Ch2), shown on the request forms and
 * stamped on the documents generated for its people. A company without one
 * shows its name instead - never another company's logo.
 */

/** Generated PDFs can only hold these, so nothing else is accepted. */
export const COMPANY_LOGO_ACCEPT = "image/png,image/jpeg";
export const COMPANY_LOGO_MAX_BYTES = 2 * 1024 * 1024;

/** Where the browser loads a company's logo from, or null when it has none. */
export function companyLogoUrl(company: { id: string; logoPath: string | null }): string | null {
  if (!company.logoPath) return null;
  // The file name changes with every upload, so a replaced logo is never cached.
  const version = company.logoPath.split("/").pop()!.slice(0, 8);
  return `/api/companies/${company.id}/logo?v=${version}`;
}
