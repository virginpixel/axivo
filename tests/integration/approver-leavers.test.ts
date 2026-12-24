import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Approvers who leave (SDS Doc 06 Ch7, Doc 11 Ch7, Doc 13 Ch7): a head who has
 * left no longer stops a department being saved, a clearance names who takes
 * over, requests waiting on the leaver move with it, and delegations stay with
 * the property of the approver. Checked through the real server actions.
 */

const DB_NAME = "axivo_integration_approver_leavers";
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
  const roles = Object.fromEntries((await db.systemRole.findMany()).map((role) => [role.key, role.id]));
  for (const [code, name] of [["cxr", "Crossroads"], ["hrh", "Hard Rock Hotel"]] as const) {
    ids[code] = (await db.company.create({ data: { name } })).id;
    for (const key of ["IT_ADMINISTRATOR", "IT_SUPPORT", "SYSTEM_ADMINISTRATOR", "READ_ONLY"]) {
      const personId = await person(code, key);
      await db.systemUser.create({ data: { personId, systemRoleId: roles[key]!, username: `${key}-${code}`, passwordHash: "x" } });
    }
  }
  const approvalRoles = Object.fromEntries((await db.approvalRole.findMany()).map((role) => [role.key, role.id]));
  ids.headRole = approvalRoles.DEPARTMENT_HEAD!;
  ids.otherRole = (await db.approvalRole.create({ data: { key: "FINANCE_APPROVAL", name: "Finance Approval" } })).id;
  const definitions = await import("@/modules/workflow/definitions");
  const step = { stepType: "APPROVAL" as const, allowDelegation: true, commentsRequired: false };
  for (const [key, approvalRoleId, approvalRule] of [
    ["any", ids.headRole, "ANY"], ["all", ids.headRole, "ALL"], ["role", ids.otherRole, "ANY"],
  ] as const) {
    const workflow = await definitions.createWorkflow({ actorLabel: "Test" }, {
      companyId: ids.cxr!, name: key, description: null, isDefault: false,
      steps: [{ ...step, stepName: "Approval", approvalRoleId, approvalRule }],
    });
    ids[`${key}Flow`] = workflow.id;
  }
  const requestType = await db.requestType.create({ data: { companyId: ids.cxr!, name: "Access", kind: "APPLICATION_ACCESS" } });
  const form = await db.form.create({ data: { companyId: ids.cxr!, requestTypeId: requestType.id, name: "Access", slug: "access", workflowId: ids.anyFlow! } });
  ids.form = form.id;
  ids.formVersion = (await db.formVersion.create({ data: { formId: form.id, versionNumber: 1 } })).id;
}, 300_000);

afterAll(async () => {
  await db?.$disconnect();
});

let counter = 0;
async function person(code: "cxr" | "hrh", firstName: string, extra: Record<string, unknown> = {}) {
  counter += 1;
  const row = await db.person.create({
    data: { companyId: ids[code]!, firstName, lastName: "Test", email: `p${counter}@test.local`, employeeId: `E${counter}`, ...extra },
  });
  return row.id;
}
async function department(code: "cxr" | "hrh", name: string, heads: string[]) {
  const row = await db.department.create({ data: { companyId: ids[code]!, name, departmentHeads: { create: heads.map((personId) => ({ personId })) } } });
  return row.id;
}
/** A request that has reached its approval step, as a submitted one does. */
async function request(departmentId: string | null, flow = "any", requestedForPersonId: string | null = null) {
  const engine = await import("@/modules/workflow/engine");
  counter += 1;
  const row = await db.request.create({
    data: {
      requestNumber: `REQ-T-${counter}`, companyId: ids.cxr!, formId: ids.form!, formVersionId: ids.formVersion!, fieldData: {},
      requesterName: "Asker", requesterEmail: "asker@test.local", requestedForName: "New", requestedForEmail: "new@test.local",
      requestedForDepartmentId: departmentId, requestedForPersonId, items: { create: { itemType: "APPLICATION", targetNameSnapshot: "Opera" } },
    },
    include: { items: true },
  });
  const instanceId = await db.$transaction((tx) => engine.createInstanceForItem(tx, row.items[0]!.id, ids[`${flow}Flow`]!));
  await engine.activateStep({ actorLabel: "Test" }, instanceId, 1);
  const step = await db.workflowStepInstance.findFirstOrThrow({ where: { workflowInstanceId: instanceId } });
  return { number: row.requestNumber, itemId: row.items[0]!.id, stepId: step.id };
}
const waitingOn = async (stepId: string) =>
  (await db.approvalAssignment.findMany({ where: { workflowStepInstanceId: stepId, actedAt: null } })).map((row) => row.personId).sort();
