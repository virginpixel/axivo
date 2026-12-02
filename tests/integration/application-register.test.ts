import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execSync } from "node:child_process";

/**
 * The application register (SDS Doc 08) against a real database: where an
 * application is used and hosted, the servers it runs on, its contracts and
 * cost, the OPEX lines that pay for it, and "Can be requested".
 */

const DB_NAME = "axivo_integration_appregister";
const TEST_DB_URL = `postgresql://axivo:axivo@localhost:5432/${DB_NAME}?schema=public`;

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.REDIS_URL = "redis://localhost:6379";
process.env.SESSION_SECRET = "integration-session-secret-0123456789abcdef0123456789";
process.env.ENCRYPTION_KEY = "integration-encryption-key-0123456789abcdef0123456789";
process.env.TOKEN_SIGNING_KEY = "integration-token-key-0123456789abcdef0123456789abcd";
process.env.STORAGE_PATH = "./storage-integration-test";

let db: typeof import("@/shared/db").db;
let apps: typeof import("@/modules/applications/service");
let register: typeof import("@/modules/applications/register");
let validators: typeof import("@/modules/applications/validators");
let cost: typeof import("@/modules/applications/register-cost");

const audit = { actorLabel: "integration-test" };
let cxr: { id: string };
let hrh: { id: string };
let vendor: { id: string };
let server: { id: string };
let hrhServer: { id: string };
const admin = () => ({ audit, companyId: cxr.id, isGlobalAdmin: true });
const hrhUser = () => ({ audit, companyId: hrh.id, isGlobalAdmin: false });

const details = (values: Record<string, unknown>) =>
  validators.applicationDetailsSchema.parse({
    usedAtCompanyIds: [], hostingType: null, serverIds: [], loginUrl: null, vendorId: null,
    contactName: null, contactEmail: null, contactPhone: null, costAmount: null, costCurrency: null, costPeriod: null,
    ...values,
  });

async function newApp(name: string, extra: Record<string, unknown> = {}) {
  return apps.createApplication(audit, {
    companyId: cxr.id, name, description: null, workflowId: null,
    allowMultipleAssignments: false, requiresLicense: false, isShared: false, requestable: true, ...extra,
  });
}

beforeAll(async () => {
  execSync(
    `docker exec axivo-dev-pg psql -U axivo -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME};"`,
    { stdio: "pipe" },
  );
  execSync(`npx prisma migrate deploy`, { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: TEST_DB_URL }, stdio: "pipe" });
  ({ db } = await import("@/shared/db"));
  apps = await import("@/modules/applications/service");
  register = await import("@/modules/applications/register");
  validators = await import("@/modules/applications/validators");
  cost = await import("@/modules/applications/register-cost");
  cxr = await db.company.create({ data: { name: "Crossroads" } });
  hrh = await db.company.create({ data: { name: "Hard Rock Hotel" } });
  vendor = await db.vendor.create({ data: { name: "Oracle Hospitality" } });
  const vmType = await db.infraDeviceType.create({ data: { kind: "SERVER", name: "Virtual Machine" } });
  server = await db.infraDevice.create({ data: { companyId: cxr.id, kind: "SERVER", typeId: vmType.id, name: "CXR-OPERA-APP" } });
  hrhServer = await db.infraDevice.create({ data: { companyId: hrh.id, kind: "SERVER", typeId: vmType.id, name: "HRH-APP" } });
}, 180_000);

afterAll(async () => {
  await db?.$disconnect();
});

describe("register details", () => {
  it("records hosting, the servers it runs on, the vendor and its contact, on both sides", async () => {
    const opera = await newApp("Opera PMS", { description: "Front office and reservations" });
    await register.updateApplicationDetails(
      admin(),
      opera.id,
      details({
        hostingType: "ON_PREMISES", serverIds: [server.id], loginUrl: "https://opera.crossroads.local", vendorId: vendor.id,
        contactName: "Support desk", contactEmail: "support@example.com",
      }),
    );
    const saved = await db.application.findUniqueOrThrow({ where: { id: opera.id }, include: { infraDevices: true } });
    expect(saved).toMatchObject({ hostingType: "ON_PREMISES", vendorId: vendor.id, contactName: "Support desk" });
    // The server's page lists it too: one link, seen from both sides.
    expect(saved.infraDevices.map((l) => l.deviceId)).toEqual([server.id]);

    // Another company's server is refused for a company application.
    await expect(
      register.updateApplicationDetails(admin(), opera.id, details({ hostingType: "ON_PREMISES", serverIds: [hrhServer.id] })),
    ).rejects.toThrow(/correct the highlighted/i);

    // Moving it to the cloud drops the server links.
    await register.updateApplicationDetails(admin(), opera.id, details({ hostingType: "CLOUD", serverIds: [server.id] }));
    expect(await db.infraDeviceApplication.count({ where: { applicationId: opera.id } })).toBe(0);

    const event = await db.auditEvent.findFirstOrThrow({
      where: { targetId: opera.id, eventType: "application.details_updated" },
      orderBy: { occurredAt: "asc" },
      include: { fieldChanges: true },
    });
    expect(event.fieldChanges.map((c) => c.field)).toEqual(expect.arrayContaining(["hostingType", "servers", "vendor", "contactName"]));
  });

  it("checks what is typed in", () => {
    expect(() => details({ loginUrl: "opera.local" })).toThrow(/http/);
    expect(() => details({ contactEmail: "nope" })).toThrow(/valid email/);
    // A cost needs its currency and how often it is paid.
    expect(() => details({ costAmount: "1200" })).toThrow(/currency/);
    expect(details({ costAmount: "1200.555", costCurrency: "USD", costPeriod: "MONTHLY" }).costAmount).toBe(1200.56);
  });

  it("keeps a shared application's properties, and only the owner changes it", async () => {
    const m365 = await newApp("Microsoft 365", { isShared: true });
    await register.updateApplicationDetails(admin(), m365.id, details({ usedAtCompanyIds: [cxr.id, hrh.id] }));
    expect(await db.applicationProperty.count({ where: { applicationId: m365.id } })).toBe(2);
    await register.updateApplicationDetails(admin(), m365.id, details({ usedAtCompanyIds: [hrh.id] }));
    expect((await db.applicationProperty.findMany({ where: { applicationId: m365.id } })).map((p) => p.companyId)).toEqual([hrh.id]);

    // Hard Rock uses it but does not own it.
    await expect(register.updateApplicationDetails(hrhUser(), m365.id, details({}))).rejects.toThrow(/another company/);

    // An application of one company keeps no property list.
    const local = await newApp("Key cards");
    await register.updateApplicationDetails(admin(), local.id, details({ usedAtCompanyIds: [hrh.id] }));
    expect(await db.applicationProperty.count({ where: { applicationId: local.id } })).toBe(0);
  });
});

