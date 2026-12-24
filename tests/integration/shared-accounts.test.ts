import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Shared accounts (SDS Doc 10 Ch4): a team mailbox holds a license seat of its
 * own and lists everyone who uses it. Somebody leaving comes off it once its
 * password is reset, and a leaver's own mailbox can wait, with its license,
 * for the replacement. Checked through the real server actions.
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
    ids[`${code}Post`] = (await db.position.create({ data: { companyId: company.id, name: "Reservations Agent" } })).id;
    for (const [key, firstName] of [["A", "Nora"], ["B", "Omar"], ["C", "Next"], ["Gone", "Gone"]] as const) {
      const person = await db.person.create({
        data: {
          companyId: company.id, firstName, lastName: name, email: `${key.toLowerCase()}-${code}@test.local`, employeeId: `${code}-${key}`,
          isActive: key !== "Gone", departmentId: ids[`${code}Dept`], positionId: ids[`${code}Post`],
        },
      });
      ids[`${code}${key}`] = person.id;
    }
    const it = await db.person.create({ data: { companyId: company.id, firstName: "IT", lastName: name, email: `it-${code}@test.local`, employeeId: `${code}-IT` } });
    await db.systemUser.create({ data: { personId: it.id, systemRoleId: roles.IT_ADMINISTRATOR!, username: `it-${code}`, passwordHash: "x" } });
  }
  const license = await db.license.create({
    data: {
      companyId: ids.cxr!, name: "Company email", licenseType: "PERPETUAL", status: "ACTIVE",
      purchases: { create: { purchaseType: "NEW_PURCHASE", quantity: 4, purchaseDate: new Date("2026-01-01") } },
    },
  });
  ids.license = license.id;
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

const itAt = (code: string) => load("IT_ADMINISTRATOR", ids[code]!);
const RESET = { passwordReset: true, mfaReset: true, detailsGiven: true };
const account = (extra: Record<string, unknown> = {}) => ({
  companyId: ids.cxr, departmentId: ids.cxrDept, name: "Team Inbox", email: "Team.Inbox@test.local", userIds: [ids.cxrA, ids.cxrB], ...extra,
});
const seats = async () => {
  const { getLicenseAvailability } = await import("@/modules/licenses/service");
  const { assigned, available } = await getLicenseAvailability(ids.license!);
  return { assigned, available };
};
const usersOf = async (id: string) =>
  (await db.sharedAccountUser.findMany({ where: { sharedAccountId: id, endedAt: null }, orderBy: { person: { firstName: "asc" } }, include: { person: true } }))
    .map((row) => row.person.firstName);
const seatOf = (where: Record<string, unknown>) =>
  db.licenseAssignment.findFirst({ where: { ...where, licenseId: ids.license, status: { not: "REMOVED" } } });

async function licenses() {
  const [actions, it] = [await import("@/modules/licenses/actions"), await itAt("cxr")];
  return {
    add: (extra?: Record<string, unknown>) => as(it, () => actions.createSharedAccountAction(account(extra))),
    update: (id: string, extra?: Record<string, unknown>) => as(it, () => actions.updateSharedAccountAction(id, account(extra))),
    assign: (holder: Record<string, unknown>) => as(it, () => actions.assignLicenseAction({ licenseId: ids.license, ...holder })),
    close: (id: string, checks: Record<string, unknown> = { signInBlocked: true }) => as(it, () => actions.closeSharedAccountAction(id, { checks })),
    reopen: (id: string) => as(it, () => actions.reopenSharedAccountAction(id)),
    give: (id: string, input: Record<string, unknown>) => as(it, () => actions.giveSharedAccountAction(id, input)),
    remove: (id: string) => as(it, () => actions.deleteSharedAccountAction(id)),
  };
}
async function created(extra?: Record<string, unknown>) {
  const result = await (await licenses()).add(extra);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.data.id;
}

/** A new starter in the reservations position. */
async function hire(key: string) {
  ids[key] = (await db.person.create({
    data: { companyId: ids.cxr!, firstName: key, lastName: "Hire", email: `${key}@test.local`, employeeId: key, departmentId: ids.cxrDept, positionId: ids.cxrPost },
  })).id;
  return ids[key]!;
}

async function clearance(personId: string, code = "cxr") {
  const assets = await import("@/modules/assets/actions");
  const it = await itAt(code);
  const started = await as(it, () => assets.startClearanceAction(personId));
  if (!started.ok) throw new Error(started.error);
  const id = started.data.id;
  return {
    id,
    items: () => db.clearanceItem.findMany({ where: { clearanceId: id }, orderBy: { createdAt: "asc" } }),
    leave: (sharedAccountId: string, input: Record<string, unknown>, who = it) =>
      as(who, () => assets.leaveSharedAccountAction({ clearanceId: id, sharedAccountId, outcome: "IN_USE", checks: RESET, ...input })),
    verify: (clearanceItemId: string, input: Record<string, unknown> = { status: "RECEIVED" }) =>
      as(it, () => assets.verifyClearanceItemAction({ clearanceItemId, ...input })),
    undo: (itemId: string) => as(it, () => assets.undoClearanceItemAction(itemId)),
    cancel: () => as(it, () => assets.cancelClearanceAction(id)),
    complete: () => as(it, () => assets.completeClearanceAction({ clearanceId: id, finalStatus: "RESIGNED" })),
  };
}

