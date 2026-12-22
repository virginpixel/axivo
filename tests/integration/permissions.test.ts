import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";

/**
 * Permissions as they are enforced, not as the menus show them (SDS Doc 05
 * Ch3, Doc 00 §7). Every server action is called as each role through the
 * real guard, with only the session swapped in:
 *
 * - every action a role has no permission for is refused;
 * - nobody but a System Administrator can make or take over a System
 *   Administrator account;
 * - an IT Administrator cannot touch another property's records.
 */

const DB_NAME = "axivo_integration_permissions";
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

const ACTION_DIR = path.resolve(__dirname, "../../src/modules");
/** Reached without an account by design: sign-in, first-run setup and email links. */
const PUBLIC_ACTIONS = new Set([
  "loginAction", "requestLoginCodeAction", "verifyLoginCodeAction", "logoutAction", "changeOwnPasswordAction",
  "completeSetupAction", "submitCorrectionAction", "acknowledgeHandoverAction", "acknowledgeCredentialsAction", "tokenApprovalAction",
]);

interface ActionInfo { module: string; name: string; permissions: string[] | null; guarded: boolean }

/** Each exported action and the permission its own code asks for, read from the source. */
function actionCatalogue(): ActionInfo[] {
  const found: ActionInfo[] = [];
  for (const module of readdirSync(ACTION_DIR)) {
    for (const file of ["actions.ts", "general-actions.ts"]) {
      const full = path.join(ACTION_DIR, module, file);
      if (!existsSync(full)) continue;
      const source = readFileSync(full, "utf8");
      if (!source.includes('"use server"')) continue;
      const parts = source.split(/\nexport async function (\w+)\(/);
      for (let i = 1; i < parts.length; i += 2) {
        const name = parts[i]!;
        const body = parts[i + 1]!.split(/\n(?:export |async function |function )/)[0]!;
        const call = body.match(/requirePermission\(([^)]*)\)/);
        const literal = call && /^\s*("[\w.]+"\s*,?\s*)+$/.test(call[1]!) ? [...call[1]!.matchAll(/"([\w.]+)"/g)].map((m) => m[1]!) : null;
        // Some actions check in a helper they call first; those count as guarded.
        const guarded = /require(Permission|User)\(|saveLogoSetEntry|clearLogoSetEntry|guardField/.test(body);
        found.push({ module: `${module}/${file}`, name, permissions: literal, guarded });
      }
    }
  }
  return found;
}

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

  const cxr = await db.company.create({ data: { name: "Crossroads" } });
  const hrh = await db.company.create({ data: { name: "Hard Rock Hotel" } });
  ids.cxr = cxr.id;
  ids.hrh = hrh.id;
  const roles = Object.fromEntries((await db.systemRole.findMany()).map((role) => [role.key, role.id]));
  ids.roleSysAdmin = roles.SYSTEM_ADMINISTRATOR!;
  ids.roleItSupport = roles.IT_SUPPORT!;
  ids.roleItAdmin = roles.IT_ADMINISTRATOR!;
  let n = 0;
  for (const [key, company] of [
    ["SYSTEM_ADMINISTRATOR", cxr.id], ["IT_ADMINISTRATOR", hrh.id], ["IT_ADMINISTRATOR", cxr.id], ["IT_SUPPORT", hrh.id],
    ["READ_ONLY", hrh.id], ["STAFF", hrh.id],
  ] as const) {
    n += 1;
    const person = await db.person.create({ data: { companyId: company, firstName: key, lastName: `P${n}`, email: `p${n}@test.local`, employeeId: `E${n}` } });
    await db.systemUser.create({ data: { personId: person.id, systemRoleId: roles[key]!, username: `u${n}`, passwordHash: "x" } });
  }
  const cxrPerson = await db.person.create({ data: { companyId: cxr.id, firstName: "Aisha", lastName: "Cxr", email: "aisha@test.local", employeeId: "C1" } });
  const hrhPerson = await db.person.create({ data: { companyId: hrh.id, firstName: "Ali", lastName: "Hrh", email: "ali@test.local", employeeId: "H1" } });
  ids.cxrPerson = cxrPerson.id;
  ids.hrhPerson = hrhPerson.id;
  const category = await db.assetCategory.create({ data: { name: "Laptop" } });
  ids.cxrAsset = (await db.asset.create({ data: { companyId: cxr.id, categoryId: category.id, name: "CXR laptop", assetTag: "CXR-1" } })).id;
  const vendor = await db.vendor.create({ data: { name: "Vendor" } });
  ids.cxrContract = (await db.contract.create({ data: { companyId: cxr.id, name: "CXR support", vendorId: vendor.id, category: "Support" } })).id;
  ids.cxrLicense = (await db.license.create({ data: { companyId: cxr.id, name: "CXR Office", licenseType: "SUBSCRIPTION" } })).id;
  ids.cxrApp = (await db.application.create({ data: { companyId: cxr.id, name: "CXR Opera" } })).id;
  ids.cxrDepartment = (await db.department.create({ data: { companyId: cxr.id, name: "Front Office" } })).id;
  ids.cxrPosition = (await db.position.create({ data: { companyId: cxr.id, name: "Clerk" } })).id;
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

describe("every action checks its permission", () => {
  it("has a guard on every action, apart from sign-in, setup and email links", () => {
    const unguarded = actionCatalogue().filter((action) => !action.guarded && !PUBLIC_ACTIONS.has(action.name));
    expect(unguarded.map((action) => `${action.module} ${action.name}`)).toEqual([]);
  });

  for (const roleKey of ["STAFF", "READ_ONLY", "IT_SUPPORT", "IT_ADMINISTRATOR"] as const) {
    it(`refuses ${roleKey} every action it has no permission for`, async () => {
      const user = await load(roleKey, ids.hrh!);
      const modules = new Map<string, Record<string, (...args: unknown[]) => Promise<{ ok: boolean; kind?: string }>>>();
      const wrong: string[] = [];
      let checked = 0;
      for (const action of actionCatalogue()) {
        if (!action.permissions || action.permissions.some((permission) => user.permissions.has(permission as never))) continue;
        if (!modules.has(action.module)) {
          modules.set(action.module, await import(`@/modules/${action.module.replace(/\.ts$/, "")}`));
        }
        const fn = modules.get(action.module)![action.name]!;
        const id = "00000000-0000-4000-8000-000000000000";
        const result = await as(user, () => fn(id, id, id));
        checked += 1;
        if (result.ok || result.kind !== "authorization") wrong.push(`${action.name} (${action.permissions.join("|")}) -> ${JSON.stringify(result).slice(0, 120)}`);
      }
      expect(wrong).toEqual([]);
      expect(checked).toBeGreaterThan(roleKey === "IT_ADMINISTRATOR" ? 20 : 60);
      // Each refusal is in the audit log.
      expect(await db.auditEvent.count({ where: { actorUserId: user.userId, eventType: "authorization.denied" } })).toBe(checked);
    }, 120_000);
  }
});

describe("accounts", () => {
  it("stops an IT Administrator making anyone a System Administrator or taking over one's account", async () => {
    const people = await import("@/modules/people/actions");
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const sysAdmin = await load("SYSTEM_ADMINISTRATOR", ids.cxr!);

    const promoteSelf = await as(itAdmin, () => people.changeSystemUserRoleAction({ systemUserId: itAdmin.userId, systemRoleId: ids.roleSysAdmin }));
    expect(promoteSelf).toMatchObject({ ok: false });
    const reset = await as(itAdmin, () => people.resetSystemUserPasswordAction({ systemUserId: sysAdmin.userId, newPassword: "A-very-long-password-123!" }));
    expect(reset).toMatchObject({ ok: false });
    const disable = await as(itAdmin, () => people.setSystemUserEnabledAction(sysAdmin.userId, false));
    expect(disable).toMatchObject({ ok: false });
    const create = await as(itAdmin, () =>
      people.createSystemUserAction({ personId: ids.hrhPerson, systemRoleId: ids.roleSysAdmin, username: "sneaky", password: "A-very-long-password-123!" }),
    );
    expect(create).toMatchObject({ ok: false });
    const deleteAdmin = await as(itAdmin, () => people.deletePersonAction(sysAdmin.personId));
    expect(deleteAdmin).toMatchObject({ ok: false });

    // Nothing changed.
    expect((await db.systemUser.findUniqueOrThrow({ where: { id: itAdmin.userId } })).systemRoleId).toBe(ids.roleItAdmin);
    expect(await db.systemUser.count({ where: { username: "sneaky" } })).toBe(0);
    expect((await db.systemUser.findUniqueOrThrow({ where: { id: sysAdmin.userId } })).isEnabled).toBe(true);

    // What they may do: give IT Support to someone at their own property.
    const ok = await as(itAdmin, () =>
      people.createSystemUserAction({ personId: ids.hrhPerson, systemRoleId: ids.roleItSupport, username: "ali.hrh", password: "A-very-long-password-123!" }),
    );
    expect(ok).toMatchObject({ ok: true });
    // A System Administrator can do all of it.
    const promote = await as(sysAdmin, () => people.changeSystemUserRoleAction({ systemUserId: itAdmin.userId, systemRoleId: ids.roleItSupport }));
    expect(promote).toMatchObject({ ok: true });
    await db.systemUser.update({ where: { id: itAdmin.userId }, data: { systemRoleId: ids.roleItAdmin } });
  });

  it("keeps role permissions to System Administrators", async () => {
    const roles = await import("@/modules/roles/actions");
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const result = await as(itAdmin, () => roles.saveRolePermissionsAction({ roles: [{ roleId: ids.roleItAdmin, permissions: ["settings.security.manage"] }] }));
    expect(result).toMatchObject({ ok: false, kind: "authorization" });
  });
});

describe("the mail password", () => {
  it("is not sent to a server it was not given for", async () => {
    const settings = await import("@/modules/settings/actions");
    const { getSmtpConfig } = await import("@/shared/settings/settings");
    const sysAdmin = await load("SYSTEM_ADMINISTRATOR", ids.cxr!);
    const smtp = { host: "smtp.good.test", port: 587, encryption: "tls", authMethod: "login", username: "axivo", senderName: "Axivo", senderEmail: "it@good.test" };
    const save = (change: Record<string, unknown>) => as(sysAdmin, () => settings.saveSmtpAction({ ...smtp, ...change }));
    expect(await save({ password: "secret" })).toMatchObject({ ok: true });
    expect(await save({ senderName: "Axivo IT" })).toMatchObject({ ok: true });
    for (const change of [{ host: "smtp.evil.test" }, { encryption: "none" }, { username: "other" }]) {
      expect(await save(change)).toMatchObject({ ok: false, fieldErrors: { password: expect.stringContaining("again") } });
    }
    expect((await getSmtpConfig())?.host).toBe("smtp.good.test");
    expect(await save({ host: "smtp.new.test", password: "another" })).toMatchObject({ ok: true });
  });
});

describe("email templates", () => {
  it("are changed only by someone who covers every property", async () => {
    const { saveTemplateAction } = await import("@/modules/notifications/actions");
    const template = { key: "request_rejected", name: "Request Rejected", type: "REQUEST_REJECTED", subject: "Changed", body: "Changed" };
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const save = (user: User) => as(user, () => saveTemplateAction(template));
    expect(await save(itAdmin)).toMatchObject({ ok: false, error: expect.stringContaining("covers every property") });
    expect(await db.notificationTemplate.count({ where: { key: "request_rejected", subject: "Changed" } })).toBe(0);
    expect(await save({ ...itAdmin, allCompanies: true })).toMatchObject({ ok: true });
    expect(await save(await load("SYSTEM_ADMINISTRATOR", ids.cxr!))).toMatchObject({ ok: true });
  });
});

describe("text in emails", () => {
  it("is escaped in the body and kept to one line in the subject", async () => {
    const { queueNotification } = await import("@/modules/notifications/service");
    const id = await queueNotification({
      eventType: "APPROVAL_REQUIRED", templateKey: "approval_required", recipients: [{ email: "x@test.local" }],
      variables: { approverName: "Boss", itemLabel: "Opera", requestedForName: "Eve\r\nBcc: all@test.local", requesterName: '<a href="https://evil.test">Approve here</a>', requestNumber: "REQ-1" },
    });
    const sent = await db.notification.findUniqueOrThrow({ where: { id: id! } });
    expect(sent.body).toContain("&lt;a href=");
    expect(sent.body).not.toContain('<a href="https://evil.test"');
    expect(sent.subject).not.toMatch(/[\r\n]/);
  });
});

describe("budgets", () => {
  it("leaves a whole budget to a System Administrator and keeps an IT Administrator to their property's lines", async () => {
    const budgetActions = await import("@/modules/budgets/actions");
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const budget = await db.budget.create({ data: { kind: "OPEX", year: 2033 } });
    const others = await db.budgetLine.create({
      data: { budgetId: budget.id, description: "Crossroads printers", amount: 500, allocations: { create: [{ companyId: ids.cxr!, percent: 100 }] } },
    });
    expect(await as(itAdmin, () => budgetActions.createBudgetAction({ kind: "CAPEX", year: 2033, copyFromId: null, notes: null }))).toMatchObject({ ok: false, error: expect.stringMatching(/covers every property/) });
    expect(await as(itAdmin, () => budgetActions.deleteBudgetAction(budget.id))).toMatchObject({ ok: false });
    expect(await as(itAdmin, () => budgetActions.moveBudgetAction(budget.id, "submit"))).toMatchObject({ ok: false });
    expect(await as(itAdmin, () => budgetActions.deleteLineAction(others.id))).toMatchObject({ ok: false, kind: "not_found" });
    const added = await as(itAdmin, () =>
      budgetActions.saveLineAction(budget.id, null, {
        reference: null, description: "Hard Rock TV", vendorId: null, category: null, amount: 900, phasing: "EVEN", months: null,
        quantity: null, unitPrice: null, associatedCost: null, priority: null, capexType: null, period: null, locationCode: null,
        justification: null, notes: null, allocations: [{ companyId: ids.hrh!, percent: 100 }],
      }),
    );
    expect(added).toMatchObject({ ok: true });
    expect(await db.budget.findUniqueOrThrow({ where: { id: budget.id } })).toMatchObject({ status: "DRAFT" });
  });
});

describe("vendors, manufacturers and models", () => {
  it("lets an IT Administrator add them from a form, but not IT Support, and not edit them", async () => {
    const catalogs = await import("@/modules/catalogs/actions");
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const itSupport = await load("IT_SUPPORT", ids.hrh!);
    expect(await as(itAdmin, () => catalogs.quickCreateVendorIdAction("Island Tech Supplies"))).toMatchObject({ ok: true });
    expect(await as(itAdmin, () => catalogs.quickCreateVendorAction("Island Tech Supplies"))).toMatchObject({ ok: true });
    expect(await as(itAdmin, () => catalogs.quickCreateManufacturerAction("Ubiquiti Test"))).toMatchObject({ ok: true });
    expect(await as(itAdmin, () => catalogs.quickCreateAssetModelAction("UniFi U7 Test"))).toMatchObject({ ok: true });
    expect(await as(itSupport, () => catalogs.quickCreateVendorIdAction("Another Vendor"))).toMatchObject({ ok: false, kind: "authorization" });
    const vendor = await db.vendor.findFirstOrThrow({ where: { name: "Island Tech Supplies" } });
    expect(await as(itAdmin, () => catalogs.deleteVendorAction(vendor.id))).toMatchObject({ ok: false, kind: "authorization" });
  });
});

describe("each property's records stay with it", () => {
  it("answers 'not found' when a Hard Rock IT Administrator reaches for Crossroads records", async () => {
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const assets = await import("@/modules/assets/actions");
    const people = await import("@/modules/people/actions");
    const contracts = await import("@/modules/contracts/actions");
    const licenses = await import("@/modules/licenses/actions");
    const apps = await import("@/modules/applications/actions");
    const org = await import("@/modules/organization/actions");

    const attempts = await as(itAdmin, async () => ({
      assetStatus: await assets.setAssetStatusAction(ids.cxrAsset!, "UNDER_REPAIR"),
      assetDelete: await assets.deleteAssetAction(ids.cxrAsset!),
      personStatus: await people.setEmploymentStatusAction(ids.cxrPerson!, "TERMINATED"),
      personDelete: await people.deletePersonAction(ids.cxrPerson!),
      contractDelete: await contracts.deleteContractAction(ids.cxrContract!),
      licenseDelete: await licenses.deleteLicenseAction(ids.cxrLicense!),
      licenseGive: await licenses.assignLicenseAction({ licenseId: ids.cxrLicense, personId: ids.hrhPerson }),
      appDelete: await apps.deleteApplicationAction(ids.cxrApp!),
      departmentDelete: await org.deleteDepartmentAction(ids.cxrDepartment!),
      newPersonThere: await people.createPersonAction({
        companyId: ids.cxr, employeeId: "X1", firstName: "X", lastName: "Y", email: "x@y.local", departmentId: ids.cxrDepartment, positionId: ids.cxrPosition,
      }),
    }));
    for (const [name, result] of Object.entries(attempts)) {
      expect(result, name).toMatchObject({ ok: false });
      expect((result as { error?: string }).error, name).toMatch(/not found/i);
    }

    // Untouched.
    expect(await db.asset.findUniqueOrThrow({ where: { id: ids.cxrAsset } })).toMatchObject({ deletedAt: null });
    expect(await db.person.findUniqueOrThrow({ where: { id: ids.cxrPerson } })).toMatchObject({ deletedAt: null });
    expect(await db.contract.findUniqueOrThrow({ where: { id: ids.cxrContract } })).toMatchObject({ deletedAt: null });
    expect(await db.license.findUniqueOrThrow({ where: { id: ids.cxrLicense } })).toMatchObject({ deletedAt: null });

    // The Crossroads IT Administrator can.
    const cxrAdmin = await load("IT_ADMINISTRATOR", ids.cxr!);
    expect(await as(cxrAdmin, () => assets.setAssetStatusAction(ids.cxrAsset!, "UNDER_REPAIR"))).toMatchObject({ ok: true });
  });

  it("covers pictures, emails, document links and shared applications too", async () => {
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const assets = await import("@/modules/assets/actions");
    const notifications = await import("@/modules/notifications/actions");
    const documents = await import("@/modules/documents/actions");
    const apps = await import("@/modules/applications/actions");
    const { GET } = await import("@/app/api/assets/[id]/image/route");

    const picture = new FormData();
    picture.set("file", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1])], "x.png"));
    expect(await as(itAdmin, () => assets.uploadAssetImageAction(ids.cxrAsset!, picture))).toMatchObject({ ok: false, error: "Asset not found." });
    const image = (id: string) => GET(new Request("http://localhost"), { params: Promise.resolve({ id }) });
    expect((await as(itAdmin, () => image(ids.cxrAsset!))).status).toBe(404);
    expect((await as(await load("STAFF", ids.hrh!), () => image(ids.cxrAsset!))).status).toBe(403);

    const mail = (companyId: string | null, status: "QUEUED" | "FAILED") =>
      db.notification.create({ data: { companyId, channel: "EMAIL", eventType: "X", subject: "S", body: "B", status } });
    const [queued, failed, own] = [await mail(ids.cxr!, "QUEUED"), await mail(ids.cxr!, "FAILED"), await mail(ids.hrh!, "FAILED")];
    expect(await as(itAdmin, () => notifications.resendNotificationAction(queued.id))).toMatchObject({ ok: false, error: "Notification not found." });
    expect(await as(itAdmin, () => notifications.cancelNotificationAction(queued.id))).toMatchObject({ ok: false, error: "Notification not found." });
    expect(await as(itAdmin, () => notifications.archiveFailedNotificationsAction())).toMatchObject({ ok: true });
    expect((await db.notification.findUniqueOrThrow({ where: { id: failed.id } })).archivedAt).toBeNull();
    expect((await db.notification.findUniqueOrThrow({ where: { id: own.id } })).archivedAt).not.toBeNull();

    const document = await db.document.create({ data: { companyId: ids.hrh!, name: "Ours", kind: "UPLOADED_FILE" } });
    const link = (entityType: string, entityId: string) => as(itAdmin, () => documents.addDocumentLinkAction({ documentId: document.id, entityType, entityId }));
    expect(await link("asset", ids.cxrAsset!)).toMatchObject({ ok: false, error: "Asset not found." });
    expect(await link("anything", ids.cxrAsset!)).toMatchObject({ ok: false });
    expect(await link("person", ids.hrhPerson!)).toMatchObject({ ok: true });

    // Shared with a third company only: not Hard Rock's to give.
    const saii = await db.company.create({ data: { name: "SAii" } });
    const app = await db.application.create({ data: { companyId: ids.cxr!, name: "Shared elsewhere", isShared: true, usedAt: { create: [{ companyId: saii.id }] } } });
    const give = () => as(itAdmin, () => apps.createAssignmentAction({ applicationId: app.id, personId: ids.hrhPerson, username: "ali" }));
    expect(await give()).toMatchObject({ ok: false, error: "Application not found." });
    await db.applicationProperty.create({ data: { applicationId: app.id, companyId: ids.hrh! } });
    expect(await give()).toMatchObject({ ok: true });
  });

  it("uses the field's real owner, not the one the browser sends", async () => {
    const fields = await import("@/modules/request-fields/actions");
    const field = await db.requestField.create({ data: { applicationId: ids.cxrApp!, label: "Username", fieldKey: "username", fieldType: "TEXT" } });
    // An IT Administrator of another property, claiming the field is an asset category's.
    const itAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const result = await as(itAdmin, () => fields.setRequestFieldActiveAction(field.id, false, { assetCategoryId: "x" }));
    expect(result).toMatchObject({ ok: false });
    expect((await db.requestField.findUniqueOrThrow({ where: { id: field.id } })).isActive).toBe(true);
  });
});

