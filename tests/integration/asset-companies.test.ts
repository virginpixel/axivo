import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Assets across companies (SDS Doc 11 Ch2): what one property owns may sit at
 * another, or be held by its staff, for every company the user covers and no
 * other. Checked through the real server actions.
 */

const DB_NAME = "axivo_integration_asset_companies";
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
let both: User;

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
  const role = await db.systemRole.findFirstOrThrow({ where: { key: "IT_ADMINISTRATOR" } });
  for (const [code, name] of [["cxr", "Crossroads"], ["hrh", "Hard Rock Hotel"], ["saii", "SAii Lagoon"]] as const) {
    const company = await org.createCompany({ actorLabel: "Test" }, { name, description: null, timezone: "UTC", currency: "USD" });
    ids[code] = company.id;
    ids[`${code}Dept`] = (await db.department.create({ data: { companyId: company.id, name: "Front Office" } })).id;
    ids[`${code}Loc`] = (await db.location.create({ data: { companyId: company.id, name: `${name} store` } })).id;
    ids[`${code}Person`] = (await db.person.create({
      data: { companyId: company.id, firstName: "Staff", lastName: name, email: `${code}@test.local`, employeeId: `${code}-1` },
    })).id;
  }
  ids.hrhClosed = (await db.location.create({ data: { companyId: ids.hrh!, name: "Closed store", isActive: false } })).id;
  ids.category = (await db.assetCategory.create({ data: { name: "Test laptops" } })).id;
  // Works at Crossroads and also covers Hard Rock Hotel, but not SAii Lagoon.
  const it = await db.person.create({ data: { companyId: ids.cxr!, firstName: "IT", lastName: "Two", email: "it@test.local", employeeId: "IT-2" } });
  const account = await db.systemUser.create({ data: { personId: it.id, systemRoleId: role.id, username: "it-two", passwordHash: "x" } });
  for (const code of ["cxr", "hrh"]) await db.systemUserCompany.create({ data: { systemUserId: account.id, companyId: ids[code]! } });
  both = await load("IT_ADMINISTRATOR", ids.cxr!);
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

let serial = 0;
function assetInput(extra: Record<string, unknown> = {}) {
  serial += 1;
  return { companyId: ids.cxr, categoryId: ids.category, name: `Laptop ${serial}`, assetTag: `T-${serial}`, ...extra };
}

async function newAsset(extra: Record<string, unknown> = {}): Promise<string> {
  const { createAssetAction } = await import("@/modules/assets/actions");
  const result = await as(both, () => createAssetAction(assetInput(extra)));
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.data.id;
}

const at = async (id: string) => (await db.asset.findUniqueOrThrow({ where: { id }, select: { companyId: true, locationId: true } }));

describe("where an asset sits", () => {
  it("may be a location of another company the user covers", async () => {
    const id = await newAsset({ locationId: ids.hrhLoc });
    expect(await at(id)).toEqual({ companyId: ids.cxr, locationId: ids.hrhLoc });
  });

  it("is refused at a company the user does not cover, or a disabled location", async () => {
    const { createAssetAction, updateAssetAction, transferAssetAction } = await import("@/modules/assets/actions");
    const id = await newAsset();
    for (const locationId of [ids.saiiLoc, ids.hrhClosed]) {
      expect((await as(both, () => createAssetAction(assetInput({ locationId })))).ok).toBe(false);
      expect((await as(both, () => updateAssetAction(id, assetInput({ locationId })))).ok).toBe(false);
      expect((await as(both, () => transferAssetAction({ assetId: id, locationId }))).ok).toBe(false);
    }
    expect((await at(id)).locationId).toBeNull();
  });

  it("can be changed by an edit or a transfer without changing the owner", async () => {
    const { updateAssetAction, transferAssetAction } = await import("@/modules/assets/actions");
    const id = await newAsset();
    expect((await as(both, () => updateAssetAction(id, assetInput({ locationId: ids.hrhLoc })))).ok).toBe(true);
    expect(await at(id)).toEqual({ companyId: ids.cxr, locationId: ids.hrhLoc });
    expect((await as(both, () => transferAssetAction({ assetId: id, locationId: ids.cxrLoc }))).ok).toBe(true);
    expect((await as(both, () => transferAssetAction({ assetId: id, locationId: ids.hrhLoc }))).ok).toBe(true);
    expect(await at(id)).toEqual({ companyId: ids.cxr, locationId: ids.hrhLoc });
  });

  it("stays as it is when someone else put it where the user does not cover", async () => {
    const { updateAssetAction } = await import("@/modules/assets/actions");
    const id = await newAsset();
    await db.asset.update({ where: { id }, data: { locationId: ids.saiiLoc } });
    expect((await as(both, () => updateAssetAction(id, assetInput({ locationId: ids.saiiLoc })))).ok).toBe(true);
    expect((await at(id)).locationId).toBe(ids.saiiLoc);
  });
});