describe("shared accounts", () => {
  it("are added once per company, with everyone who uses them", async () => {
    const { add } = await licenses();
    expect(await add({ userIds: [ids.cxrA, ids.cxrGone] })).toMatchObject({ ok: false, fieldErrors: { userIds: "Pick people who still work here." } });
    expect(await add({ departmentId: ids.hrhDept })).toMatchObject({ ok: false, fieldErrors: { departmentId: "Pick a department of this company." } });
    // Somebody of a property they do not cover cannot be picked by its id.
    expect(await add({ userIds: [ids.hrhA] })).toMatchObject({ ok: false, error: "Employee not found." });
    // Listed twice is listed once.
    ids.account = await created({ userIds: [ids.cxrA, ids.cxrB, ids.cxrA] });
    expect(await usersOf(ids.account)).toEqual(["Nora", "Omar"]);
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.account } })).toMatchObject({ email: "team.inbox@test.local", isActive: true, heldSince: null });
    expect(await add({ name: "Again" })).toMatchObject({ ok: false, fieldErrors: { email: "A shared account with this email already exists in this company." } });
    // Not everyone is known on day one, so the list may start empty.
    const empty = await created({ email: "unknown@test.local", userIds: [] });
    expect(await usersOf(empty)).toEqual([]);
    // The database refuses the same person twice at once as well.
    await expect(db.sharedAccountUser.create({ data: { sharedAccountId: ids.account, personId: ids.cxrA! } })).rejects.toThrow();
  });

  it("take one seat however many people use them", async () => {
    const { assign } = await licenses();
    expect(await assign({ personId: ids.cxrB })).toMatchObject({ ok: true });
    expect(await assign({ sharedAccountId: ids.account })).toMatchObject({ ok: true });
    expect(await seats()).toEqual({ assigned: 2, available: 2 });
    expect(await assign({ sharedAccountId: ids.account })).toMatchObject({ ok: false, error: '"Team Inbox" already has a seat on "Company email".' });
    expect(await assign({})).toMatchObject({ ok: false });
    expect(await assign({ personId: ids.cxrC, sharedAccountId: ids.account })).toMatchObject({ ok: false });
    await expect(db.licenseAssignment.create({ data: { licenseId: ids.license! } })).rejects.toThrow();
  });

  it("stay with the people who cover their company", async () => {
    const actions = await import("@/modules/licenses/actions");
    const other = await itAt("hrh");
    const none = { ok: false, error: "Shared account not found." };
    expect(await as(other, () => actions.updateSharedAccountAction(ids.account!, account({ name: "Mine" })))).toMatchObject(none);
    expect(await as(other, () => actions.deleteSharedAccountAction(ids.account!))).toMatchObject(none);
    expect(await as(other, () => actions.closeSharedAccountAction(ids.account!, { checks: { signInBlocked: true } }))).toMatchObject(none);
    expect(await as(other, () => actions.reopenSharedAccountAction(ids.account!))).toMatchObject(none);
    expect(await as(other, () => actions.giveSharedAccountAction(ids.account!, { personId: ids.hrhA, email: "a@test.local" }))).toMatchObject(none);
    expect(await as(other, () => actions.createSharedAccountAction(account({ email: "x@test.local" })))).toMatchObject({ ok: false });
    // Nor may an account move to a company that cannot use what it holds.
    const shared = await import("@/modules/licenses/shared-accounts");
    await expect(
      shared.updateSharedAccount({ actorLabel: "Test" }, ids.account!, { ...account({ companyId: ids.hrh, departmentId: null }), onHold: false } as never),
    ).rejects.toMatchObject({ fieldErrors: { companyId: expect.stringContaining("Company email") } });
  });

  it("need the license rights, checked on the server", async () => {
    const actions = await import("@/modules/licenses/actions");
    const it = await itAt("cxr");
    const without = (...gone: string[]) => ({ ...it, permissions: new Set([...it.permissions].filter((p) => !gone.includes(p))) as User["permissions"] });
    const refused = { ok: false, kind: "authorization" };
    expect(await as(without("licenses.manage"), () => actions.closeSharedAccountAction(ids.account!, { checks: { signInBlocked: true } }))).toMatchObject(refused);
    // Closing one that holds a license also frees the license.
    expect(await as(without("licenses.assignments.manage"), () => actions.closeSharedAccountAction(ids.account!, { checks: { signInBlocked: true } }))).toMatchObject(refused);
    expect(await as(without("licenses.assignments.manage"), () => actions.giveSharedAccountAction(ids.account!, { personId: ids.cxrC, email: "c-cxr@test.local" }))).toMatchObject(refused);
    expect(await seats()).toEqual({ assigned: 2, available: 2 });
  });

  it("ask for the resets before anyone comes off, also outside a clearance", async () => {
    const { update } = await licenses();
    const onlyOmar = { userIds: [ids.cxrB] };
    const steps = { ok: false, fieldErrors: { checks: "Tick each step once it is done." } };
    expect(await update(ids.account!, onlyOmar)).toMatchObject(steps);
    expect(await update(ids.account!, { ...onlyOmar, checks: { passwordReset: true, mfaReset: true } })).toMatchObject(steps);
    expect(await update(ids.account!, { ...onlyOmar, checks: { passwordReset: true, detailsGiven: true } })).toMatchObject(steps);
    expect(await usersOf(ids.account!)).toEqual(["Nora", "Omar"]);
    expect(await update(ids.account!, { ...onlyOmar, checks: RESET })).toMatchObject({ ok: true });
    expect(await usersOf(ids.account!)).toEqual(["Omar"]);
    // Adding needs no reset, and who used it before stays on record.
    expect(await update(ids.account!, { userIds: [ids.cxrA, ids.cxrB, ids.cxrC] })).toMatchObject({ ok: true });
    expect(await db.sharedAccountUser.count({ where: { sharedAccountId: ids.account, personId: ids.cxrA } })).toBe(2);
    // Somebody listed by mistake never had the password.
    expect(await update(ids.account!, { checks: { neverHadAccess: true } })).toMatchObject({ ok: true });
    expect(await usersOf(ids.account!)).toEqual(["Nora", "Omar"]);
    const said = await db.auditEvent.findMany({ where: { targetId: ids.account }, orderBy: { occurredAt: "asc" } });
    expect(said.map((event) => event.action)).toEqual([
      'Created shared account "Team Inbox" (team.inbox@test.local), used by Nora Crossroads and Omar Crossroads',
      'Took Nora Crossroads off shared account "Team Inbox". Password and MFA reset. New details given to Omar Crossroads.',
      'Added Nora Crossroads and Next Crossroads to shared account "Team Inbox"',
      'Took Next Crossroads off shared account "Team Inbox". Listed by mistake; they never had the sign-in details.',
    ]);
    // Saving with nothing changed records nothing.
    expect(await update(ids.account!)).toMatchObject({ ok: true });
    expect(await db.auditEvent.count({ where: { targetId: ids.account } })).toBe(4);
  });

  it("keep people from being deleted while they use one", async () => {
    const people = await import("@/modules/people/service");
    await expect(people.deletePerson({ actorLabel: "Test" }, ids.cxrA!)).rejects.toThrow("still uses 1 shared account");
    expect(await (await licenses()).remove(ids.account!)).toMatchObject({ ok: false, error: expect.stringContaining("still holds 1 license.") });
  });
});