describe("contracts and cost", () => {
  it("takes the cost from the linked contracts unless one is typed in", async () => {
    const pos = await newApp("Simphony POS");
    const support = await db.contract.create({
      data: { companyId: cxr.id, name: "POS support 2027", vendorId: vendor.id, category: "Support", cost: 12000, currency: "USD" },
    });
    const hrhContract = await db.contract.create({
      data: { companyId: hrh.id, name: "HRH POS", vendorId: vendor.id, category: "Support", cost: 5000, currency: "USD" },
    });
    await register.linkContract(admin(), pos.id, support.id);
    // Linking twice is harmless.
    await register.linkContract(admin(), pos.id, support.id);
    expect(await db.contractLink.count({ where: { entityType: "application", entityId: pos.id } })).toBe(1);
    // A company application sits under its own company's contracts only.
    await expect(register.linkContract(admin(), pos.id, hrhContract.id)).rejects.toThrow(/same company/);

    const fromContracts = cost.effectiveCost({ costAmount: null, costCurrency: null, costPeriod: null }, [
      { name: support.name, cost: 12000, currency: "USD" },
    ]);
    expect(cost.costLabel(fromContracts)).toBe("USD 12,000 (contract)");
    const typed = cost.effectiveCost({ costAmount: 900, costCurrency: "USD", costPeriod: "MONTHLY" }, [
      { name: support.name, cost: 12000, currency: "USD" },
    ]);
    expect(cost.costLabel(typed)).toBe("USD 900 per month");

    // A shared application may sit under any property's contract.
    const shared = await newApp("Group email", { isShared: true });
    await register.linkContract(admin(), shared.id, hrhContract.id);

    await register.unlinkContract(admin(), pos.id, support.id);
    expect(await db.contractLink.count({ where: { entityType: "application", entityId: pos.id } })).toBe(0);
    const events = await db.auditEvent.findMany({ where: { targetId: pos.id, eventType: { startsWith: "application.contract" } } });
    expect(events.map((e) => e.eventType).sort()).toEqual(["application.contract_linked", "application.contract_unlinked"]);
  });

  it("links an OPEX line, not a CAPEX one, and not one that pays for something else", async () => {
    const app = await newApp("Payroll");
    const other = await newApp("Timekeeping");
    const opex = await db.budget.create({ data: { kind: "OPEX", year: 2027 } });
    const capex = await db.budget.create({ data: { kind: "CAPEX", year: 2027 } });
    const line = await db.budgetLine.create({ data: { budgetId: opex.id, description: "Payroll licence", amount: 6000 } });
    const capexLine = await db.budgetLine.create({ data: { budgetId: capex.id, description: "Server", amount: 9000 } });

    await expect(register.linkBudgetLine(admin(), app.id, capexLine.id)).rejects.toThrow(/Only OPEX/);
    await register.linkBudgetLine(admin(), app.id, line.id);
    await expect(register.linkBudgetLine(admin(), other.id, line.id)).rejects.toThrow(/already pays for "Payroll"/);
    await register.unlinkBudgetLine(admin(), app.id, line.id);
    expect((await db.budgetLine.findUniqueOrThrow({ where: { id: line.id } })).applicationId).toBeNull();
  });
});

describe("can be requested", () => {
  it("refuses new access to an application kept in the register only", async () => {
    const bms = await newApp("Building management", { requestable: false });
    const person = await db.person.create({
      data: { companyId: cxr.id, employeeId: "E-1", firstName: "Aisha", lastName: "Ali", email: "aisha@example.com" },
    });
    await expect(apps.createAssignment(audit, { personId: person.id, applicationId: bms.id, username: null, notes: null })).rejects.toThrow(/register only/);
  });

  it("leaves no server, contract or budget link behind when an application is deleted", async () => {
    const temp = await newApp("Old app");
    await register.updateApplicationDetails(admin(), temp.id, details({ hostingType: "ON_PREMISES", serverIds: [server.id] }));
    const contract = await db.contract.create({ data: { companyId: cxr.id, name: "Old app", vendorId: vendor.id, category: "Support" } });
    await register.linkContract(admin(), temp.id, contract.id);
    await apps.deleteApplication(audit, temp.id);
    expect(await db.infraDeviceApplication.count({ where: { applicationId: temp.id } })).toBe(0);
    expect(await db.contractLink.count({ where: { entityId: temp.id } })).toBe(0);
  });
});