/** Approval emails queued for a step, by address. */
const emailed = async (stepId: string) =>
  (await db.notification.findMany({ where: { entityId: stepId, eventType: "APPROVAL_REQUIRED" }, orderBy: { createdAt: "asc" }, include: { recipients: true } }))
    .map((row) => JSON.stringify(row.recipients.map((recipient) => recipient.email)));
const emailOf = async (id: string) => (await db.person.findUniqueOrThrow({ where: { id } })).email;
const headsOf = async (departmentId: string) =>
  (await db.departmentHead.findMany({ where: { departmentId, isActive: true, deletedAt: null } })).map((row) => row.personId).sort();
const at = (role: string, code: "cxr" | "hrh") => load(role, ids[code]!);
const save = async (user: User, id: string, name: string, headPersonIds: string[]) => {
  const org = await import("@/modules/organization/actions");
  return as(user, () => org.updateDepartmentAction(id, { companyId: ids.cxr, name, headPersonIds }));
};
async function clear(personId: string, replacements: { dutyId: string; personId: string | null }[], who?: User) {
  const assets = await import("@/modules/assets/actions");
  const user = who ?? (await at("SYSTEM_ADMINISTRATOR", "cxr"));
  const open = await db.clearance.findFirst({ where: { personId, status: "IN_PROGRESS" } });
  if (!open) {
    const started = await as(user, () => assets.startClearanceAction(personId));
    if (!started.ok) return started;
  }
  const { id } = await db.clearance.findFirstOrThrow({ where: { personId, status: "IN_PROGRESS" } });
  return as(user, () => assets.completeClearanceAction({ clearanceId: id, finalStatus: "RESIGNED", replacements }));
}
const dutyOf = async (personId: string, name: string) => {
  const { approverDuties } = await import("@/modules/workflow/leavers");
  return (await approverDuties(personId)).find((duty) => duty.name === name)!.id;
};

describe("a department whose head has left", () => {
  it("saves with a new head, and hands over what was waiting", async () => {
    const [left, next] = [await person("cxr", "Left"), await person("cxr", "Next")];
    const finance = await department("cxr", "Finance", [left]);
    const before = await request(finance);
    expect(await waitingOn(before.stepId)).toEqual([left]);
    // Left without a clearance that knew about departments, as on the live copy.
    await db.person.update({ where: { id: left }, data: { isActive: false, employmentStatus: "RESIGNED" } });
    const stranded = await request(finance);
    expect(await waitingOn(stranded.stepId)).toEqual([]);

    // The window used to send the leaver along unseen, which was refused.
    const it = await at("IT_ADMINISTRATOR", "cxr");
    expect(await save(it, finance, "Finance", [left, next])).toMatchObject({ ok: true, data: { moved: 2 } });
    expect(await headsOf(finance)).toEqual([next]);
    for (const { stepId } of [before, stranded]) {
      expect(await waitingOn(stepId)).toEqual([next]);
      expect((await emailed(stepId)).at(-1)).toContain(await emailOf(next));
    }
    // Saving again asks nobody twice.
    const count = await db.notification.count();
    expect(await save(it, finance, "Finance", [next])).toMatchObject({ ok: true, data: { moved: 0 } });
    expect(await db.notification.count()).toBe(count);
  }, 60_000);

  it("still refuses to add somebody who has left, or somebody of another property", async () => {
    const gone = await person("cxr", "Gone", { isActive: false });
    const [head, saiiHead, stranger] = [await person("cxr", "Head"), await person("hrh", "Saii"), await person("hrh", "Stranger")];
    const kitchen = await department("cxr", "Kitchen", [head, saiiHead]);
    const it = await at("IT_ADMINISTRATOR", "cxr");
    expect(await save(it, kitchen, "Kitchen", [head, gone])).toMatchObject({ ok: false, error: "Department Heads must be active employees." });
    expect(await save(it, kitchen, "Kitchen", [head, stranger])).toMatchObject({ ok: false, error: "Employee not found." });
    // A head from another property who is there already can stay.
    expect(await save(it, kitchen, "Kitchen", [head, saiiHead])).toMatchObject({ ok: true });
    expect(await headsOf(kitchen)).toEqual([head, saiiHead].sort());
    // And another property's administrator cannot touch it at all.
    expect(await save(await at("IT_ADMINISTRATOR", "hrh"), kitchen, "Kitchen", [])).toMatchObject({ ok: false, error: "Department not found." });
  }, 60_000);
});