describe("somebody on a shared account leaves", () => {
  it("comes off it once the password is reset, and the rest carry on", async () => {
    const c = await clearance(ids.cxrB!);
    const [seat] = await c.items();
    expect((await c.items()).map((item) => item.kind)).toEqual(["LICENSE"]);
    expect(await c.verify(seat!.id)).toMatchObject({ ok: true });
    expect(await c.complete()).toMatchObject({ ok: false, error: expect.stringContaining("still uses 1 shared account") });
    expect(await c.leave(ids.account!, { checks: { passwordReset: true, mfaReset: true } })).toMatchObject({ ok: false, fieldErrors: { checks: expect.any(String) } });
    // Nora still uses it, so it can be neither closed nor put on hold.
    for (const outcome of ["ON_HOLD", "CLOSED"]) {
      expect(await c.leave(ids.account!, { outcome, checks: { signInBlocked: true } })).toMatchObject({ ok: false, error: '"Team Inbox" is still used by Nora Crossroads.' });
    }
    expect(await c.leave(ids.account!, { newUserIds: [ids.cxrB] })).toMatchObject({ ok: false });
    expect(await c.leave(ids.account!, { newUserIds: [ids.hrhA] })).toMatchObject({ ok: false, error: "Employee not found." });
    expect(await c.leave(ids.account!, {}, await itAt("hrh"))).toMatchObject({ ok: false, error: "Clearance not found." });
    expect(await c.leave(ids.account!, {})).toMatchObject({ ok: true });
    // Twice does nothing more.
    expect(await c.leave(ids.account!, {})).toMatchObject({ ok: false });
    expect(await usersOf(ids.account!)).toEqual(["Nora"]);
    expect(await c.complete()).toMatchObject({ ok: true });
    expect(await seatOf({ sharedAccountId: ids.account })).not.toBeNull();
    expect(await seatOf({ personId: ids.cxrB })).toBeNull();
    expect(await seats()).toEqual({ assigned: 1, available: 3 });
    expect((await c.items()).find((item) => item.kind === "SHARED_ACCOUNT")).toMatchObject({
      status: "RECEIVED",
      comments: expect.stringMatching(/^Password and MFA reset\. New details given to Nora Crossroads\. Done by IT Crossroads on \d{4}-\d\d-\d\d\.$/),
    });
    expect((await db.clearance.findUniqueOrThrow({ where: { id: c.id } })).documentId).not.toBeNull();
  });

  it("as the last one, hands it to somebody new", async () => {
    const id = await created({ email: "last@test.local", name: "Last", userIds: [await hire("solo")] });
    const c = await clearance(ids.solo!);
    expect(await c.leave(id, {})).toMatchObject({ ok: false, fieldErrors: { userIds: "Pick who uses it now." } });
    expect(await c.leave(id, { newUserIds: [ids.cxrC] })).toMatchObject({ ok: true });
    expect(await usersOf(id)).toEqual(["Next"]);
    expect(await c.complete()).toMatchObject({ ok: true });
  });

  it("as the last one, can leave it on hold or closed", async () => {
    const { assign } = await licenses();
    for (const [outcome, held] of [["ON_HOLD", true], ["CLOSED", false]] as const) {
      const personId = await hire(`last-${outcome.toLowerCase()}`);
      const id = await created({ email: `${outcome}@test.local`, name: outcome, userIds: [personId] });
      expect(await assign({ sharedAccountId: id })).toMatchObject({ ok: true });
      const before = await seats();
      const c = await clearance(personId);
      expect(await c.leave(id, { outcome })).toMatchObject({ ok: false, fieldErrors: { checks: "Tick this once sign-in is blocked." } });
      expect(await c.leave(id, { outcome, checks: { signInBlocked: true } })).toMatchObject({ ok: true });
      expect(await usersOf(id)).toEqual([]);
      const row = await db.sharedAccount.findUniqueOrThrow({ where: { id } });
      expect(row).toMatchObject({ isActive: held, heldFromId: held ? personId : null, heldPositionId: held ? ids.cxrPost : null });
      expect(!!row.heldSince).toBe(held);
      expect((await seats()).assigned).toBe(before.assigned - (held ? 0 : 1));
      expect((await c.items())[0]).toMatchObject({ status: held ? "KEPT" : "RECEIVED" });
      expect(await c.complete()).toMatchObject({ ok: true });
      ids[outcome] = id;
    }
    // On hold ends when somebody uses it again.
    const { update, close } = await licenses();
    expect(await update(ids.ON_HOLD!, { email: "on_hold@test.local", name: "ON_HOLD", userIds: [ids.cxrC] })).toMatchObject({ ok: true });
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.ON_HOLD } })).toMatchObject({ heldSince: null, heldFromId: null, heldPositionId: null });
    expect(await close(ids.ON_HOLD!, {})).toMatchObject({ ok: false });
    expect(await close(ids.ON_HOLD!)).toMatchObject({ ok: true });
    expect(await seats()).toEqual({ assigned: 1, available: 3 });
  });

  it("from another property's account: closing it is left to that property", async () => {
    // Group IT listed a Hard Rock colleague on a Crossroads account.
    const id = await created({ email: "group@test.local", name: "Group", userIds: [] });
    await db.sharedAccountUser.create({ data: { sharedAccountId: id, personId: ids.hrhB! } });
    const c = await clearance(ids.hrhB!, "hrh");
    expect(await c.leave(id, { outcome: "CLOSED", checks: { signInBlocked: true } })).toMatchObject({ ok: false, error: "Shared account not found." });
    expect(await c.leave(id, { outcome: "ON_HOLD", checks: { signInBlocked: true } })).toMatchObject({ ok: true });
    // Their position belongs to Hard Rock, so it is no match at Crossroads.
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id } })).toMatchObject({ heldPositionId: null, heldFromId: ids.hrhB });
    expect(await c.complete()).toMatchObject({ ok: true });
    expect(await (await licenses()).close(id)).toMatchObject({ ok: true });
  });
});

