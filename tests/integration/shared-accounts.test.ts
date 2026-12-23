import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Shared accounts (SDS Doc 10 Ch4): a team mailbox holds a license seat of its
 * own, and always has somebody responsible for it, also after that person
 * leaves. Checked through the real server actions.
 */

const DB_NAME = "axivo_integration_shared_accounts";
const TEST_DB_URL = `postgresql://axivo:axivo@localhost:5432/${DB_NAME}?schema=public`;

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.REDIS_URL = "redis://localhost:6379";
process.env.SESSION_SECRET = "integration-session-secret-0123456789abcdef0123456789";
process.env.ENCRYPTION_KEY = "integration-encryption-key-0123456789abcdef0123456789";
process.env.TOKEN_SIGNING_KEY = "integration-token-key-0123456789abcdef0123456789abcd";
process.env.STORAGE_PATH = "./storage-integration-test";

type User = import("@/shared/auth/session").AuthenticatedUser;
let currentUser: User | null = null;

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));
vi.mock("@/shared/auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/auth/session")>()),
  getCurrentUser: async () => currentUser,
}));
// Nothing here may reach the mail or job queues.
vi.mock("@/shared/queue/queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/queue/queue")>()),
  enqueue: async () => undefined,
}));

let db: typeof import("@/shared/db").db;
const ids: Record<string, string> = {};

async function load(key: string, companyId: string): Promise<User> {
  const account = await db.systemUser.findFirstOrThrow({
    where: { systemRole: { key }, person: { companyId } },
    include: { person: true, systemRole: { include: { permissions: true } }, companyAccess: { select: { companyId: true } } },
  });
  const { accessFor } = await import("@/shared/auth/access");
  const access = await accessFor(account);
  return {
    userId: account.id,
    personId: account.personId,
    username: account.username,
    displayName: `${account.person.firstName} ${account.person.lastName}`,
    email: account.person.email,
    companyId: account.person.companyId,
    companyIds: access.companyIds,
    allCompanies: access.all,
    systemRoleId: account.systemRoleId,
    systemRoleKey: account.systemRole.key,
    systemRoleName: account.systemRole.name,
    permissions: new Set(account.systemRole.permissions.map((p) => p.permission)) as User["permissions"],
    sessionId: "test",
  };
}

async function as<T>(user: User, run: () => Promise<T>): Promise<T> {
  currentUser = user;
  try {
    return await run();
  } finally {
    currentUser = null;
  }
}

beforeAll(async () => {
  execSync(
    `docker exec axivo-dev-pg psql -U axivo -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME};"`,
    { stdio: "pipe" },
  );
  execSync(`npx prisma migrate deploy`, { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: TEST_DB_URL }, stdio: "pipe" });
  execSync(`npx tsx prisma/seed.ts`, {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: TEST_DB_URL, SEED_ADMIN_USERNAME: "", SEED_ADMIN_EMAIL: "", SEED_ADMIN_PASSWORD: "" },
    stdio: "pipe",
  });
  ({ db } = await import("@/shared/db"));
  const org = await import("@/modules/organization/service");
  const roles = Object.fromEntries((await db.systemRole.findMany()).map((role) => [role.key, role.id]));
  for (const [code, name] of [["cxr", "Crossroads"], ["hrh", "Hard Rock Hotel"]] as const) {
    const company = await org.createCompany({ actorLabel: "Test" }, { name, description: null, timezone: "UTC", currency: "USD" });
    ids[code] = company.id;
    ids[`${code}Dept`] = (await db.department.create({ data: { companyId: company.id, name: "Reservations" } })).id;
    for (const [key, firstName] of [["Leaver", "Leaving"], ["Next", "Next"], ["Gone", "Gone"]] as const) {
      const person = await db.person.create({
        data: { companyId: company.id, firstName, lastName: name, email: `${key}-${code}@test.local`, employeeId: `${code}-${key}`, isActive: key !== "Gone" },
      });
      ids[`${code}${key}`] = person.id;
    }
    const it = await db.person.create({ data: { companyId: company.id, firstName: "IT", lastName: name, email: `it-${code}@test.local`, employeeId: `${code}-IT` } });
    await db.systemUser.create({ data: { personId: it.id, systemRoleId: roles.IT_ADMINISTRATOR!, username: `it-${code}`, passwordHash: "x" } });
  }
  const license = await db.license.create({
    data: {
      companyId: ids.cxr!, name: "Company email", licenseType: "PERPETUAL", status: "ACTIVE",
      purchases: { create: { purchaseType: "NEW_PURCHASE", quantity: 3, purchaseDate: new Date("2026-01-01") } },
    },
  });
  ids.license = license.id;
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