describe("clearing somebody who approves", () => {
  it("needs an answer for each department and role, then moves what waits on them", async () => {
    const [leaver, next, finance] = [await person("cxr", "Leaver"), await person("cxr", "Next"), await person("cxr", "Finance")];
    const spa = await department("cxr", "Spa", [leaver]);
    await db.approvalRoleAssignment.create({ data: { companyId: ids.cxr!, approvalRoleId: ids.otherRole!, personId: leaver } });
    const [head, role] = [await request(spa), await request(spa, "role")];
    const [spaDuty, roleDuty] = [await dutyOf(leaver, "Spa"), await dutyOf(leaver, "Finance Approval")];

    expect(await clear(leaver, [])).toMatchObject({ ok: false, fieldErrors: { [`replacement-${spaDuty}`]: expect.stringContaining("Spa"), [`replacement-${roleDuty}`]: expect.any(String) } });
    expect(await clear(leaver, [{ dutyId: spaDuty, personId: leaver }, { dutyId: roleDuty, personId: null }])).toMatchObject({ ok: false, fieldErrors: { [`replacement-${spaDuty}`]: "Pick someone who still works here." } });
    expect(await db.person.findUniqueOrThrow({ where: { id: leaver } })).toMatchObject({ isActive: true });

    const done = await clear(leaver, [{ dutyId: spaDuty, personId: next }, { dutyId: roleDuty, personId: finance }]);
    expect(done).toMatchObject({ ok: true, data: { stuck: [] } });
    expect((done as { data: { moved: string[] } }).data.moved.sort()).toEqual([head.number, role.number].sort());
    expect(await db.person.findUniqueOrThrow({ where: { id: leaver } })).toMatchObject({ isActive: false, employmentStatus: "RESIGNED" });
    expect(await headsOf(spa)).toEqual([next]);
    expect(await waitingOn(head.stepId)).toEqual([next]);
    expect(await waitingOn(role.stepId)).toEqual([finance]);
    // The leaver's link is dead, the replacement's email is out, and they can approve.
    expect(await db.secureToken.count({ where: { targetId: head.stepId, personId: leaver, revokedAt: null } })).toBe(0);
    expect((await emailed(head.stepId)).at(-1)).toContain(await emailOf(next));
    const engine = await import("@/modules/workflow/engine");
    await engine.applyApprovalAction({ actorLabel: "Test" }, { stepInstanceId: head.stepId, actingPersonId: next, action: "APPROVED", viaSecureToken: true });
    expect(await db.workflowStepInstance.findUniqueOrThrow({ where: { id: head.stepId } })).toMatchObject({ status: "APPROVED" });
  }, 60_000);

  it("leaves a request for the replacement themself, or with no replacement, to be transferred", async () => {
    const [leaver, next] = [await person("cxr", "Leaver"), await person("cxr", "Next")];
    const gym = await department("cxr", "Gym", [leaver]);
    const [own, other] = [await request(gym, "any", next), await request(gym)];
    expect(await clear(leaver, [{ dutyId: await dutyOf(leaver, "Gym"), personId: next }])).toMatchObject({ ok: true, data: { moved: [other.number], stuck: [own.number] } });
    expect(await waitingOn(own.stepId)).toEqual([leaver]);

    const last = await person("cxr", "Last");
    const pool = await department("cxr", "Pool", [last]);
    const waiting = await request(pool);
    expect(await clear(last, [{ dutyId: await dutyOf(last, "Pool"), personId: null }])).toMatchObject({ ok: true, data: { moved: [], stuck: [waiting.number] } });
    expect(await headsOf(pool)).toEqual([]);
  }, 60_000);

  it("leaves the other heads as they are, and does not email them again", async () => {
    const [leaver, stays, next, stand] = [await person("cxr", "Leaver"), await person("cxr", "Stays"), await person("cxr", "Next"), await person("cxr", "Stand")];
    const bar = await department("cxr", "Bar", [leaver, stays]);
    const waiting = await request(bar, "all");
    await clear(leaver, [{ dutyId: await dutyOf(leaver, "Bar"), personId: next }]);
    expect(await waitingOn(waiting.stepId)).toEqual([stays, next].sort());
    const emails = await emailed(waiting.stepId);
    expect(emails.filter((row) => row.includes("@test.local")).length).toBe(3);
    const address = await emailOf(stays);
    expect(emails.filter((row) => row.includes(`"${address}"`)).length).toBe(1);

    // Somebody standing in for the leaver hands it back too.
    const shop = await department("cxr", "Shop", [next]);
    const day = 86_400_000;
    await db.delegation.create({ data: { companyId: ids.cxr!, fromPersonId: next, toPersonId: stand, startDate: new Date(Date.now() - day), endDate: new Date(Date.now() + day) } });
    const delegated = await request(shop);
    expect(await waitingOn(delegated.stepId)).toEqual([stand]);
    expect(await clear(next, [{ dutyId: await dutyOf(next, "Shop"), personId: stays }, { dutyId: await dutyOf(next, "Bar"), personId: null }])).toMatchObject({ ok: true });
    expect(await waitingOn(delegated.stepId)).toEqual([stays]);
    // With another head left on "all must approve", the leaver no longer holds it up.
    expect(await waitingOn(waiting.stepId)).toEqual([stays]);
  }, 60_000);

  it("does not ask a leaver again when a corrected request comes back", async () => {
    const [leaver, next] = [await person("cxr", "Leaver"), await person("cxr", "Next")];
    const lab = await department("cxr", "Lab", [leaver]);
    const waiting = await request(lab);
    const engine = await import("@/modules/workflow/engine");
    await engine.applyApprovalAction({ actorLabel: "Test" }, { stepInstanceId: waiting.stepId, actingPersonId: leaver, action: "CORRECTION_REQUESTED", comments: "Fix it", viaSecureToken: true });
    await clear(leaver, [{ dutyId: await dutyOf(leaver, "Lab"), personId: next }]);
    const address = await emailOf(leaver);
    const toLeaver = async () => (await emailed(waiting.stepId)).filter((row) => row.includes(`"${address}"`)).length;
    const before = await toLeaver();
    await engine.resumeAfterCorrection({ actorLabel: "Test" }, waiting.itemId);
    expect(await waitingOn(waiting.stepId)).toEqual([next]);
    expect(await toLeaver()).toBe(before);
  }, 60_000);

  it("keeps to the user's own rights and properties", async () => {
    const [leaver, next, stranger] = [await person("cxr", "Leaver"), await person("cxr", "Next"), await person("hrh", "Stranger")];
    const store = await department("cxr", "Store", [leaver]);
    const saiiStore = await department("hrh", "HRH Store", [leaver]);
    await db.approvalRoleAssignment.create({ data: { companyId: ids.cxr!, approvalRoleId: ids.otherRole!, personId: leaver } });
    const [storeDuty, roleDuty] = [await dutyOf(leaver, "Store"), await dutyOf(leaver, "Finance Approval")];
    const answers = (head: string | null, role: string | null) => [{ dutyId: storeDuty, personId: head }, { dutyId: roleDuty, personId: role }];
    const [itAdmin, support] = [await at("IT_ADMINISTRATOR", "cxr"), await at("IT_SUPPORT", "cxr")];

    // Another property's IT cannot start or complete it.
    expect(await clear(leaver, answers(next, null), await at("IT_ADMINISTRATOR", "hrh"))).toMatchObject({ ok: false, error: "Employee not found." });
    // IT Support cannot set department heads, an IT Administrator cannot give approval roles.
    expect(await clear(leaver, answers(next, null), support)).toMatchObject({ ok: false, error: "You can't choose who takes over Store." });
    expect(await clear(leaver, answers(next, next), itAdmin)).toMatchObject({ ok: false, error: "You can't choose who takes over Finance Approval." });
    // Nor can a person of an uncovered property be put in by their id.
    expect(await clear(leaver, answers(stranger, null), itAdmin)).toMatchObject({ ok: false, error: "Employee not found." });
    expect(await headsOf(store)).toEqual([leaver]);

    expect(await clear(leaver, answers(next, null), itAdmin)).toMatchObject({ ok: true });
    expect(await headsOf(store)).toEqual([next]);
    // The other property's department is left for those who cover it.
    expect(await headsOf(saiiStore)).toEqual([leaver]);
  }, 60_000);

  it("is the only way to resign or terminate somebody", async () => {
    const people = await import("@/modules/people/actions");
    const id = await person("cxr", "Stays");
    const it = await at("IT_ADMINISTRATOR", "cxr");
    for (const status of ["RESIGNED", "TERMINATED"]) {
      expect(await as(it, () => people.setEmploymentStatusAction(id, status))).toMatchObject({ ok: false, error: "Resigned and Terminated are set by completing a clearance." });
    }
    expect(await as(it, () => people.setEmploymentStatusAction(id, "ON_LEAVE"))).toMatchObject({ ok: true });
  }, 60_000);
});