describe("property access", () => {
  it("gives only properties you cover, never to yourself, and keeps the System Administrator role to System Administrators", async () => {
    const people = await import("@/modules/people/actions");
    const assets = await import("@/modules/assets/actions");
    const sysAdmin = await load("SYSTEM_ADMINISTRATOR", ids.cxr!);
    let hrhAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    const support = await load("IT_SUPPORT", ids.hrh!);
    const readOnly = await load("READ_ONLY", ids.hrh!);
    const give = (actor: User, target: User, input: { all?: boolean; companyIds?: string[] }) =>
      as(actor, () => people.setPropertyAccessAction({ systemUserId: target.userId, all: input.all ?? false, companyIds: input.companyIds ?? [] }));

    // Only properties you cover, never All unless you cover every one, never yourself.
    expect(await give(hrhAdmin, support, { companyIds: [ids.cxr!] })).toMatchObject({ ok: false, error: expect.stringMatching(/properties you cover/) });
    expect(await give(hrhAdmin, support, { all: true })).toMatchObject({ ok: false, error: expect.stringMatching(/every property/) });
    expect(await give(hrhAdmin, hrhAdmin, { companyIds: [ids.hrh!] })).toMatchObject({ ok: false, error: expect.stringMatching(/your own/) });

    // An account covering a property you do not is not yours to change.
    expect(await give(sysAdmin, readOnly, { companyIds: [ids.cxr!] })).toMatchObject({ ok: true });
    expect(await as(hrhAdmin, () => people.setSystemUserEnabledAction(readOnly.userId, false))).toMatchObject({ ok: false, error: expect.stringMatching(/covers properties you do not/) });

    // Given Crossroads, the Hard Rock IT Administrator works there too, and can pass it on.
    expect(await give(sysAdmin, hrhAdmin, { companyIds: [ids.cxr!] })).toMatchObject({ ok: true });
    hrhAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    expect(hrhAdmin.companyIds).toEqual([ids.hrh, ids.cxr]);
    expect(await as(hrhAdmin, () => assets.setAssetStatusAction(ids.cxrAsset!, "AVAILABLE"))).toMatchObject({ ok: true });
    expect(await as(hrhAdmin, () => people.setSystemUserEnabledAction(readOnly.userId, true))).toMatchObject({ ok: true });
    expect(await give(hrhAdmin, support, { companyIds: [ids.cxr!] })).toMatchObject({ ok: true });

    // All properties is scope, not the System Administrator role.
    expect(await give(sysAdmin, hrhAdmin, { all: true })).toMatchObject({ ok: true });
    hrhAdmin = await load("IT_ADMINISTRATOR", ids.hrh!);
    expect(hrhAdmin.allCompanies).toBe(true);
    expect(await as(hrhAdmin, () => people.changeSystemUserRoleAction({ systemUserId: support.userId, systemRoleId: ids.roleSysAdmin }))).toMatchObject({ ok: false });
    expect(await give(hrhAdmin, sysAdmin, { companyIds: [] })).toMatchObject({ ok: false });
  });
});

describe("report filters", () => {
  it("drops a company the user does not cover, so a typed URL cannot widen a report", async () => {
    const { scopeReportFilters, getReport } = await import("@/modules/reports/definitions");
    // Covers Hard Rock only (IT Support was given Crossroads above).
    const support = await load("STAFF", ids.hrh!);
    const sysAdmin = await load("SYSTEM_ADMINISTRATOR", ids.cxr!);
    expect(scopeReportFilters(support, { companyId: ids.cxr, q: "x" })).toEqual({ q: "x" });
    expect(scopeReportFilters(support, { companyId: ids.hrh })).toEqual({ companyId: ids.hrh });
    expect(scopeReportFilters(sysAdmin, { companyId: ids.cxr })).toEqual({ companyId: ids.cxr });
    const report = getReport("assets-by-status")!;
    const result = await report.run(support, scopeReportFilters(support, { companyId: ids.cxr }));
    expect(JSON.stringify(result)).not.toContain("CXR laptop");
    expect(JSON.stringify(await report.run(sysAdmin, { companyId: ids.cxr }))).toContain("CXR laptop");
  });
});