const itAt = (code: string) => load("IT_ADMINISTRATOR", ids[code]!);
const account = (extra: Record<string, unknown> = {}) => ({
  companyId: ids.cxr, departmentId: ids.cxrDept, responsibleId: ids.cxrLeaver, name: "Reservations", email: "Reservations@test.local", ...extra,
});
const seats = async () => {
  const { getLicenseAvailability } = await import("@/modules/licenses/service");
  const { assigned, available } = await getLicenseAvailability(ids.license!);
  return { assigned, available };
};

describe("shared accounts", () => {
  it("are added once per company, with a department of that company and somebody who works here", async () => {
    const actions = await import("@/modules/licenses/actions");
    const it = await itAt("cxr");
    const add = (extra?: Record<string, unknown>) => as(it, () => actions.createSharedAccountAction(account(extra)));
    expect(await add({ responsibleId: "" })).toMatchObject({ ok: false, fieldErrors: { responsibleId: "Pick the person responsible for it." } });
    expect(await add({ responsibleId: ids.cxrGone })).toMatchObject({ ok: false, fieldErrors: { responsibleId: "Pick someone who still works here." } });
    expect(await add({ departmentId: ids.hrhDept })).toMatchObject({ ok: false, fieldErrors: { departmentId: "Pick a department of this company." } });
    const created = await add();
    if (!created.ok) throw new Error(created.error);
    ids.account = created.data.id;
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.account } })).toMatchObject({ email: "reservations@test.local", isActive: true });
    expect(await add({ name: "Again" })).toMatchObject({ ok: false, fieldErrors: { email: "A shared account with this email already exists in this company." } });
  });

  it("take a seat, which counts, and only one per license", async () => {
    const actions = await import("@/modules/licenses/actions");
    const it = await itAt("cxr");
    const give = (holder: Record<string, unknown>) => as(it, () => actions.assignLicenseAction({ licenseId: ids.license, ...holder }));
    // A person's seat works as it always did.
    expect(await give({ personId: ids.cxrLeaver })).toMatchObject({ ok: true });
    expect(await seats()).toEqual({ assigned: 1, available: 2 });
    expect(await give({ sharedAccountId: ids.account })).toMatchObject({ ok: true });
    expect(await seats()).toEqual({ assigned: 2, available: 1 });
    expect(await give({ sharedAccountId: ids.account })).toMatchObject({ ok: false, error: '"Reservations" already has a seat on "Company email".' });
    expect(await give({})).toMatchObject({ ok: false });
    expect(await give({ personId: ids.cxrNext, sharedAccountId: ids.account })).toMatchObject({ ok: false });
    // The database refuses a seat with nobody, or two holders, as well.
    await expect(db.licenseAssignment.create({ data: { licenseId: ids.license! } })).rejects.toThrow();
    await expect(
      db.licenseAssignment.create({ data: { licenseId: ids.license!, personId: ids.cxrNext, sharedAccountId: ids.account } }),
    ).rejects.toThrow();
    expect(await db.auditEvent.count({ where: { eventType: "license.assigned", action: { contains: "to Reservations" } } })).toBe(1);
  });

  it("stay with the people who cover their company", async () => {
    const actions = await import("@/modules/licenses/actions");
    const other = await itAt("hrh");
    const none = { ok: false, error: "Shared account not found." };
    expect(await as(other, () => actions.updateSharedAccountAction(ids.account!, account({ name: "Mine" })))).toMatchObject(none);
    expect(await as(other, () => actions.deleteSharedAccountAction(ids.account!))).toMatchObject(none);
    expect(await as(other, () => actions.createSharedAccountAction(account({ email: "x@test.local" })))).toMatchObject({ ok: false });
    const seat = await db.licenseAssignment.findFirstOrThrow({ where: { sharedAccountId: ids.account } });
    expect(await as(other, () => actions.removeLicenseAssignmentAction(seat.id))).toMatchObject({ ok: false });
    // Another company's account cannot use a license that is not shared with it.
    const theirs = await as(other, () =>
      actions.createSharedAccountAction(account({ companyId: ids.hrh, departmentId: null, responsibleId: ids.hrhNext, email: "desk@test.local", name: "Desk" })),
    );
    if (!theirs.ok) throw new Error(theirs.error);
    const service = await import("@/modules/licenses/service");
    await expect(service.assignLicense({ actorLabel: "Test" }, { licenseId: ids.license!, sharedAccountId: theirs.data.id, notes: null })).rejects.toThrow("must belong to the same company");
    // Nor may an account move to a company that cannot use what it holds.
    const shared = await import("@/modules/licenses/shared-accounts");
    await expect(
      shared.updateSharedAccount({ actorLabel: "Test" }, ids.account!, { ...account({ companyId: ids.hrh, departmentId: null }), isActive: true } as never),
    ).rejects.toMatchObject({ fieldErrors: { companyId: expect.stringContaining("Company email") } });
  });

  it("cannot be deleted while holding a license, nor can the person responsible", async () => {
    const actions = await import("@/modules/licenses/actions");
    const people = await import("@/modules/people/service");
    expect(await as(await itAt("cxr"), () => actions.deleteSharedAccountAction(ids.account!))).toMatchObject({
      ok: false,
      error: '"Reservations" still holds 1 license(s). Remove them before deleting it.',
    });
    await expect(people.deletePerson({ actorLabel: "Test" }, ids.cxrLeaver!)).rejects.toThrow("responsible for 1 shared account(s)");
  });
});

