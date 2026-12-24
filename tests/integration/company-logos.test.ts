import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";
import zlib from "node:zlib";

/**
 * Company logos (SDS Doc 06 Ch2): one logo per company, on its request forms
 * and on the documents generated for its people, and never another company's.
 */

const DB_NAME = "axivo_integration_company_logos";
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

// The documents are checked by what they are asked to show.
const rendered: import("@/shared/pdf/pdf").PdfDefinition[] = [];
vi.mock("@/shared/pdf/pdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/pdf/pdf")>();
  return {
    ...actual,
    renderPdf: async (definition: import("@/shared/pdf/pdf").PdfDefinition) => {
      rendered.push(definition);
      return actual.renderPdf(definition);
    },
  };
});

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

/** A real 2x2 PNG with transparency; `shade` tells one logo from another. */
function png(shade: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]);
  const row = [0, shade, shade, shade, 255, shade, shade, shade, 0];
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.from([...row, ...row]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function withFile(content: Buffer, name = "logo.png"): FormData {
  const form = new FormData();
  form.set("logo", new File([new Uint8Array(content)], name));
  return form;
}

const details = (name: string) => ({ name, description: undefined });
const logoPathOf = async (id: string) => (await db.company.findUniqueOrThrow({ where: { id } })).logoPath;

/** A request filed under one company for a person at another, and its PDF header. */
async function evidenceHeader(filedUnder: string, forCompany: string, sharedForm = false) {
  const { buildRequestEvidencePdf } = await import("@/modules/requests/evidence-pdf");
  const form = await db.form.create({
    data: {
      companyId: sharedForm ? null : ids[filedUnder]!, name: `Access for ${forCompany} ${Date.now()}`, slug: `access-${filedUnder}-${forCompany}-${Date.now()}`,
      requestTypeId: ids[`${filedUnder}Type`]!, workflowId: ids[`${filedUnder}Workflow`]!,
    },
  });
  const version = await db.formVersion.create({ data: { formId: form.id, versionNumber: 1 } });
  const request = await db.request.create({
    data: {
      requestNumber: `T-${filedUnder}-${forCompany}-${Date.now()}`, companyId: ids[filedUnder]!, formId: form.id, formVersionId: version.id,
      requesterName: "A", requesterEmail: "a@test.local", requestedForName: "B", requestedForEmail: "b@test.local",
      requestedForCompanyId: ids[forCompany]!, fieldData: {},
    },
  });
  rendered.length = 0;
  await buildRequestEvidencePdf(await sysAdmin(), request.id);
  return rendered[0]!;
}

describe("company logos", () => {
  it("keeps the earlier logos until a company has its own", async () => {
    const { storage } = await import("@/shared/storage/storage");
    const { headerLogos } = await import("@/modules/organization/logo");
    const { SETTING_KEYS } = await import("@/shared/settings/settings");
    const stored = await storage.save(png(10), "png", "generated-logos");
    await db.systemSetting.create({
      data: { key: SETTING_KEYS.GENERATED_LOGOS, category: "branding", value: { left: { storageKey: stored.storageKey, mime: "image/png" }, center: null, right: null } },
    });
    expect((await headerLogos(ids.cxr!))?.left?.equals(png(10))).toBe(true);
  });

  it("takes only a working PNG or JPG, whatever the file is called", async () => {
    const actions = await import("@/modules/organization/actions");
    const admin = await sysAdmin();
    const damaged = png(1);
    damaged.fill(0xff, 41, 50);
    for (const bad of [Buffer.from("<svg/>"), damaged, png(1).subarray(0, 40)]) {
      const result = await as(admin, () => actions.updateCompanyAction(ids.cxr!, details("Crossroads"), withFile(bad)));
      expect(result).toMatchObject({ ok: false, fieldErrors: { logo: "The logo must be a working PNG or JPG image." } });
    }
    expect(await logoPathOf(ids.cxr!)).toBeNull();
  });

  it("is saved with the company, replaced and removed", async () => {
    const actions = await import("@/modules/organization/actions");
    const { storage } = await import("@/shared/storage/storage");
    const admin = await sysAdmin();

    const created = await as(admin, () => actions.createCompanyAction(details("SO Maldives"), withFile(png(40))));
    if (!created.ok) throw new Error(created.error);
    ids.so = created.data.id;
    const first = (await logoPathOf(ids.so))!;
    expect((await storage.read(first)).equals(png(40))).toBe(true);

    // Saving other details leaves the logo alone.
    await as(admin, () => actions.updateCompanyAction(ids.so!, details("SO/ Maldives")));
    expect(await logoPathOf(ids.so)).toBe(first);

    await as(admin, () => actions.updateCompanyAction(ids.so!, details("SO/ Maldives"), withFile(png(50))));
    const second = (await logoPathOf(ids.so))!;
    expect(second).not.toBe(first);
    expect(await storage.exists(first)).toBe(false);

    const remove = new FormData();
    remove.set("removeLogo", "1");
    await as(admin, () => actions.updateCompanyAction(ids.so!, details("SO/ Maldives"), remove));
    expect(await logoPathOf(ids.so)).toBeNull();
    expect(await storage.exists(second)).toBe(false);
  });

  it("can only be changed by somebody who manages companies", async () => {
    const actions = await import("@/modules/organization/actions");
    const result = await as(await itAt("hrh"), () => actions.updateCompanyAction(ids.hrh!, details("Hard Rock Hotel"), withFile(png(60))));
    expect(result.ok).toBe(false);
    expect(await logoPathOf(ids.hrh!)).toBeNull();
  });

  it("heads a request PDF with the company the form belongs to", async () => {
    const actions = await import("@/modules/organization/actions");
    const admin = await sysAdmin();
    await as(admin, () => actions.updateCompanyAction(ids.cxr!, details("Crossroads"), withFile(png(70))));
    await as(admin, () => actions.updateCompanyAction(ids.hrh!, details("Hard Rock Hotel"), withFile(png(80))));

    // Crossroads' own form, for somebody at Hard Rock: still Crossroads'.
    const cross = await evidenceHeader("cxr", "hrh");
    expect(cross.branding.logos?.center?.equals(png(70))).toBe(true);
    expect(cross.subtitle).toBe("Crossroads");
    // A shared form's request is filed under the company of the person it is for.
    const shared = await evidenceHeader("hrh", "hrh", true);
    expect(shared.branding.logos?.center?.equals(png(80))).toBe(true);
  });

  it("names a company without a logo instead of borrowing one", async () => {
    const { subtitle, branding } = await evidenceHeader("saii", "cxr");
    expect(branding.logos).toBeUndefined();
    expect(subtitle).toBe("SAii Lagoon");
  });

  it("heads emails with the logo of the company they are about", async () => {
    const { getEmailChrome } = await import("@/modules/notifications/service");
    const { wrapEmail } = await import("@/shared/email/template");
    const { GET } = await import("@/app/api/companies/[id]/logo/route");
    const cross = await getEmailChrome(ids.cxr);
    expect(cross).toMatchObject({ companyName: "Crossroads", logoUrl: expect.stringContaining(`/api/companies/${ids.cxr}/logo`), logoSize: { width: 2, height: 2 } });
    expect(wrapEmail("Hi", "Body", cross)).toContain(`/api/companies/${ids.cxr}/logo`);
    // A company without one is named; nobody else's logo is borrowed.
    const saii = await getEmailChrome(ids.saii);
    expect(saii.logoUrl).toBeNull();
    expect(wrapEmail("Hi", "Body", saii)).toContain("SAii Lagoon</span>");
    // About no company in particular: the brand.
    expect((await getEmailChrome(null)).companyName).toBeUndefined();

    // A mail program loads the picture without signing in.
    const load = (id: string) => GET(new Request("http://localhost"), { params: Promise.resolve({ id }) });
    const response = await load(ids.cxr!);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer()).equals(png(70))).toBe(true);
    expect((await load(ids.saii!)).status).toBe(404);
    expect((await load("../../etc/passwd")).status).toBe(404);
  });

  it("reads the size of a PNG and a JPG", async () => {
    const { imageSize } = await import("@/modules/organization/logo");
    expect(imageSize(png(1))).toEqual({ width: 2, height: 2 });
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 11, 8, 0, 60, 1, 44, 3, 0, 0, 0]);
    expect(imageSize(jpg)).toEqual({ width: 300, height: 60 });
    expect(imageSize(Buffer.from("not a picture"))).toBeNull();
  });

  it("heads generated documents with the employee's company", async () => {
    const service = await import("@/modules/assets/service");
    const category = await db.assetCategory.create({ data: { name: "Laptops" } });
    const asset = await db.asset.create({ data: { companyId: ids.cxr!, categoryId: category.id, name: "Laptop", status: "ASSIGNED" } });
    const assignment = await db.assetAssignment.create({ data: { assetId: asset.id, personId: ids.hrhPerson!, status: "ASSIGNED" } });
    rendered.length = 0;
    await service.renderHandoverPreview(ids.hrhPerson!, [assignment.id]);
    expect(rendered[0]!.branding.logos?.center?.equals(png(80))).toBe(true);

    const clearance = await service.startClearance({ actorLabel: "Test" }, ids.hrhPerson!);
    await db.clearanceItem.updateMany({ where: { clearanceId: clearance.id }, data: { status: "RECEIVED" } });
    rendered.length = 0;
    await service.completeClearance({ actorLabel: "Test" }, clearance.id, "RESIGNED", {
      replacements: [], covers: () => true, mayChoose: { DEPARTMENT: true, ROLE: true },
    });
    expect(rendered[0]!.title).toBe("Clearance Form");
    expect(rendered[0]!.branding.logos?.center?.equals(png(80))).toBe(true);
  });
});
