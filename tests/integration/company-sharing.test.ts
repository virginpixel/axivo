import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Sharing with chosen companies (SDS Doc 00 §7): licenses, credential sets,
 * forms and applications can be for one company, for some, or for all. What a
 * person can see, use and change is checked through the real server actions.
 */

const DB_NAME = "axivo_integration_company_sharing";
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
  const actor = { actorLabel: "Test" };
  const roles = Object.fromEntries((await db.systemRole.findMany()).map((role) => [role.key, role.id]));
  for (const [code, name] of [["cxr", "Crossroads"], ["hrh", "Hard Rock Hotel"], ["saii", "SAii Lagoon"]] as const) {
    const company = await org.createCompany(actor, { name, description: null, timezone: "UTC", currency: "USD" });
    ids[code] = company.id;
    const department = await db.department.create({ data: { companyId: company.id, name: "Front Office" } });
    ids[`${code}Dept`] = department.id;
    const person = await db.person.create({
      data: { companyId: company.id, departmentId: department.id, firstName: "Staff", lastName: name, email: `${code}@test.local`, employeeId: `${code}-1` },
    });
    ids[`${code}Person`] = person.id;
    const it = await db.person.create({ data: { companyId: company.id, firstName: "IT", lastName: name, email: `it-${code}@test.local`, employeeId: `${code}-IT` } });
    await db.systemUser.create({ data: { personId: it.id, systemRoleId: roles.IT_ADMINISTRATOR!, username: `it-${code}`, passwordHash: "x" } });
    ids[`${code}Workflow`] = (await db.workflow.create({ data: { companyId: company.id, name: `${name} access` } })).id;
    ids[`${code}Type`] = (await db.requestType.findFirstOrThrow({ where: { companyId: company.id, kind: "APPLICATION_ACCESS" } })).id;
  }
  const admin = await db.person.create({ data: { companyId: ids.cxr!, firstName: "Sys", lastName: "Admin", email: "sys@test.local", employeeId: "SYS" } });
  await db.systemUser.create({ data: { personId: admin.id, systemRoleId: roles.SYSTEM_ADMINISTRATOR!, username: "sys", passwordHash: "x" } });
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

const sysAdmin = () => load("SYSTEM_ADMINISTRATOR", ids.cxr!);
const itAt = (code: string) => load("IT_ADMINISTRATOR", ids[code]!);

describe("licenses", () => {
  const license = (extra: Record<string, unknown>) => ({
    companyId: ids.cxr, applicationId: null, name: "Company email", licenseType: "PERPETUAL", licenseKey: null, contractId: null, alertEmails: "", notes: null, ...extra,
  });

  it("gives seats only to the owner and the companies picked", async () => {
    const actions = await import("@/modules/licenses/actions");
    const admin = await sysAdmin();

    // Shared with nobody picked is refused, not read as "every company".
    const empty = await as(admin, () => actions.createLicenseAction(license({ isShared: true, usedAtCompanyIds: [] })));
    expect(empty).toMatchObject({ ok: false, fieldErrors: { usedAtCompanyIds: "Pick at least one other company." } });

    const created = await as(admin, () => actions.createLicenseAction(license({ isShared: true, usedAtCompanyIds: [ids.hrh] })));
    if (!created.ok) throw new Error(created.error);
    ids.license = created.data.id;
    await as(admin, () => actions.recordPurchaseAction({ licenseId: ids.license, purchaseType: "NEW_PURCHASE", quantity: 10, purchaseDate: "2026-01-01" }));

    const seat = (who: User, person: string) => as(who, () => actions.assignLicenseAction({ licenseId: ids.license, personId: ids[person] }));
    expect(await seat(admin, "cxrPerson")).toMatchObject({ ok: true });
    expect(await seat(admin, "saiiPerson")).toMatchObject({ ok: false, error: "This license is not available to the employee's company." });
    // Hard Rock's own IT gives seats to its people; SAii's cannot reach the license.
    expect(await seat(await itAt("hrh"), "hrhPerson")).toMatchObject({ ok: true });
    expect(await seat(await itAt("saii"), "saiiPerson")).toMatchObject({ ok: false, error: "License not found." });
  });

  it("does not let a company it is shared with change it", async () => {
    const actions = await import("@/modules/licenses/actions");
    const hrh = await itAt("hrh");
    expect(await as(hrh, () => actions.updateLicenseAction(ids.license!, license({ isShared: true, usedAtCompanyIds: null })))).toMatchObject({ ok: false });
    expect(await as(hrh, () => actions.deleteLicenseAction(ids.license!))).toMatchObject({ ok: false });
  });

  it("is not narrowed while people outside still hold seats", async () => {
    const actions = await import("@/modules/licenses/actions");
    const admin = await sysAdmin();
    const narrow = () => as(admin, () => actions.updateLicenseAction(ids.license!, license({ isShared: false })));
    expect(await narrow()).toMatchObject({ ok: false, fieldErrors: { usedAtCompanyIds: "1 seat is still assigned at Hard Rock Hotel. Remove it first." } });
    const held = await db.licenseAssignment.findFirstOrThrow({ where: { personId: ids.hrhPerson, licenseId: ids.license } });
    await as(admin, () => actions.removeLicenseAssignmentAction(held.id));
    expect(await narrow()).toMatchObject({ ok: true });
    expect(await db.licenseProperty.count({ where: { licenseId: ids.license } })).toBe(0);
  });
});

