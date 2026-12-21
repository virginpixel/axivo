import { db, type DbClient } from "@/shared/db";

/**
 * Property access (SDS Doc 00 §7): the properties an account covers. Its own
 * company always; any others it was given; or every property, for a System
 * Administrator or an account given All properties. It decides what records,
 * budgets and tickets the account sees and changes. A scope on data, not a
 * permission: the role still decides what the account can do there.
 */

export interface PropertyAccess {
  /** Every property, including ones added later. */
  all: boolean;
  /** The properties covered, the account's own company first. Every company when `all`. */
  companyIds: string[];
}

export function coversAll(account: { allCompanies: boolean; systemRole: { key: string } }): boolean {
  return account.allCompanies || account.systemRole.key === "SYSTEM_ADMINISTRATOR";
}

export async function accessFor(
  account: { allCompanies: boolean; systemRole: { key: string }; person: { companyId: string }; companyAccess: { companyId: string }[] },
  client: DbClient = db,
): Promise<PropertyAccess> {
  if (coversAll(account)) {
    const companies = await client.company.findMany({ where: { deletedAt: null }, select: { id: true }, orderBy: { name: "asc" } });
    const ids = companies.map((company) => company.id);
    return { all: true, companyIds: [account.person.companyId, ...ids.filter((id) => id !== account.person.companyId)] };
  }
  const extra = account.companyAccess.map((row) => row.companyId).filter((id) => id !== account.person.companyId);
  return { all: false, companyIds: [account.person.companyId, ...extra] };
}

/** The same, looked up by account id (for code that has no session, such as the Telegram bot). */
export async function accessForUser(systemUserId: string, client: DbClient = db): Promise<PropertyAccess> {
  const account = await client.systemUser.findUnique({
    where: { id: systemUserId },
    select: {
      allCompanies: true,
      systemRole: { select: { key: true } },
      person: { select: { companyId: true } },
      companyAccess: { select: { companyId: true } },
    },
  });
  if (!account) return { all: false, companyIds: [] };
  return accessFor(account, client);
}