describe("who holds an asset", () => {
  it("may be a person or a department of another company the user covers", async () => {
    const { assignAssetAction } = await import("@/modules/assets/actions");
    const forPerson = await newAsset();
    const forDepartment = await newAsset();
    expect((await as(both, () => assignAssetAction({ assetId: forPerson, personId: ids.hrhPerson }))).ok).toBe(true);
    expect((await as(both, () => assignAssetAction({ assetId: forDepartment, departmentId: ids.hrhDept }))).ok).toBe(true);
    expect((await at(forPerson)).companyId).toBe(ids.cxr);
  });

  it("is refused for a company the user does not cover", async () => {
    const { assignAssetAction, transferAssetAction } = await import("@/modules/assets/actions");
    const id = await newAsset();
    expect((await as(both, () => assignAssetAction({ assetId: id, personId: ids.saiiPerson }))).ok).toBe(false);
    expect((await as(both, () => assignAssetAction({ assetId: id, departmentId: ids.saiiDept }))).ok).toBe(false);
    expect((await as(both, () => transferAssetAction({ assetId: id, personId: ids.saiiPerson }))).ok).toBe(false);
    expect((await as(both, () => transferAssetAction({ assetId: id, companyId: ids.saii }))).ok).toBe(false);
    expect(await db.assetAssignment.count({ where: { assetId: id } })).toBe(0);
  });
});

describe("where a network device or a subnet sits", () => {
  let serialDevice = 0;
  async function deviceInput(extra: Record<string, unknown> = {}) {
    serialDevice += 1;
    const type = await db.infraDeviceType.findFirstOrThrow({ where: { kind: "NETWORK", isActive: true } });
    return { companyId: ids.cxr, typeId: type.id, name: `SW-${serialDevice}`, ...extra };
  }
  const place = async (id: string) => db.infraDevice.findUniqueOrThrow({ where: { id }, select: { companyId: true, locationId: true } });

  it("lets a device sit at another covered company, and records the move", async () => {
    const { createDeviceAction, updateDeviceAction } = await import("@/modules/infrastructure/actions");
    const input = await deviceInput({ locationId: ids.cxrLoc });
    const made = await as(both, () => createDeviceAction(input));
    if (!made.ok) throw new Error(JSON.stringify(made));
    // The same name in both companies: the log has to say which one.
    const twin = await db.location.create({ data: { companyId: ids.hrh!, name: "Crossroads store" } });
    expect((await as(both, () => updateDeviceAction(made.data.id, { ...input, locationId: twin.id }))).ok).toBe(true);
    expect(await place(made.data.id)).toEqual({ companyId: ids.cxr, locationId: twin.id });
    const event = await db.auditEvent.findFirstOrThrow({
      where: { targetId: made.data.id, eventType: "device.updated" },
      include: { fieldChanges: true },
    });
    expect(event.fieldChanges.map((c) => [c.field, c.previousValue, c.newValue])).toEqual([
      ["location", "Crossroads store", "Crossroads store (Hard Rock Hotel)"],
    ]);
  });

  it("refuses a device at a company the user does not cover, or a disabled location", async () => {
    const { createDeviceAction, updateDeviceAction } = await import("@/modules/infrastructure/actions");
    const input = await deviceInput();
    const made = await as(both, () => createDeviceAction(input));
    if (!made.ok) throw new Error(JSON.stringify(made));
    for (const locationId of [ids.saiiLoc, ids.hrhClosed]) {
      const other = await deviceInput({ locationId });
      expect((await as(both, () => createDeviceAction(other))).ok).toBe(false);
      expect((await as(both, () => updateDeviceAction(made.data.id, { ...input, locationId }))).ok).toBe(false);
    }
    expect((await place(made.data.id)).locationId).toBeNull();
    // Someone who covers it put it there: an edit may leave it.
    await db.infraDevice.update({ where: { id: made.data.id }, data: { locationId: ids.saiiLoc } });
    expect((await as(both, () => updateDeviceAction(made.data.id, { ...input, locationId: ids.saiiLoc, purpose: "Core" }))).ok).toBe(true);
    expect((await place(made.data.id)).locationId).toBe(ids.saiiLoc);
  });

  it("holds the same for a subnet", async () => {
    const { saveSubnetAction } = await import("@/modules/infrastructure/actions");
    const input = { companyId: ids.cxr, cidr: "10.50.0.0/24", locationId: ids.hrhLoc };
    const made = await as(both, () => saveSubnetAction(null, input));
    if (!made.ok) throw new Error(JSON.stringify(made));
    expect((await as(both, () => saveSubnetAction(made.data.id, { ...input, locationId: ids.saiiLoc }))).ok).toBe(false);
    expect((await as(both, () => saveSubnetAction(null, { ...input, cidr: "10.51.0.0/24", locationId: ids.saiiLoc }))).ok).toBe(false);
    expect((await db.subnet.findUniqueOrThrow({ where: { id: made.data.id } })).locationId).toBe(ids.hrhLoc);
  });

  it("keeps a location from being deleted while a device or a subnet is there", async () => {
    const { deleteLocation } = await import("@/modules/organization/service");
    const { createDeviceAction } = await import("@/modules/infrastructure/actions");
    const spot = await db.location.create({ data: { companyId: ids.hrh!, name: "Rack room" } });
    const input = await deviceInput({ locationId: spot.id });
    const made = await as(both, () => createDeviceAction(input));
    if (!made.ok) throw new Error(JSON.stringify(made));
    await expect(deleteLocation({ actorLabel: "Test" }, spot.id)).rejects.toThrow('"Rack room" is still in use (1 device).');
    await db.infraDevice.update({ where: { id: made.data.id }, data: { locationId: null } });
    await deleteLocation({ actorLabel: "Test" }, spot.id);
    expect((await db.location.findUniqueOrThrow({ where: { id: spot.id } })).deletedAt).not.toBeNull();
  });
});