describe("credential sets", () => {
  const set = (extra: Record<string, unknown>) => ({ companyId: null, name: "Switch admin", username: "admin", password: "s3cret", notes: null, ...extra });

  it("shows, links and changes a set only for the companies it serves", async () => {
    const actions = await import("@/modules/infrastructure/actions");
    const admin = await sysAdmin();
    expect(await as(admin, () => actions.createCredentialSetAction(set({ companyIds: [] })))).toMatchObject({ ok: false, fieldErrors: { companyIds: "Pick at least one company." } });
    const created = await as(admin, () => actions.createCredentialSetAction(set({ companyIds: [ids.cxr, ids.hrh] })));
    if (!created.ok) throw new Error(created.error);
    const id = created.data.id;

    const reveal = async (code: string) => {
      const who = await itAt(code);
      who.permissions.add("infrastructure.credentials.reveal");
      return as(who, () => actions.revealPasswordAction(id));
    };
    expect(await reveal("hrh")).toMatchObject({ ok: true });
    expect(await reveal("saii")).toMatchObject({ ok: false, error: "Credential set not found." });
    // Hard Rock can use it but not change it: Crossroads uses it too.
    expect(await as(await itAt("hrh"), () => actions.updateCredentialSetAction(id, set({ companyIds: [ids.hrh] })))).toMatchObject({ ok: false, kind: "authorization" });
    expect(await as(await itAt("hrh"), () => actions.deleteCredentialSetAction(id))).toMatchObject({ ok: false, kind: "authorization" });
    // Nor hand a login to every company, or to one they do not cover.
    expect(await as(await itAt("hrh"), () => actions.createCredentialSetAction(set({ name: "Mine", companyIds: null })))).toMatchObject({ ok: false });
    expect(await as(await itAt("hrh"), () => actions.createCredentialSetAction(set({ name: "Mine", companyIds: [ids.hrh, ids.saii] })))).toMatchObject({ ok: false });

    const type = await db.infraDeviceType.findFirstOrThrow({ where: { kind: "NETWORK" } });
    const device = async (code: string) =>
      (await db.infraDevice.create({ data: { companyId: ids[code]!, typeId: type.id, kind: "NETWORK", name: `${code}-switch` } })).id;
    const link = async (deviceId: string) => as(admin, () => actions.linkCredentialAction({ deviceId, credentialSetId: id, purpose: "SSH" }));
    expect(await link(await device("hrh"))).toMatchObject({ ok: true });
    expect(await link(await device("saii"))).toMatchObject({ ok: false });
    // It cannot be taken from a company whose device uses it.
    expect(await as(admin, () => actions.updateCredentialSetAction(id, set({ companyIds: [ids.cxr] })))).toMatchObject({ ok: false });
  });
});

describe("applications", () => {
  it("can be given only at the properties they are used at", async () => {
    const actions = await import("@/modules/applications/actions");
    const app = await db.application.create({
      data: { companyId: ids.cxr!, name: "Microsoft 365", isShared: true, usedAt: { create: [{ companyId: ids.hrh! }] } },
    });
    ids.app = app.id;
    const give = async (who: User, person: string) => as(who, () => actions.createAssignmentAction({ applicationId: app.id, personId: ids[person] }));
    expect(await give(await itAt("hrh"), "hrhPerson")).toMatchObject({ ok: true });
    expect(await give(await itAt("saii"), "saiiPerson")).toMatchObject({ ok: false });
  });
});