describe("a leaver's own mailbox, kept for the replacement", () => {
  const KEEP = { status: "KEPT", keptEmail: "Agent.One@test.local", signInBlocked: true };

  it("waits on hold with its license once the clearance completes", async () => {
    const { assign } = await licenses();
    const leaver = await hire("agent");
    await assign({ personId: leaver });
    const before = await seats();

    // Cancelling changes nothing.
    const cancelled = await clearance(leaver);
    const [first] = await cancelled.items();
    expect(await cancelled.verify(first!.id, { ...KEEP, signInBlocked: false })).toMatchObject({ ok: false, fieldErrors: { signInBlocked: expect.any(String) } });
    expect(await cancelled.verify(first!.id, { ...KEEP, keptEmail: undefined })).toMatchObject({ ok: false, fieldErrors: { keptEmail: expect.any(String) } });
    expect(await cancelled.verify(first!.id, { ...KEEP, keptEmail: "team.inbox@test.local" })).toMatchObject({ ok: false, fieldErrors: { keptEmail: expect.stringContaining('"Team Inbox"') } });
    expect(await cancelled.verify(first!.id, KEEP)).toMatchObject({ ok: true });
    expect(await seatOf({ personId: leaver })).not.toBeNull();
    expect(await cancelled.cancel()).toMatchObject({ ok: true });
    expect(await db.sharedAccount.count({ where: { email: "agent.one@test.local" } })).toBe(0);

    const c = await clearance(leaver);
    const [item] = await c.items();
    // Chosen the wrong way, then again.
    expect(await c.verify(item!.id)).toMatchObject({ ok: true });
    expect(await c.undo(item!.id)).toMatchObject({ ok: true });
    expect(await c.complete()).toMatchObject({ ok: false });
    expect(await c.verify(item!.id, KEEP)).toMatchObject({ ok: true });
    expect(await c.complete()).toMatchObject({ ok: true });

    const held = await db.sharedAccount.findFirstOrThrow({ where: { email: "agent.one@test.local" } });
    ids.held = held.id;
    expect(held).toMatchObject({ name: "agent Hire", companyId: ids.cxr, departmentId: ids.cxrDept, heldFromId: leaver, heldPositionId: ids.cxrPost, isActive: true });
    expect(held.heldSince).not.toBeNull();
    expect(await seatOf({ personId: leaver })).toBeNull();
    expect(await seatOf({ sharedAccountId: ids.held })).toMatchObject({ status: "ACTIVE" });
    // The seat is still in use, and never was free in between.
    expect(await seats()).toEqual(before);
    expect(await db.person.findUniqueOrThrow({ where: { id: leaver } })).toMatchObject({ isActive: false, employmentStatus: "RESIGNED" });
    const { reportDefinitions } = await import("@/modules/reports/definitions").then((m) => ({ reportDefinitions: Object.values(m).flat().filter((d) => (d as { key?: string })?.key === "clearances") as { run: (u: User, f?: unknown) => Promise<{ rows: string[][] }> }[] }));
    const report = await reportDefinitions[0]!.run(await itAt("cxr"));
    expect(report.rows.find((row) => row[0] === "agent Hire")!.at(-1)).toBe("None");
  });

  it("is pointed out for the same position and department only", async () => {
    const { heldForPosition } = await import("@/modules/licenses/shared-accounts");
    const at = async (extra: Record<string, unknown> = {}) =>
      (await heldForPosition({ companyId: ids.cxr!, departmentId: ids.cxrDept!, positionId: ids.cxrPost!, ...extra })).map((row) => row.id);
    expect(await at()).toEqual([ids.held]);
    expect(await at({ positionId: null })).toEqual([]);
    expect(await at({ departmentId: null })).toEqual([]);
    expect(await at({ companyId: ids.hrh, positionId: ids.hrhPost, departmentId: ids.hrhDept })).toEqual([]);
  });

  it("goes to the replacement with its license and new address", async () => {
    const { give, assign } = await licenses();
    const next = await hire("starter");
    const input = { personId: next, email: "starter.renamed@test.local" };
    expect(await give(ids.account!, input)).toMatchObject({ ok: false, error: '"Team Inbox" is not on hold.' });
    expect(await give(ids.held!, { ...input, personId: ids.cxrGone })).toMatchObject({ ok: false, fieldErrors: { personId: expect.any(String) } });
    expect(await give(ids.held!, { ...input, personId: ids.hrhA })).toMatchObject({ ok: false, error: "Employee not found." });
    expect(await give(ids.held!, { ...input, email: "c-cxr@test.local" })).toMatchObject({ ok: false, fieldErrors: { email: expect.stringContaining("Next Crossroads") } });
    // A company the license is not for cannot take it either.
    const shared = await import("@/modules/licenses/shared-accounts");
    await expect(shared.giveSharedAccount({ actorLabel: "Test" }, ids.held!, { personId: ids.hrhA!, email: "a-hrh@test.local" })).rejects.toMatchObject({ fieldErrors: { personId: expect.stringContaining("cannot use Company email") } });
    // Given a new license by mistake first.
    await assign({ personId: next });
    expect(await give(ids.held!, input)).toMatchObject({ ok: false, fieldErrors: { personId: expect.stringContaining("already has Company email") } });
    const actions = await import("@/modules/licenses/actions");
    await as(await itAt("cxr"), async () => actions.removeLicenseAssignmentAction((await seatOf({ personId: next }))!.id));
    // Their email is a people record, so that right is needed to change it.
    const it = await itAt("cxr");
    const limited = { ...it, permissions: new Set([...it.permissions].filter((p) => p !== "people.manage")) as User["permissions"] };
    expect(await as(limited, () => actions.giveSharedAccountAction(ids.held!, input))).toMatchObject({ ok: false, fieldErrors: { email: expect.any(String) } });

    const before = await seats();
    // Two at once: one of them gets it.
    const both = await Promise.all([
      shared.giveSharedAccount({ actorLabel: "Test" }, ids.held!, input).then(() => true, () => false),
      shared.giveSharedAccount({ actorLabel: "Test" }, ids.held!, { personId: ids.cxrC!, email: "c-cxr@test.local" }).then(() => true, () => false),
    ]);
    expect(both.filter(Boolean)).toHaveLength(1);
    const winner = both[0] ? next : ids.cxrC!;
    expect(await seats()).toEqual(before);
    expect(await seatOf({ personId: winner })).toMatchObject({ status: "ACTIVE" });
    expect(await seatOf({ sharedAccountId: ids.held })).toBeNull();
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.held } })).toMatchObject({ isActive: false, heldSince: null, givenToId: winner, heldFromId: ids.agent });
    if (both[0]) expect(await db.person.findUniqueOrThrow({ where: { id: next } })).toMatchObject({ email: "starter.renamed@test.local" });
    ids.winner = winner;
  });

  it("can be kept again when the replacement leaves too, under the same address", async () => {
    const c = await clearance(ids.winner!);
    for (const item of await c.items()) expect(await c.verify(item.id, KEEP)).toMatchObject({ ok: true });
    for (const row of await db.sharedAccountUser.findMany({ where: { personId: ids.winner, endedAt: null } })) {
      await c.leave(row.sharedAccountId, { newUserIds: [ids.cxrA] });
    }
    expect(await c.complete()).toMatchObject({ ok: true });
    // The same record, on hold again, now from the second person.
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.held } })).toMatchObject({ isActive: true, heldFromId: ids.winner, givenToId: null, givenAt: null });
    expect(await db.sharedAccount.count({ where: { email: "agent.one@test.local" } })).toBe(1);
  });

  it("can be released instead, reopened, and deleted", async () => {
    const { close, reopen, remove, update, add } = await licenses();
    const before = await seats();
    expect(await close(ids.held!)).toMatchObject({ ok: true });
    expect((await seats()).available).toBe(before.available + 1);
    expect(await close(ids.held!)).toMatchObject({ ok: false, error: expect.stringContaining("already closed") });
    expect(await update(ids.held!, { email: "agent.one@test.local" })).toMatchObject({ ok: false, error: expect.stringContaining("Reopen it") });
    expect(await add({ email: "agent.one@test.local" })).toMatchObject({ ok: false, fieldErrors: { email: expect.stringContaining("Reopen that one") } });
    expect(await reopen(ids.held!)).toMatchObject({ ok: true });
    expect(await reopen(ids.held!)).toMatchObject({ ok: false });
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: ids.held } })).toMatchObject({ isActive: true, heldSince: null });
    expect(await remove(ids.held!)).toMatchObject({ ok: true });
    expect(await add({ email: "agent.one@test.local", userIds: [] })).toMatchObject({ ok: true });
  });

  it("can be entered by hand, for one already waiting today", async () => {
    const { add, update } = await licenses();
    const held = { onHold: true, userIds: [], email: "waiting@test.local", name: "Waiting", heldPositionId: ids.cxrPost };
    expect(await add({ ...held, heldSince: "2999-01-01" })).toMatchObject({ ok: false, fieldErrors: { heldSince: expect.any(String) } });
    expect(await add({ ...held, userIds: [ids.cxrA] })).toMatchObject({ ok: false, fieldErrors: { userIds: expect.any(String) } });
    expect(await add({ ...held, heldPositionId: ids.hrhPost })).toMatchObject({ ok: false, fieldErrors: { heldPositionId: expect.any(String) } });
    const old = new Date(Date.now() - 61 * 86_400_000).toISOString().slice(0, 10);
    const id = await created({ ...held, heldSince: old });
    const { overdueHoldWhere, daysOnHold } = await import("@/modules/licenses/shared-accounts");
    const overdue = () => db.sharedAccount.findMany({ where: overdueHoldWhere(), select: { id: true, heldSince: true } });
    const rows = await overdue();
    expect(rows.map((row) => row.id)).toEqual([id]);
    expect(daysOnHold(rows[0]!.heldSince!)).toBeGreaterThanOrEqual(61);
    // Putting one in use on hold needs its sign-in blocked first.
    const used = { email: "team@test.local", name: "Team", userIds: [ids.cxrA] };
    const team = await created(used);
    expect(await update(team, { ...used, onHold: true, userIds: [] })).toMatchObject({ ok: false, fieldErrors: { checks: expect.any(String) } });
    expect(await update(team, { ...used, onHold: true, userIds: [], checks: { signInBlocked: true } })).toMatchObject({ ok: true });
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: team } })).toMatchObject({ heldFromId: ids.cxrA, heldPositionId: ids.cxrPost });
    // Saving it again the same day leaves the clock alone.
    const since = (await db.sharedAccount.findUniqueOrThrow({ where: { id: team } })).heldSince!;
    expect(await update(team, { ...used, onHold: true, userIds: [], heldSince: since.toISOString().slice(0, 10), heldPositionId: ids.cxrPost })).toMatchObject({ ok: true });
    expect((await db.sharedAccount.findUniqueOrThrow({ where: { id: team } })).heldSince).toEqual(since);
    // The position it waits for can still be deleted.
    const org = await import("@/modules/organization/service");
    const spare = await db.position.create({ data: { companyId: ids.cxr!, name: "Spare" } });
    await db.sharedAccount.update({ where: { id: team }, data: { heldPositionId: spare.id } });
    await org.deletePosition({ actorLabel: "Test" }, spare.id);
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: team } })).toMatchObject({ heldPositionId: null });
  });

  it("keeps a suspended license as well, and several under one address", async () => {
    const second = await db.license.create({
      data: {
        companyId: ids.cxr!, name: "Design suite", licenseType: "PERPETUAL", status: "ACTIVE",
        purchases: { create: { purchaseType: "NEW_PURCHASE", quantity: 1, purchaseDate: new Date("2026-01-01") } },
      },
    });
    const leaver = await hire("double");
    const { assign } = await licenses();
    expect(await assign({ personId: leaver })).toMatchObject({ ok: true });
    await db.licenseAssignment.create({ data: { licenseId: second.id, personId: leaver, status: "SUSPENDED" } });
    const c = await clearance(leaver);
    const items = await c.items();
    expect(items).toHaveLength(2);
    for (const item of items) expect(await c.verify(item.id, { ...KEEP, keptEmail: "double@test.local" })).toMatchObject({ ok: true });
    expect(await c.complete()).toMatchObject({ ok: true });
    const held = await db.sharedAccount.findFirstOrThrow({ where: { email: "double@test.local" }, include: { licenseAssignments: { orderBy: { status: "asc" } } } });
    expect(held.licenseAssignments.map((seat) => seat.status)).toEqual(["ACTIVE", "SUSPENDED"]);
  });
});

