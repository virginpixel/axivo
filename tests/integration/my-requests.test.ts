import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Staff following their own requests (SDS Doc 09 Ch9): who sees one, what they
 * are told, and that they cannot reach or change anybody else's.
 */

const DB_NAME = "axivo_integration_my_requests";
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
const actor = { actorLabel: "Test" };
let slug = "";

async function load(username: string): Promise<User> {
  const account = await db.systemUser.findFirstOrThrow({
    where: { username },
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
  const formsService = await import("@/modules/forms/service");
  const workflows = await import("@/modules/workflow/definitions");
  const roles = Object.fromEntries((await db.systemRole.findMany()).map((role) => [role.key, role.id]));
  const company = await org.createCompany(actor, { name: "Crossroads", description: null, timezone: "UTC", currency: "USD" });
  const department = await db.department.create({ data: { companyId: company.id, name: "Front Office" } });
  ids.company = company.id;
  ids.department = department.id;
  for (const name of ["raiser", "employee", "boss", "stranger", "named"]) {
    const person = await db.person.create({
      data: { companyId: company.id, departmentId: department.id, firstName: name, lastName: "Person", email: `${name}@test.local`, employeeId: name },
    });
    ids[name] = person.id;
    await db.systemUser.create({ data: { personId: person.id, systemRoleId: roles.STAFF!, username: name } });
  }
  const head = await db.approvalRole.upsert({
    where: { key: "DEPARTMENT_HEAD" }, update: {}, create: { name: "Department Head", key: "DEPARTMENT_HEAD", isSystem: true },
  });
  const it = await db.approvalRole.upsert({
    where: { key: "IT_IMPLEMENTATION" }, update: {}, create: { name: "IT Implementation", key: "IT_IMPLEMENTATION", isSystem: true },
  });
  await org.assignDepartmentHead(actor, { departmentId: department.id, personId: ids.boss! });
  const workflow = await workflows.createWorkflow(actor, {
    companyId: company.id, name: "Access", description: null, isDefault: true,
    steps: [
      { stepName: "Department Head", stepType: "APPROVAL", approvalRoleId: head.id, approvalRule: "ANY", allowDelegation: true, commentsRequired: false },
      { stepName: "IT", stepType: "IT_IMPLEMENTATION", approvalRoleId: it.id, approvalRule: "ANY", allowDelegation: false, commentsRequired: false },
    ],
  });
  ids.app = (await db.application.create({ data: { companyId: company.id, name: "Email", requestable: true } })).id;
  const type = await db.requestType.findFirstOrThrow({ where: { companyId: company.id, kind: "APPLICATION_ACCESS" } });
  const form = await formsService.createForm(actor, {
    companyId: company.id, applicationId: null, assetCategoryId: null, requestTypeId: type.id, workflowId: workflow.id,
    name: "Email access", description: null, confirmationMessage: null, allowedAssetCategoryIds: [], allowsMixedItems: false,
    allowsThirdParty: false, thirdPartyWorkflowId: null,
    fields: [{ fieldKey: "why_needed", label: "Why is it needed?", fieldType: "TEXT", isRequired: true, placeholder: null, helpText: null, defaultValue: null, options: undefined, validation: undefined, visibilityRules: undefined }],
  } as unknown as Parameters<typeof formsService.createForm>[1]);
  await formsService.publishForm(actor, form.id);
  slug = (await db.form.findUniqueOrThrow({ where: { id: form.id } })).slug;
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

/** Send a request through the real action, signed in as `from`. */
async function send(from: string, requester = from): Promise<string> {
  const { submitPublicRequestAction } = await import("@/modules/requests/actions");
  const result = await as(await load(from), () =>
    submitPublicRequestAction({
      slug, requesterName: `${requester} Person`, requesterEmail: `${requester}@test.local`, requesterEmployeeId: requester,
      requesterCompanyId: ids.company, requesterDepartmentId: ids.department, requesterPositionTitle: "Agent",
      requestedForName: "employee Person", requestedForEmail: "employee@test.local", requestedForEmployeeId: "employee",
      requestedForCompanyId: ids.company, requestedForDepartmentId: ids.department, requestedForPositionTitle: "Agent",
      fieldValues: { why_needed: "New hire" }, items: [{ itemType: "APPLICATION", applicationId: ids.app, fieldValues: {} }], website: "",
    }),
  );
  if (!result.ok) throw new Error(`${result.error} ${JSON.stringify(result.fieldErrors)}`);
  return result.data.requestId;
}

async function decide(requestId: string, action: "APPROVED" | "REJECTED" | "CORRECTION_REQUESTED", comments?: string) {
  const engine = await import("@/modules/workflow/engine");
  const step = await db.workflowStepInstance.findFirstOrThrow({
    where: { status: "ACTIVE", workflowInstance: { requestItem: { requestId } } },
  });
  await engine.applyApprovalAction(actor, { stepInstanceId: step.id, actingPersonId: ids.boss!, action, comments, viaSecureToken: true });
}

const see = async (who: string, id: string) => (await import("@/modules/requests/mine")).getMyRequest(await load(who), id);
const listed = async (who: string, closed = false) =>
  (await (await import("@/modules/requests/mine")).listMyRequests(await load(who), closed)).map((row) => row.id);

describe("my requests", () => {
  it("shows a request to who raised it and who it is for, and nobody else", async () => {
    const id = await send("raiser");
    for (const who of ["raiser", "employee"]) {
      expect(await listed(who)).toContain(id);
      expect((await see(who, id))?.items[0]?.steps[0]).toMatchObject({ name: "Department Head", waitingOn: ["boss Person"] });
    }
    // Not even the approver, who has the approval email.
    for (const who of ["stranger", "boss"]) {
      expect(await listed(who)).not.toContain(id);
      expect(await see(who, id)).toBeNull();
    }
    const mine = (await see("raiser", id))!;
    expect(mine).toMatchObject({ raised: true, forMe: false, answers: [{ label: "Why is it needed?", value: "New hire" }] });
    expect(await see("employee", id)).toMatchObject({ raised: false, forMe: true });
    // Nothing internal travels with it.
    expect(JSON.stringify(mine)).not.toMatch(/sourceIp|ipAddress|submissionHash|contentHash|implementationNotes/);

    await decide(id, "APPROVED");
    expect(await see("raiser", id)).toMatchObject({ status: "IMPLEMENTATION_PENDING" });
  });

  it("follows the account it was sent from when the form names another requester", async () => {
    const id = await send("raiser", "named");
    expect(await listed("raiser")).toContain(id);
    expect(await listed("named")).toContain(id);
    expect(await listed("stranger")).not.toContain(id);
  });

  it("uses the email only while no person is linked", async () => {
    const id = await send("raiser");
    // Linked to the employee: another person's address on it changes nothing.
    await db.request.update({ where: { id }, data: { requestedForEmail: "stranger@test.local" } });
    expect(await see("stranger", id)).toBeNull();
    await db.request.update({ where: { id }, data: { requestedForPersonId: null } });
    expect(await see("stranger", id)).toMatchObject({ forMe: true, raised: false });
    expect(await see("employee", id)).toBeNull();
  });

  it("names the new approver when IT moves the step", async () => {
    const id = await send("raiser");
    const step = await db.workflowStepInstance.findFirstOrThrow({ where: { status: "ACTIVE", workflowInstance: { requestItem: { requestId: id } } } });
    await db.approvalAssignment.deleteMany({ where: { workflowStepInstanceId: step.id } });
    await db.approvalAssignment.create({ data: { workflowStepInstanceId: step.id, personId: ids.stranger! } });
    expect((await see("raiser", id))?.items[0]?.steps[0]?.waitingOn).toEqual(["stranger Person"]);
  });

  it("gives the reason for a rejection only to who raised it", async () => {
    const id = await send("raiser");
    await decide(id, "REJECTED", "Already has a mailbox");
    expect((await see("raiser", id))?.items[0]).toMatchObject({ status: "REJECTED", rejectionReason: "Already has a mailbox" });
    const theirs = await see("employee", id);
    expect(theirs?.items[0]).toMatchObject({ status: "REJECTED", rejectionReason: null });
    expect(JSON.stringify(theirs)).not.toContain("Already has a mailbox");
    // The IT step it never reached is left out, and it moves to Closed.
    expect(theirs?.items[0]?.steps.map((step) => step.name)).toEqual(["Department Head"]);
    expect(await listed("raiser")).not.toContain(id);
    expect(await listed("raiser", true)).toContain(id);
  });

  it("lets only who raised it correct it, from their own login", async () => {
    const { openMyCorrectionAction, submitCorrectionAction } = await import("@/modules/requests/actions");
    const id = await send("raiser");
    const item = await db.requestItem.findFirstOrThrow({ where: { requestId: id } });
    const open = async (who: string) => as(await load(who), () => openMyCorrectionAction(item.id));
    // Nothing to correct yet.
    expect(await open("raiser")).toMatchObject({ ok: false });

    await decide(id, "CORRECTION_REQUESTED", "Say which outlet");
    expect((await see("raiser", id))?.items[0]).toMatchObject({ canCorrect: true, correctionNote: "Say which outlet" });
    expect((await see("employee", id))?.items[0]).toMatchObject({ canCorrect: false, correctionNote: null });
    const tokens = await db.secureToken.count();
    for (const who of ["employee", "stranger", "boss"]) expect(await open(who)).toMatchObject({ ok: false });
    expect(await openMyCorrectionAction(item.id)).toMatchObject({ ok: false }); // signed out
    expect(await db.secureToken.count()).toBe(tokens);

    const opened = await open("raiser");
    if (!opened.ok) throw new Error(opened.error);
    const token = new URL(opened.data.href, "http://localhost").searchParams.get("token")!;
    expect(await submitCorrectionAction(token, { fieldValues: { why_needed: "New hire at the spa" } })).toMatchObject({ ok: true });
    const after = await see("raiser", id);
    expect(after).toMatchObject({ status: "PENDING_APPROVAL", answers: [{ value: "New hire at the spa" }] });
    expect(after?.items[0]?.steps[0]?.waitingOn).toEqual(["boss Person"]);
  });

  it("leaves cancelling and the evidence PDF to IT", async () => {
    const { cancelRequestAction } = await import("@/modules/requests/actions");
    const { GET } = await import("@/app/api/requests/[id]/pdf/route");
    const id = await send("raiser");
    expect(await as(await load("raiser"), () => cancelRequestAction(id, "changed my mind"))).toMatchObject({ ok: false });
    await expect(
      as(await load("raiser"), () => GET(new Request(`http://localhost/api/requests/${id}/pdf`), { params: Promise.resolve({ id }) })),
    ).rejects.toThrow();
    expect((await db.request.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING_APPROVAL");
  });

  it("hides a request IT deleted", async () => {
    const id = await send("raiser");
    await db.request.update({ where: { id }, data: { deletedAt: new Date() } });
    expect(await see("raiser", id)).toBeNull();
    expect(await listed("raiser")).not.toContain(id);
  });
});