describe("forms", () => {
  const form = (extra: Record<string, unknown>) => ({
    requestTypeId: ids.cxrType, workflowId: ids.cxrWorkflow, name: "New access", allowedAssetCategoryIds: [], allowsMixedItems: false, allowsThirdParty: false, fields: [], ...extra,
  });

  it("serves the companies picked, and only somebody who covers them all changes it", async () => {
    const actions = await import("@/modules/forms/actions");
    const requests = await import("@/modules/requests/service");
    const { getPublicForm } = await import("@/modules/forms/service");
    const admin = await sysAdmin();
    expect(await as(admin, () => actions.createFormAction(form({ companyIds: [] })))).toMatchObject({ ok: false, fieldErrors: { companyIds: "Pick at least one company." } });
    // Its approval chain has to come from one of its companies.
    expect(await as(admin, () => actions.createFormAction(form({ companyIds: [ids.hrh, ids.saii] })))).toMatchObject({ ok: false });
    const created = await as(admin, () => actions.createFormAction(form({ companyIds: [ids.cxr, ids.hrh] })));
    if (!created.ok) throw new Error(created.error);
    const id = created.data.id;

    // A one-property IT Administrator used to be able to do all of these.
    for (const who of [await itAt("hrh"), await itAt("saii")]) {
      expect(await as(who, () => actions.updateFormAction(id, form({ companyIds: [ids.cxr, ids.hrh], name: "Mine" })))).toMatchObject({ ok: false });
      expect(await as(who, () => actions.archiveFormAction(id))).toMatchObject({ ok: false });
      expect(await as(who, () => actions.deleteFormAction(id))).toMatchObject({ ok: false });
    }
    const own = { requestTypeId: ids.hrhType, workflowId: ids.hrhWorkflow, name: "For everyone" };
    expect(await as(await itAt("hrh"), () => actions.createFormAction(form({ ...own, companyIds: null })))).toMatchObject({ ok: false });
    expect(await as(await itAt("hrh"), () => actions.createFormAction(form(own)))).toMatchObject({ ok: false });

    // Submitting: the person it is for must be at one of its companies.
    await db.formVersion.updateMany({ where: { formId: id }, data: { publishedAt: new Date() } });
    const saved = await db.form.update({ where: { id }, data: { status: "PUBLISHED" } });
    expect((await getPublicForm(saved.slug))?.companies).toHaveLength(2);
    const submit = (code: string) =>
      requests.submitPublicRequest({ actorLabel: "Test", ipAddress: "10.0.0.9" }, {
        slug: saved.slug, requestedForExternalCompany: null,
        requesterName: "Req", requesterEmail: "req@test.local", requesterEmployeeId: "R-1",
        requesterCompanyId: ids.cxr!, requesterDepartmentId: ids.cxrDept!, requesterPositionTitle: null,
        isThirdParty: false, requestedForName: "Staff", requestedForEmail: `${code}@test.local`, requestedForEmployeeId: `${code}-1`,
        requestedForCompanyId: ids[code]!, requestedForDepartmentId: ids[`${code}Dept`]!, requestedForPositionTitle: null,
        fieldValues: {}, items: [{ itemType: "APPLICATION", applicationId: ids.app, fieldValues: {} }], attested: true, website: "",
      } as unknown as Parameters<typeof requests.submitPublicRequest>[1]);
    await expect(submit("saii")).rejects.toMatchObject({ fieldErrors: { requestedForCompanyId: "This form is for Crossroads, Hard Rock Hotel only." } });

    // Opened to every company, then narrowed again; the audit log says so.
    expect(await as(admin, () => actions.updateFormAction(id, form({ companyIds: null })))).toMatchObject({ ok: true });
    expect(await db.formProperty.count({ where: { formId: id } })).toBe(0);
    expect(await as(admin, () => actions.updateFormAction(id, form({ companyIds: [ids.cxr] })))).toMatchObject({ ok: true });
    expect(await db.auditEvent.count({ where: { targetId: id, eventType: "form.updated" } })).toBe(2);
  });
});

describe("request limit", () => {
  it("counts each person, not the address they share", async () => {
    const requests = await import("@/modules/requests/service");
    const { getSetting, SETTING_KEYS } = await import("@/shared/settings/settings");
    const limit = await getSetting<number>(SETTING_KEYS.PUBLIC_FORM_RATE_PER_HOUR);
    const [busy, other] = [await itAt("cxr"), await itAt("hrh")];
    await db.auditEvent.createMany({
      data: Array.from({ length: limit }, () => ({
        module: "requests", eventType: "request.submitted", action: "Request submitted", actorUserId: busy.userId, actorLabel: "Test",
      })),
    });
    const send = (user: User) =>
      requests.submitPublicRequest({ actorLabel: "Test", actorUserId: user.userId, ipAddress: "10.0.0.7" }, { slug: "no-such-form" } as never);
    await expect(send(busy)).rejects.toThrow(`You have sent ${limit} requests`);
    // Past the limit check, stopped only by the form not existing.
    await expect(send(other)).rejects.toThrow("This request form is not available.");
  });

  it("reads the address the proxy added, not one the visitor made up", async () => {
    const { getClientIp } = await import("@/shared/auth/session");
    expect(getClientIp(new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(getClientIp(new Headers({ "x-forwarded-for": "10.100.1.20" }))).toBe("10.100.1.20");
  });
});

describe("vendors added from another form", () => {
  it("adds one with its contact, once, for anybody whose form names a vendor", async () => {
    const actions = await import("@/modules/catalogs/actions");
    const it = await itAt("hrh");
    it.permissions = new Set(["applications.manage"]) as User["permissions"];
    const vendor = { name: "Island Networks", contactName: "Front desk", contactPhone: "+960 300 0000", contactEmail: "help@vendor.test" };
    const added = await as(it, () => actions.quickAddVendorAction(vendor));
    expect(added).toMatchObject({ ok: true, data: vendor });
    expect(await as(it, () => actions.quickAddVendorAction({ ...vendor, name: "island networks" }))).toMatchObject({
      ok: false,
      fieldErrors: { name: "A vendor with this name already exists." },
    });
    it.permissions = new Set(["licenses.view"]) as User["permissions"];
    expect(await as(it, () => actions.quickAddVendorAction({ ...vendor, name: "Other" }))).toMatchObject({ ok: false, kind: "authorization" });
    expect(await db.vendor.count({ where: { name: { contains: "island", mode: "insensitive" } } })).toBe(1);
  });
});