describe("a shared account that is somebody's primary email", () => {
  const WARNED = (text: string) => ({ ok: false, fieldErrors: { sharedEmail: expect.stringContaining(text) } });
  beforeAll(async () => {
    for (const key of ["Pia", "Raj", "Sam"]) await hire(key);
  });

  it("can be put back in use for several people, changing nobody's primary email", async () => {
    const { add, update, assign, give } = await licenses();
    const made = await add({ name: "Old hand", email: "old.hand@test.local", onHold: true, userIds: [], heldPositionId: ids.cxrPost });
    const id = made.ok ? made.data.id : "";
    await db.licensePurchase.create({ data: { licenseId: ids.license!, purchaseType: "ADDITIONAL_SEATS", quantity: 5, purchaseDate: new Date("2026-02-01") } });
    expect(await assign({ sharedAccountId: id })).toMatchObject({ ok: true });
    const before = await seats();
    const emails = async () => (await db.person.findMany({ orderBy: { id: "asc" }, select: { email: true } })).map((row) => row.email);
    const primary = await emails();
    expect(await update(id, { name: "Front desk", email: "front.desk@test.local", userIds: [ids.Pia, ids.Raj] })).toMatchObject({ ok: true });
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id } })).toMatchObject({ isActive: true, heldSince: null, heldPositionId: null, givenToId: null, email: "front.desk@test.local" });
    expect(await usersOf(id)).toEqual(["Pia", "Raj"]);
    expect(await seats()).toEqual(before);
    expect(await seatOf({ sharedAccountId: id })).toMatchObject({ status: "ACTIVE" });
    expect(await emails()).toEqual(primary);
    expect(await give(id, { personId: ids.Sam, email: "sam@test.local" })).toMatchObject({ ok: false, error: expect.stringContaining("not on hold") });
    const said = (await db.auditEvent.findMany({ where: { targetId: id }, select: { action: true } })).map((row) => row.action);
    expect(said).toContain('Took shared account "Front desk" off hold, now used by Pia Hire and Raj Hire');
    expect(said).toContain('Updated shared account "Front desk". Email changed from old.hand@test.local to front.desk@test.local.');
    ids.desk = id;
  });

  it("is warned about when a person gets that address, and can still be saved", async () => {
    const people = await import("@/modules/people/actions");
    const it = await itAt("cxr");
    const input = (extra: Record<string, unknown> = {}) => ({
      companyId: ids.cxr, departmentId: ids.cxrDept, positionId: ids.cxrPost, employeeId: "desk-1", firstName: "Desk", lastName: "One", email: "Front.Desk@test.local", ...extra,
    });
    const text = "front.desk@test.local is a shared account.";
    expect(await as(it, () => people.createPersonAction(input()))).toMatchObject(WARNED(text));
    expect(await as(it, () => people.quickCreatePersonAction(input()))).toMatchObject(WARNED(text));
    expect(await db.person.count({ where: { employeeId: "desk-1" } })).toBe(0);
    const made = await as(it, () => people.createPersonAction(input({ sharedEmailOk: true })));
    expect(made).toMatchObject({ ok: true });
    const id = made.ok ? made.data.id : "";
    // Saved before, so other changes do not ask again.
    expect(await as(it, () => people.updatePersonAction(id, input({ phone: "123" })))).toMatchObject({ ok: true });
    expect(await as(it, () => people.updatePersonAction(id, input({ email: "desk.one@test.local" })))).toMatchObject({ ok: true });
    expect(await as(it, () => people.updatePersonAction(id, input()))).toMatchObject(WARNED(text));
    // Theirs alone, on hold or closed: nobody else reads it.
    const accounts = await import("@/modules/licenses/shared-email");
    const quiet = (personId: string | null) => accounts.warnIfPrimaryIsShared("front.desk@test.local", personId, undefined).then(() => true, () => false);
    expect(await quiet(id)).toBe(false);
    await db.sharedAccountUser.updateMany({ where: { sharedAccountId: ids.desk }, data: { endedAt: new Date() } });
    expect(await quiet(id)).toBe(false);
    await db.sharedAccountUser.create({ data: { sharedAccountId: ids.desk!, personId: id } });
    expect(await quiet(id)).toBe(true);
    expect(await quiet(null)).toBe(false);
    await db.sharedAccount.update({ where: { id: ids.desk }, data: { heldSince: new Date() } });
    expect(await quiet(null)).toBe(true);
    await db.sharedAccount.update({ where: { id: ids.desk }, data: { heldSince: null } });
    ids.deskOne = id;
  });

  it("is warned about when the account is saved", async () => {
    const { add, update } = await licenses();
    const text = "pia.own@test.local is the primary email of Pia Hire.";
    await db.person.update({ where: { id: ids.Pia }, data: { email: "pia.own@test.local" } });
    const input = { name: "Own", email: "Pia.Own@test.local" };
    expect(await add({ ...input, userIds: [] })).toMatchObject(WARNED(text));
    expect(await add({ ...input, userIds: [ids.Raj] })).toMatchObject(WARNED(text));
    expect(await db.sharedAccount.count({ where: { email: "pia.own@test.local" } })).toBe(0);
    // Only them on it is fine; a second person is not.
    const made = await add({ ...input, userIds: [ids.Pia] });
    expect(made).toMatchObject({ ok: true });
    const id = made.ok ? made.data.id : "";
    const both = { ...input, userIds: [ids.Pia, ids.Raj] };
    expect(await update(id, both)).toMatchObject(WARNED(text));
    expect(await usersOf(id)).toEqual(["Pia"]);
    expect(await update(id, { ...both, sharedEmailOk: true })).toMatchObject({ ok: true });
    // Known by now.
    expect(await update(id, { ...both, name: "Renamed" })).toMatchObject({ ok: true });
    // Off hold is asked again: nobody could read it until then.
    expect(await update(id, { ...input, onHold: true, userIds: [], checks: { signInBlocked: true } })).toMatchObject({ ok: true });
    expect(await update(id, both)).toMatchObject(WARNED(text));
    // Another property's person is not named.
    const other = await add({ name: "Elsewhere", email: "a-hrh@test.local", userIds: [ids.Raj] });
    expect(other).toMatchObject(WARNED("the primary email of somebody at another property."));
    expect(JSON.stringify(other)).not.toContain("Nora");
  });

  it("is warned about when a mailbox on hold is given as somebody's own", async () => {
    const { give } = await licenses();
    const held = await created({ name: "Waiting", email: "sm.waiting@test.local", onHold: true, userIds: [] });
    const input = { personId: ids.Sam, email: "sm.shared@test.local" };
    await created({ name: "B shared", email: "sm.shared@test.local", userIds: [ids.Raj] });
    expect(await give(held, input)).toMatchObject(WARNED("sm.shared@test.local is a shared account."));
    expect(await db.sharedAccount.findUniqueOrThrow({ where: { id: held } })).toMatchObject({ isActive: true, givenToId: null });
    expect(await give(held, { ...input, sharedEmailOk: true })).toMatchObject({ ok: true });
    expect(await db.person.findUniqueOrThrow({ where: { id: ids.Sam } })).toMatchObject({ email: "sm.shared@test.local" });
  });

  it("is warned about when an employee is created from a request", async () => {
    const { createRequestedForPersonAction } = await import("@/modules/requests/actions");
    const requestType = await db.requestType.findFirstOrThrow();
    const workflow = await db.workflow.create({ data: { companyId: ids.cxr!, name: "Access" } });
    const form = await db.form.create({ data: { companyId: ids.cxr!, name: "Access", slug: "sa-access", requestTypeId: requestType.id, workflowId: workflow.id } });
    const version = await db.formVersion.create({ data: { formId: form.id, versionNumber: 1 } });
    const request = await db.request.create({
      data: {
        requestNumber: "SA-1", companyId: ids.cxr!, formId: form.id, formVersionId: version.id,
        requesterName: "Pia Hire", requesterEmail: "pia@test.local",
        requestedForName: "Req Person", requestedForEmail: "sm.shared@test.local", requestedForEmployeeId: "req-1", requestedForDepartmentId: ids.cxrDept,
        requestedForPosition: "Brand new position", fieldData: {},
      },
    });
    // Somebody already has that primary email, so another shared address.
    await created({ name: "Req shared", email: "req.shared@test.local", userIds: [ids.Raj] });
    const it = await itAt("cxr");
    const input = { email: "req.shared@test.local" };
    expect(await as(it, () => createRequestedForPersonAction(request.id, input))).toMatchObject(WARNED("req.shared@test.local is a shared account."));
    expect(await db.position.count({ where: { name: "Brand new position" } })).toBe(0);
    expect(await as(it, () => createRequestedForPersonAction(request.id, { ...input, sharedEmailOk: true }))).toMatchObject({ ok: true });
    expect(await db.person.count({ where: { employeeId: "req-1", email: "req.shared@test.local" } })).toBe(1);
  });
});
