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
  for (const name of ["raiser", "employee", "boss", "stranger", "named", "leaver", "spaboss"]) {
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
  const spa = await db.department.create({ data: { companyId: company.id, name: "Spa" } });
  ids.spa = spa.id;
  await org.assignDepartmentHead(actor, { departmentId: spa.id, personId: ids.spaboss! });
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
async function send(from: string, requester = from, items = 1): Promise<string> {
  const { submitPublicRequestAction } = await import("@/modules/requests/actions");
  const result = await as(await load(from), () =>
    submitPublicRequestAction({
      slug, requesterName: `${requester} Person`, requesterEmail: `${requester}@test.local`, requesterEmployeeId: requester,
      requesterCompanyId: ids.company, requesterDepartmentId: ids.department, requesterPositionTitle: "Agent",
      requestedForName: "employee Person", requestedForEmail: "employee@test.local", requestedForEmployeeId: "employee",
      requestedForCompanyId: ids.company, requestedForDepartmentId: ids.department, requestedForPositionTitle: "Agent",
      fieldValues: { why_needed: "New hire" }, items: Array.from({ length: items }, () => ({ itemType: "APPLICATION", applicationId: ids.app, fieldValues: {} })), website: "",
    }),
  );
  if (!result.ok) throw new Error(`${result.error} ${JSON.stringify(result.fieldErrors)}`);
  return result.data.requestId;
}

async function decide(requestId: string, action: "APPROVED" | "REJECTED" | "CORRECTION_REQUESTED", comments?: string) {
  const engine = await import("@/modules/workflow/engine");
  const step = await activeStep(requestId);
  await engine.applyApprovalAction(actor, { stepInstanceId: step.id, actingPersonId: ids.boss!, action, comments, viaSecureToken: true });
}

const activeStep = (requestId: string) =>
  db.workflowStepInstance.findFirstOrThrow({
    where: { status: "ACTIVE", workflowInstance: { requestItem: { requestId } } },
    include: { assignments: true },
  });

/** Send it back, and read the link out of the email that goes to the requester. */
async function sentBack(requestId: string): Promise<string> {
  await decide(requestId, "CORRECTION_REQUESTED", "Please check the details");
  const item = await db.requestItem.findFirstOrThrow({ where: { requestId, status: "CORRECTION_REQUESTED" } });
  const email = await db.notification.findFirstOrThrow({
    where: { eventType: "CORRECTION_REQUESTED", entityId: item.id }, orderBy: { createdAt: "desc" },
  });
  return decodeURIComponent(/token=([^"&\s]+)/.exec(email.body)![1]!);
}

/** Correct through the link, signed out. */
async function correct(token: string, changes: Record<string, string> = {}) {
  const { submitCorrectionAction } = await import("@/modules/requests/actions");
  expect(currentUser).toBeNull();
  return submitCorrectionAction(token, {
    fieldValues: { why_needed: "New hire" },
    participant: {
      requesterName: "raiser Person", requesterEmail: "raiser@test.local", requesterEmployeeId: "raiser", requesterDepartment: "Front Office", requesterPosition: "Agent",
      requestedForName: "employee Person", requestedForEmail: "employee@test.local", requestedForEmployeeId: "employee", requestedForDepartment: "Front Office", requestedForPosition: "Agent",
      ...changes,
    },
  });
}
const toNamed = { requestedForName: "named Person", requestedForEmail: "named@test.local", requestedForEmployeeId: "named" };

const see = async (who: string, id: string) => (await import("@/modules/requests/mine")).getMyRequest(await load(who), id);
const listed = async (who: string, closed = false) =>
  (await (await import("@/modules/requests/mine")).listMyRequests(await load(who), closed)).rows.map((row) => row.id);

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
    expect(after?.items[0]?.steps[0]?.history.map((event) => event.action)).toEqual(["CORRECTION_REQUESTED", "CORRECTED"]);
  });

  it("leaves cancelling and the evidence PDF to IT", async () => {
    const { cancelRequestAction } = await import("@/modules/requests/actions");
    const { GET } = await import("@/app/api/requests/[id]/pdf/route");
    const id = await send("raiser");
    expect(await as(await load("raiser"), () => cancelRequestAction(id, "changed my mind"))).toMatchObject({ ok: false });
    const pdf = () => GET(new Request(`http://localhost/api/requests/${id}/pdf`), { params: Promise.resolve({ id }) });
    expect((await as(await load("raiser"), pdf)).status).toBe(403);
    expect((await pdf()).status).toBe(401);
    expect((await db.request.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING_APPROVAL");
  });

  it("shows ten to a page, with what needs the person first", async () => {
    const { listMyRequests } = await import("@/modules/requests/mine");
    const viewer = await load("raiser");
    const first = (await listMyRequests(viewer, false)).rows[0]!;
    const oldest = await db.request.findFirstOrThrow({ where: { submittedById: viewer.userId, status: "PENDING_APPROVAL" }, orderBy: { submittedAt: "asc" } });
    expect(first.id).not.toBe(oldest.id);
    const { id, requestNumber, ...copy } = await db.request.findUniqueOrThrow({ where: { id: oldest.id } });
    await db.request.createMany({
      data: Array.from({ length: 23 }, (_, i) => ({ ...copy, fieldData: {}, requestNumber: `${requestNumber}-${i}`, status: "COMPLETED" as const })),
    });
    const closed = await listMyRequests(viewer, true);
    expect(closed.rows).toHaveLength(10);
    const pages = await Promise.all(Array.from({ length: closed.pageCount }, (_, i) => listMyRequests(viewer, true, i + 1)));
    const ids = pages.flatMap((page) => page.rows.map((row) => row.id));
    expect(new Set(ids).size).toBe(closed.total);
    // Past the end is the last page, not an empty one.
    expect(await listMyRequests(viewer, true, 99)).toMatchObject({ page: closed.pageCount });
    await db.request.update({ where: { id }, data: { status: "CORRECTION_REQUESTED" } });
    expect((await listMyRequests(viewer, false)).rows[0]!.id).toBe(id);
    await db.request.update({ where: { id }, data: { status: "PENDING_APPROVAL" } });
    await db.request.deleteMany({ where: { requestNumber: { startsWith: `${requestNumber}-` } } });
  });

  it("hides a request IT deleted", async () => {
    const id = await send("raiser");
    await db.request.update({ where: { id }, data: { deletedAt: new Date() } });
    expect(await see("raiser", id)).toBeNull();
    expect(await listed("raiser")).not.toContain(id);
  });
});

describe("the emailed correction link", () => {
  it("corrects without signing in, once", async () => {
    const id = await send("raiser");
    const token = await sentBack(id);
    expect(await correct(`${token}x`)).toMatchObject({ ok: false });
    // A mistake does not use the link up.
    expect(await correct(token, { requestedForDepartment: "No such place" })).toMatchObject({ ok: false, fieldErrors: { requestedForDepartment: expect.any(String) } });
    const [first, second] = await Promise.all([correct(token), correct(token)]);
    expect([first.ok, second.ok].sort()).toEqual([false, true]);
    expect(await see("raiser", id)).toMatchObject({ status: "PENDING_APPROVAL" });

    // Sent back again: the old link stays dead, the new one works.
    const next = await sentBack(id);
    expect(await correct(token)).toMatchObject({ ok: false });
    expect(await correct(next)).toMatchObject({ ok: true });
  });

  it("dies with every other way the item moves on", async () => {
    const { openMyCorrectionAction } = await import("@/modules/requests/actions");
    const { cancelRequest } = await import("@/modules/requests/service");
    const { validateToken } = await import("@/shared/tokens/secure-tokens");
    const id = await send("raiser");
    const emailed = await sentBack(id);
    const item = await db.requestItem.findFirstOrThrow({ where: { requestId: id } });
    const opened = await as(await load("raiser"), () => openMyCorrectionAction(item.id));
    if (!opened.ok) throw new Error(opened.error);
    // Corrected from the login: the emailed link is spent as well.
    expect(await correct(new URL(opened.data.href, "http://localhost").searchParams.get("token")!)).toMatchObject({ ok: true });
    expect(await validateToken(emailed, "CORRECTION_EDIT")).toMatchObject({ valid: false, reason: "revoked" });

    const cancelled = await send("raiser");
    const link = await sentBack(cancelled);
    await cancelRequest(actor, cancelled, "Not needed");
    expect(await validateToken(link, "CORRECTION_EDIT")).toMatchObject({ valid: false, reason: "revoked" });
    // And a correction link is not an approval link.
    expect(await validateToken(link, "APPROVAL_ACTION")).toMatchObject({ valid: false, reason: "wrong_purpose" });
  });

  it("stops working when the requester leaves", async () => {
    const id = await send("raiser", "leaver");
    const token = await sentBack(id);
    await db.person.update({ where: { id: ids.leaver! }, data: { isActive: false } });
    expect(await correct(token)).toMatchObject({ ok: false });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "CORRECTION_REQUESTED" });
  });
});