describe("delegations", () => {
  const dates = { startDate: "2026-01-01", endDate: "2026-02-01" };
  const visible = async (user: User) => {
    const { companyWhere } = await import("@/shared/auth/scope");
    return (await db.delegation.findMany({ where: { deletedAt: null, ...companyWhere(user) } })).map((row) => row.id);
  };

  it("belong to the approver's property, and only those who cover it reach them", async () => {
    const actions = await import("@/modules/workflow/actions");
    const [cxr, hrh] = [await person("cxr", "Cxr"), await person("hrh", "Hrh")];
    const [cxrIt, hrhIt, all] = [await at("IT_ADMINISTRATOR", "cxr"), await at("IT_ADMINISTRATOR", "hrh"), await at("SYSTEM_ADMINISTRATOR", "hrh")];
    const input = { fromPersonId: cxr, toPersonId: hrh, ...dates };

    // Either person outside your property is not found.
    expect(await as(cxrIt, () => actions.createDelegationAction(input))).toMatchObject({ ok: false, error: "Employee not found." });
    expect(await as(hrhIt, () => actions.createDelegationAction(input))).toMatchObject({ ok: false, error: "Employee not found." });
    // Somebody who covers both may delegate across.
    const made = await as(all, () => actions.createDelegationAction(input));
    expect(made).toMatchObject({ ok: true });
    const id = (made as { data: { id: string } }).data.id;
    expect(await db.delegation.findUniqueOrThrow({ where: { id } })).toMatchObject({ companyId: ids.cxr });

    expect(await visible(cxrIt)).toContain(id);
    expect(await visible(hrhIt)).not.toContain(id);
    expect(await as(hrhIt, () => actions.setDelegationActiveAction(id, false))).toMatchObject({ ok: false, error: "Delegation not found." });
    expect(await as(cxrIt, () => actions.setDelegationActiveAction(id, false))).toMatchObject({ ok: true });
    // Seeing them is not managing them, and a company sent by the browser is refused.
    expect(await as(await at("READ_ONLY", "cxr"), () => actions.setDelegationActiveAction(id, true))).toMatchObject({ ok: false });
    expect(await as(all, () => actions.createDelegationAction({ ...input, companyId: ids.hrh }))).toMatchObject({ ok: false });
  }, 60_000);

  it("need two people who still work here", async () => {
    const actions = await import("@/modules/workflow/actions");
    const [a, gone] = [await person("cxr", "Here"), await person("cxr", "Gone", { isActive: false })];
    const it = await at("IT_ADMINISTRATOR", "cxr");
    expect(await as(it, () => actions.createDelegationAction({ fromPersonId: a, toPersonId: gone, ...dates }))).toMatchObject({ ok: false, fieldErrors: { toPersonId: "Pick someone who still works here." } });
    expect(await as(it, () => actions.createDelegationAction({ fromPersonId: a, toPersonId: a, ...dates }))).toMatchObject({ ok: false, fieldErrors: { toPersonId: "A person cannot delegate to themselves." } });
  }, 60_000);

  it("cover the first and last days in full, by the organisation's clock", async () => {
    const actions = await import("@/modules/workflow/actions");
    const { resolveApprovers } = await import("@/modules/workflow/engine");
    const { invalidateRuntimeConfig } = await import("@/shared/settings/runtime");
    const { setSetting, getSetting, SETTING_KEYS } = await import("@/shared/settings/settings");
    const general = await getSetting<Record<string, string>>(SETTING_KEYS.GENERAL);
    await setSetting({ actorLabel: "Test" }, { category: "system", key: SETTING_KEYS.GENERAL, value: { ...general, defaultTimezone: "Indian/Maldives" } });
    invalidateRuntimeConfig();

    const [head, stand] = [await person("cxr", "Away"), await person("cxr", "Stand")];
    const desk = await department("cxr", "Front Desk", [head]);
    const it = await at("IT_ADMINISTRATOR", "cxr");
    const make = (startDate: string, endDate: string) => as(it, () => actions.createDelegationAction({ fromPersonId: head, toPersonId: stand, startDate, endDate }));
    expect(await make("2026-03-10", "2026-03-09")).toMatchObject({ ok: false, fieldErrors: { endDate: "The end date can't be before the start date." } });
    expect(await make("2026-03-10", "2026-03-10")).toMatchObject({ ok: true });

    const role = await db.approvalRole.findFirstOrThrow({ where: { key: "DEPARTMENT_HEAD" } });
    const asked = async (instant: string) => {
      vi.setSystemTime(new Date(instant));
      return (await resolveApprovers(db, { companyId: ids.cxr!, approvalRoleId: role.id, requestedForDepartmentId: desk, allowDelegation: true })).map((row) => row.person.id);
    };
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // Midnight in the Maldives is 19:00 UTC the evening before.
      expect(await asked("2026-03-09T18:59:59.000Z")).toEqual([head]);
      expect(await asked("2026-03-09T19:00:00.000Z")).toEqual([stand]);
      expect(await asked("2026-03-10T18:59:59.000Z")).toEqual([stand]);
      expect(await asked("2026-03-10T19:00:00.000Z")).toEqual([head]);
    } finally {
      vi.useRealTimers();
      await setSetting({ actorLabel: "Test" }, { category: "system", key: SETTING_KEYS.GENERAL, value: general });
      invalidateRuntimeConfig();
    }
  }, 60_000);
});