describe("the person responsible leaves", () => {
  it("asks for a new one inside the clearance, and leaves the account its license", async () => {
    const assets = await import("@/modules/assets/actions");
    const it = await itAt("cxr");
    const started = await as(it, () => assets.startClearanceAction(ids.cxrLeaver!));
    if (!started.ok) throw new Error(started.error);
    const clearanceId = started.data.id;
    // Only the leaver's own seat is in the clearance.
    const items = await db.clearanceItem.findMany({ where: { clearanceId } });
    expect(items.map((item) => item.kind)).toEqual(["LICENSE"]);
    await as(it, () => assets.verifyClearanceItemAction({ clearanceItemId: items[0]!.id, status: "RECEIVED" }));
    const complete = () => as(it, () => assets.completeClearanceAction(clearanceId, "RESIGNED"));
    expect(await complete()).toMatchObject({ ok: false, error: expect.stringContaining("1 shared account(s) still belong to this employee") });

    const hand = async (responsibleId: string, who = it) =>
      as(who, () => assets.handOverSharedAccountAction({ clearanceId, sharedAccountId: ids.account, responsibleId }));
    expect(await hand(ids.cxrLeaver!)).toMatchObject({ ok: false, fieldErrors: { responsibleId: "Pick someone who still works here." } });
    expect(await hand(ids.cxrGone!)).toMatchObject({ ok: false });
    // Not somebody of a property they do not cover, nor by another property's IT.
    expect(await hand(ids.hrhNext!)).toMatchObject({ ok: false });
    expect(await hand(ids.hrhNext!, await itAt("hrh"))).toMatchObject({ ok: false });
    expect(await hand(ids.cxrNext!)).toMatchObject({ ok: true });
    expect(await hand(ids.cxrNext!)).toMatchObject({ ok: false });

    expect(await complete()).toMatchObject({ ok: true });
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.account } })).toMatchObject({ responsibleId: ids.cxrNext });
    expect(await db.licenseAssignment.findFirstOrThrow({ where: { sharedAccountId: ids.account } })).toMatchObject({ status: "ACTIVE" });
    expect(await db.licenseAssignment.findFirstOrThrow({ where: { personId: ids.cxrLeaver } })).toMatchObject({ status: "REMOVED" });
    expect(await seats()).toEqual({ assigned: 1, available: 2 });
    expect(await db.clearanceItem.findFirstOrThrow({ where: { clearanceId, kind: "SHARED_ACCOUNT" } })).toMatchObject({
      sharedAccountId: ids.account, status: "RECEIVED", comments: "Now looked after by Next Crossroads",
    });
    expect((await db.clearance.findUniqueOrThrow({ where: { id: clearanceId } })).documentId).not.toBeNull();
  });

  it("frees the seat when it is removed, and the address when the account is deleted", async () => {
    const actions = await import("@/modules/licenses/actions");
    const it = await itAt("cxr");
    const seat = await db.licenseAssignment.findFirstOrThrow({ where: { sharedAccountId: ids.account } });
    expect(await as(it, () => actions.removeLicenseAssignmentAction(seat.id))).toMatchObject({ ok: true });
    expect(await seats()).toEqual({ assigned: 0, available: 3 });
    expect(await as(it, () => actions.deleteSharedAccountAction(ids.account!))).toMatchObject({ ok: true });
    expect(await as(it, () => actions.createSharedAccountAction(account({ responsibleId: ids.cxrNext })))).toMatchObject({ ok: true });
  });
});
