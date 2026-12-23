/**
 * Records shared between companies (SDS Doc 00 §7). Pure rules, used by the
 * server to decide and by forms to offer only what the server will accept.
 *
 * Two shapes:
 * - Applications and licenses have an owner. `isShared` opens them to the
 *   companies in `usedAt`, or to every company when none are listed. The
 *   owner can always use its own.
 * - Forms and credential sets either belong to one company, or have none and
 *   serve the companies in `companies`, or every company when none are listed.
 */

interface CompanyRow {
  companyId: string;
}

export interface OwnedRecord {
  companyId: string;
  isShared: boolean;
  usedAt: CompanyRow[];
}

export interface UnownedRecord {
  companyId: string | null;
  companies: CompanyRow[];
}

/** The properties somebody works at: every one, or these. */
export interface Coverage {
  all: boolean;
  companyIds: readonly string[];
}

/** Where-clause: applications or licenses usable at any of these companies. */
export function usableAt(companyIds: readonly string[]) {
  const ids = [...companyIds];
  return {
    OR: [
      { companyId: { in: ids } },
      { isShared: true, usedAt: { none: {} } },
      { isShared: true, usedAt: { some: { companyId: { in: ids } } } },
    ],
  };
}

export function isUsableAt(record: OwnedRecord, companyId: string): boolean {
  if (record.companyId === companyId) return true;
  return record.isShared && (record.usedAt.length === 0 || record.usedAt.some((row) => row.companyId === companyId));
}

/** Where-clause: forms or credential sets that serve any of these companies. */
export function servesAny(companyIds: readonly string[]) {
  const ids = [...companyIds];
  return {
    OR: [
      { companyId: { in: ids } },
      { companyId: null, companies: { none: {} } },
      { companyId: null, companies: { some: { companyId: { in: ids } } } },
    ],
  };
}

export function servesCompany(record: UnownedRecord, companyId: string): boolean {
  if (record.companyId) return record.companyId === companyId;
  return record.companies.length === 0 || record.companies.some((row) => row.companyId === companyId);
}

/** Whoever changes a shared record must cover every company it serves. */
export function mayManageShared(covers: Coverage, record: UnownedRecord): boolean {
  if (covers.all) return true;
  if (record.companyId) return covers.companyIds.includes(record.companyId);
  return record.companies.length > 0 && record.companies.every((row) => covers.companyIds.includes(row.companyId));
}

/** The companies a record is for, each once and in order. */
export function sharedWithNames(names: string[]): string[] {
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

/** "All companies", or the names of the ones it is for. */
export function sharedWithLabel(names: string[]): string {
  return names.length === 0 ? "All companies" : sharedWithNames(names).join(", ");
}
