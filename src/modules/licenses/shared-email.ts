import { db } from "@/shared/db";
import { ValidationError } from "@/shared/errors";
import { fullName } from "@/shared/utils";

/**
 * A primary email gets credentials, sign-in codes and approval links, so it
 * should not be a mailbox other people read (SDS Doc 10 Ch4). Some staff only
 * have the shared one, so this is a warning: the form shows it and sends
 * `sharedEmailOk` to save anyway.
 *
 * An account on hold is not counted, because its sign-in is blocked. Nor is
 * one whose only user is that same person.
 */
function warn(message: string): never {
  throw new ValidationError("Read the warning before saving.", { sharedEmail: message });
}

const RISK = "credentials, sign-in codes and approval links";

/** Before an address becomes somebody's primary email. */
export async function warnIfPrimaryIsShared(email: string, personId: string | null, confirmed: boolean | undefined) {
  if (confirmed) return;
  const accounts = await db.sharedAccount.findMany({
    where: { email: { equals: email, mode: "insensitive" }, deletedAt: null, isActive: true, heldSince: null },
    select: { users: { where: { endedAt: null }, select: { personId: true } } },
  });
  if (accounts.some(({ users }) => !(users.length === 1 && users[0]!.personId === personId))) {
    warn(`${email} is a shared account. Everyone who uses it can read this person's ${RISK}.`);
  }
}

type AccountUse = { email: string; onHold: boolean; userIds: string[] };

/** People whose primary email this account is while somebody else can read it. */
async function exposedBy({ email, onHold, userIds }: AccountUse) {
  if (onHold) return [];
  const people = await db.person.findMany({
    where: { email: { equals: email, mode: "insensitive" }, deletedAt: null, isActive: true },
    select: { id: true, firstName: true, lastName: true, companyId: true },
  });
  return people.filter((person) => !(userIds.length === 1 && userIds[0] === person.id));
}

/** Before a shared account is saved; `before` is how it was, so a known case is not asked about again. */
export async function warnIfAccountIsPrimary(
  account: AccountUse & { companyId: string },
  before: AccountUse | null,
  confirmed: boolean | undefined,
) {
  if (confirmed) return;
  // With nobody listed there is no telling who reads it, so that never counts as known.
  const known = before && before.userIds.length > 0 ? await exposedBy(before) : [];
  const exposed = (await exposedBy(account)).filter((person) => !known.some((other) => other.id === person.id));
  if (exposed.length === 0) return;
  // Somebody at a property this account does not belong to is not named.
  const who = exposed.map((person) => (person.companyId === account.companyId ? fullName(person) : "somebody at another property"));
  warn(
    `${account.email} is the primary email of ${[...new Set(who)].join(" and ")}. ` +
      `Everyone who uses this account can read their ${RISK}.`,
  );
}