describe("correcting who a request is for", () => {
  it("moves the linked person, not only the name", async () => {
    const id = await send("raiser");
    expect(await correct(await sentBack(id), toNamed)).toMatchObject({ ok: true });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedForPersonId: ids.named, requestedForName: "named Person" });
    expect(await see("named", id)).toMatchObject({ forMe: true });
    expect(await see("employee", id)).toBeNull();
    expect(await db.auditEvent.count({ where: { eventType: "request.correction_submitted", action: { contains: "now for named Person instead of employee Person" } } })).toBe(1);
  });

  it("keeps the person when only a typo in the email or ID is fixed", async () => {
    const id = await send("raiser");
    expect(await correct(await sentBack(id), { requestedForEmail: "employee.new@test.local" })).toMatchObject({ ok: true });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedForPersonId: ids.employee, requestedForEmail: "employee.new@test.local" });
    // Nobody in People yet: no link is left to the first person.
    expect(await correct(await sentBack(id), { requestedForName: "New Joiner", requestedForEmail: "joiner@test.local", requestedForEmployeeId: "J-1" })).toMatchObject({ ok: true });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedForPersonId: null });
  });

  it("asks the new department's head, and no longer the old one", async () => {
    const engine = await import("@/modules/workflow/engine");
    const id = await send("raiser");
    expect(await correct(await sentBack(id), { requestedForDepartment: "Spa" })).toMatchObject({ ok: true });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedForDepartmentId: ids.spa });
    const step = await activeStep(id);
    expect(step.assignments.map((row) => row.personId)).toEqual([ids.spaboss]);
    await expect(decide(id, "APPROVED")).rejects.toThrow("not an assigned approver");
    await engine.applyApprovalAction(actor, { stepInstanceId: step.id, actingPersonId: ids.spaboss!, action: "APPROVED", viaSecureToken: true });
    expect(await see("raiser", id)).toMatchObject({ status: "IMPLEMENTATION_PENDING" });
  });

  it("holds a correction to the rules of a new request", async () => {
    const id = await send("raiser");
    const token = await sentBack(id);
    const approver = { requestedForName: "boss Person", requestedForEmail: "boss@test.local", requestedForEmployeeId: "boss" };
    expect(await correct(token, approver)).toMatchObject({ ok: false, error: expect.stringContaining("approves this request") });
    const self = { requestedForName: "raiser Person", requestedForEmail: "raiser@test.local", requestedForEmployeeId: "raiser" };
    expect(await correct(token, self)).toMatchObject({ ok: false, error: expect.stringContaining("somebody other than") });
    expect(await db.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ requestedForPersonId: ids.employee, status: "CORRECTION_REQUESTED" });
  });

  it("does not move a request to someone else while another item is going ahead", async () => {
    const id = await send("raiser", "raiser", 2);
    const token = await sentBack(id);
    expect(await correct(token, toNamed)).toMatchObject({ ok: false, error: expect.stringContaining("already going ahead for employee Person") });
    expect(await correct(token, { requestedForDepartment: "Spa" })).toMatchObject({ ok: false, error: expect.stringContaining("department can't be changed") });
    expect(await correct(token)).toMatchObject({ ok: true });
  });
});

describe("nobody approves what they sent", () => {
  it("counts the signed-in sender, whoever the form names", async () => {
    // The head of the department sends it in a colleague's name.
    await expect(send("boss", "raiser")).rejects.toThrow("so you can't raise it");

    // One already waiting from before this rule: they can't approve it either.
    const id = await send("raiser");
    const boss = await load("boss");
    await db.request.update({ where: { id }, data: { submittedById: boss.userId } });
    await expect(decide(id, "APPROVED")).rejects.toThrow("You can't approve a request you made");
  });
});
