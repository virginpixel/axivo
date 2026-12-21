import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * Ticketing (SDS Doc 26) against a real database: raising, the queue by
 * property, acknowledging, holds and completion, reopening, comments and
 * internal notes, and Staff sign-in with an email code. Email is never sent:
 * the mailer is replaced, and ticket emails only land in the queue table.
 */

const DB_NAME = "axivo_integration_tickets";
const TEST_DB_URL = `postgresql://axivo:axivo@localhost:5432/${DB_NAME}?schema=public`;

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.REDIS_URL = "redis://localhost:6379";
process.env.SESSION_SECRET = "integration-session-secret-0123456789abcdef0123456789";
process.env.ENCRYPTION_KEY = "integration-encryption-key-0123456789abcdef0123456789";
process.env.TOKEN_SIGNING_KEY = "integration-token-key-0123456789abcdef0123456789abcd";
process.env.STORAGE_PATH = "./storage-integration-test";

const sent: { to: string; subject: string; text?: string }[] = [];
vi.mock("@/shared/email/mailer", () => ({
  sendEmail: async (message: { to: { email: string }[]; subject: string; text?: string }) => {
    sent.push({ to: message.to[0]!.email, subject: message.subject, text: message.text });
  },
}));
// Ticket emails go through the notification queue; keep Redis out of it.
vi.mock("@/shared/queue/queue", () => ({ enqueueEmail: async () => undefined }));

let db: typeof import("@/shared/db").db;
let tickets: typeof import("@/modules/tickets/service");
let codes: typeof import("@/modules/auth/login-code");

const audit = { actorLabel: "integration-test" };
let cxr: { id: string };
let hrh: { id: string };
let hardware: { id: string };
let apps: { id: string };
let other: { id: string };

type TicketUser = Parameters<typeof import("@/modules/tickets/service").createTicket>[0];
let staff: TicketUser;
let colleague: TicketUser;
let itCxr: TicketUser;
let itCxr2: TicketUser;
let itHrh: TicketUser;

async function makeUser(companyId: string, first: string, roleKey: string, permissions: string[], email: string): Promise<TicketUser> {
  const role = await db.systemRole.findUniqueOrThrow({ where: { key: roleKey } });
  const person = await db.person.create({
    data: { companyId, employeeId: `E-${first}`, firstName: first, lastName: "Test", email },
  });
  const user = await db.systemUser.create({
    data: { personId: person.id, systemRoleId: role.id, username: email, passwordHash: roleKey === "STAFF" ? null : "x" },
  });
  return {
    userId: user.id,
    personId: person.id,
    displayName: `${first} Test`,
    companyId,
    systemRoleKey: roleKey,
    permissions: new Set(permissions as never[]),
  };
}

const IT_PERMS = ["tickets.submit", "tickets.view", "tickets.work"];

beforeAll(async () => {
  execSync(
    `docker exec axivo-dev-pg psql -U axivo -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME};"`,
    { stdio: "pipe" },
  );
  const env = { ...process.env, DATABASE_URL: TEST_DB_URL, SEED_ADMIN_USERNAME: "", SEED_ADMIN_EMAIL: "", SEED_ADMIN_PASSWORD: "" };
  execSync(`npx prisma migrate deploy`, { cwd: process.cwd(), env, stdio: "pipe" });
  // Roles, permissions, email templates and the starting categories.
  execSync(`npx tsx prisma/seed.ts`, { cwd: process.cwd(), env, stdio: "pipe" });
  ({ db } = await import("@/shared/db"));
  tickets = await import("@/modules/tickets/service");
  codes = await import("@/modules/auth/login-code");

  cxr = await db.company.create({ data: { name: "Crossroads" } });
  hrh = await db.company.create({ data: { name: "Hard Rock Hotel" } });
  hardware = await db.ticketCategory.findFirstOrThrow({ where: { name: "Computer and laptop" } });
  apps = await db.ticketCategory.findFirstOrThrow({ where: { kind: "APPLICATIONS" } });
  other = await db.ticketCategory.findFirstOrThrow({ where: { kind: "OTHER" } });

  staff = await makeUser(cxr.id, "Aisha", "STAFF", ["tickets.submit"], "aisha@example.test");
  colleague = await makeUser(cxr.id, "Badr", "STAFF", ["tickets.submit"], "badr@example.test");
  itCxr = await makeUser(cxr.id, "Imran", "IT_SUPPORT", IT_PERMS, "imran@example.test");
  itCxr2 = await makeUser(cxr.id, "Jaufar", "IT_SUPPORT", IT_PERMS, "jaufar@example.test");
  itHrh = await makeUser(hrh.id, "Hassan", "IT_SUPPORT", IT_PERMS, "hassan@example.test");
}, 240_000);

afterAll(async () => {
  await db?.$disconnect();
});

const base = () => ({
  companyId: cxr.id,
  categoryId: hardware.id,
  applicationId: null,
  topic: null,
  locationId: null,
  assetId: null,
  title: "Laptop will not start",
  description: "Black screen after the update.",
  requestedForPersonId: null,
  relatedTicketId: null,
});

describe("tickets", () => {
  let ticketId: string;

  it("raises a ticket into the chosen property's queue and tells the requester", async () => {
    const ticket = await tickets.createTicket(staff, audit, base());
    ticketId = ticket.id;
    expect(ticket.number).toMatch(/^TKT-\d{4}-000001$/);
    expect(ticket.status).toBe("NEW");

    const notice = await db.notification.findFirstOrThrow({ where: { entityId: ticket.id, eventType: "ticket.created" }, include: { recipients: true } });
    expect(notice.subject).toContain(ticket.number);
    expect(notice.recipients[0]!.email).toBe("aisha@example.test");

    // IT for Crossroads gets an in-app alert; IT for the other property does not.
    expect(await db.inAppNotification.count({ where: { systemUserId: itCxr.userId, link: `/tickets/${ticket.id}` } })).toBe(1);
    expect(await db.inAppNotification.count({ where: { systemUserId: itHrh.userId } })).toBe(0);

    const queue = await tickets.listQueue(itCxr, { view: "new", page: 1, pageSize: 25 });
    expect(queue.rows.map((row) => row.id)).toContain(ticket.id);
    const elsewhere = await tickets.listQueue(itHrh, { view: "open", page: 1, pageSize: 25 });
    expect(elsewhere.rows).toHaveLength(0);
  });

  it("checks the category's extra field", async () => {
    await expect(tickets.createTicket(staff, audit, { ...base(), categoryId: other.id })).rejects.toMatchObject({ fieldErrors: { topic: expect.any(String) } });
    await expect(tickets.createTicket(staff, audit, { ...base(), categoryId: apps.id })).rejects.toMatchObject({ fieldErrors: { applicationId: expect.any(String) } });
    const typed = await tickets.createTicket(staff, audit, { ...base(), categoryId: apps.id, topic: "Room booking app" });
    expect(typed.topic).toBe("Room booking app");
  });

  it("lets only IT for that property acknowledge, and only once", async () => {
    await expect(tickets.changeStatus(itHrh, audit, ticketId, "acknowledge", null)).rejects.toThrow(/ticket properties/);
    await tickets.changeStatus(itCxr, audit, ticketId, "acknowledge", null);
    await expect(tickets.changeStatus(itCxr2, audit, ticketId, "acknowledge", null)).rejects.toThrow(/moved on|first/);
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket).toMatchObject({ status: "ACKNOWLEDGED", assigneeUserId: itCxr.userId });
    expect(ticket.acknowledgedAt).not.toBeNull();
    expect(await db.notification.count({ where: { entityId: ticketId, eventType: "ticket.acknowledged" } })).toBe(1);
  });

  it("keeps work steps to the assignee and needs a reason to hold", async () => {
    await expect(tickets.changeStatus(itCxr2, audit, ticketId, "start", null)).rejects.toThrow(/assigned to/);
    await tickets.changeStatus(itCxr, audit, ticketId, "start", null);
    await expect(tickets.changeStatus(itCxr, audit, ticketId, "hold", "  ")).rejects.toMatchObject({ fieldErrors: { note: expect.any(String) } });
    await tickets.changeStatus(itCxr, audit, ticketId, "hold", "Waiting for a new charger");
    await db.ticket.update({ where: { id: ticketId }, data: { holdStartedAt: new Date(Date.now() - 3600_000) } });
    await tickets.changeStatus(itCxr, audit, ticketId, "complete", "Replaced the charger.");
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket.status).toBe("COMPLETED");
    expect(ticket.holdSeconds).toBeGreaterThanOrEqual(3600);
    expect(ticket.firstCompletedAt).not.toBeNull();
  });

  it("lets the requester reopen within the window, back into the queue for anyone", async () => {
    await expect(tickets.reopenTicket(colleague, audit, ticketId, "Still broken")).rejects.toThrow();
    await tickets.reopenTicket(staff, audit, ticketId, "Still will not charge");
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(ticket).toMatchObject({ status: "NEW", assigneeUserId: null, reopenCount: 1, completedAt: null });
    // Anyone for the property is told, including whoever completed it.
    expect(await db.inAppNotification.count({ where: { systemUserId: itCxr2.userId, title: { contains: "reopened" } } })).toBe(1);
    expect(await db.inAppNotification.count({ where: { systemUserId: itCxr.userId, title: { contains: "reopened" } } })).toBe(1);
    // Someone else can pick it up this time.
    await tickets.changeStatus(itCxr2, audit, ticketId, "acknowledge", null);
    await tickets.assignTicket(itCxr2, audit, ticketId, itCxr.userId);

    // The completion note is optional.
    await tickets.changeStatus(itCxr, audit, ticketId, "complete", null);
    const completed = await db.notification.findFirstOrThrow({
      where: { entityId: ticketId, eventType: "ticket.completed" },
      orderBy: { createdAt: "desc" },
    });
    expect(completed.body).toContain("was completed by Imran Test.");

    // Completed means closed: no comments, but IT can still add internal notes.
    await expect(tickets.addComment(staff, audit, ticketId, { note: "Thanks!", internal: false })).rejects.toThrow(/Reopen it/);
    await expect(tickets.addComment(itCxr, audit, ticketId, { note: "Done", internal: false })).rejects.toThrow(/Reopen it/);
    await tickets.addComment(itCxr, audit, ticketId, { note: "Old charger kept in store", internal: true });

    await db.ticket.update({ where: { id: ticketId }, data: { completedAt: new Date(Date.now() - 8 * 86400_000) } });
    await expect(tickets.reopenTicket(staff, audit, ticketId, "Again")).rejects.toThrow(/new ticket/);
    // The first completion time stays for the reports.
    const after = await db.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(after.firstCompletedAt!.getTime()).toBeLessThan(after.updatedAt.getTime());
  });

  it("hides internal notes and their pictures from the requester", async () => {
    const ticket = await tickets.createTicket(staff, audit, { ...base(), title: "Printer jam" });
    await tickets.changeStatus(itCxr, audit, ticket.id, "acknowledge", null);
    await tickets.addComment(itCxr, audit, ticket.id, { note: "Toner is on order from the vendor", internal: true });
    await tickets.addComment(itCxr, audit, ticket.id, { note: "I will come by at 3", internal: false });
    await expect(tickets.addComment(staff, audit, ticket.id, { note: "secret", internal: true })).rejects.toThrow(/Only IT/);
    await tickets.addComment(staff, audit, ticket.id, { note: "Thanks", internal: false });

    const forRequester = await tickets.getTicketForRequester(staff.personId, ticket.id);
    expect(forRequester!.events.some((event) => event.internal)).toBe(false);
    const forIt = await tickets.getTicketForIt(itCxr, ticket.id);
    expect(forIt!.events.filter((event) => event.internal)).toHaveLength(1);
    expect(await tickets.getTicketForRequester(colleague.personId, ticket.id)).toBeNull();
    expect(await tickets.getTicketForIt(itHrh, ticket.id)).toBeNull();

    // The IT comment is emailed; the internal note is not.
    const comments = await db.notification.findMany({ where: { entityId: ticket.id, eventType: "ticket.comment" } });
    expect(comments).toHaveLength(1);
    expect(comments[0]!.body).toContain("I will come by at 3");
    // The requester's comment alerts the assignee in Axivo.
    expect(await db.inAppNotification.count({ where: { systemUserId: itCxr.userId, title: { startsWith: "New comment" } } })).toBe(1);
  });

  it("logs a ticket for someone who phoned, acknowledged straight away", async () => {
    const ticket = await tickets.createTicket(itCxr, audit, { ...base(), title: "GM laptop slow" }, {
      logged: { requesterPersonId: colleague.personId, channel: "PHONE", priority: "URGENT", acknowledge: true },
    });
    const saved = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(saved).toMatchObject({ requesterPersonId: colleague.personId, loggedByUserId: itCxr.userId, channel: "PHONE", priority: "URGENT", status: "ACKNOWLEDGED", assigneeUserId: itCxr.userId });
    await expect(
      tickets.createTicket(itHrh, audit, base(), { logged: { requesterPersonId: colleague.personId, channel: "PHONE", priority: "NORMAL", acknowledge: false } }),
    ).rejects.toThrow(/ticket properties/);
  });

  it("assigns only to IT who work that property, and widens access with ticket properties", async () => {
    const ticket = await tickets.createTicket(staff, audit, { ...base(), title: "Wi-Fi drops" });
    await expect(tickets.assignTicket(itCxr, audit, ticket.id, itHrh.userId)).rejects.toMatchObject({ fieldErrors: { assigneeUserId: expect.any(String) } });
    await tickets.setTicketCompanies(audit, itHrh.userId, [hrh.id, cxr.id]);
    await tickets.assignTicket(itCxr, audit, ticket.id, itHrh.userId);
    expect(await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).toMatchObject({ status: "ACKNOWLEDGED", assigneeUserId: itHrh.userId });
    const queue = await tickets.listQueue(itHrh, { view: "mine", page: 1, pageSize: 25 });
    expect(queue.rows.map((row) => row.id)).toContain(ticket.id);
    await tickets.changeStatus(itHrh, audit, ticket.id, "release", null);
    expect(await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).toMatchObject({ status: "NEW", assigneeUserId: null });
  });

  it("lets the requester cancel their own open ticket", async () => {
    const ticket = await tickets.createTicket(staff, audit, { ...base(), title: "Mouse" });
    await expect(tickets.cancelOwnTicket(colleague, audit, ticket.id, null)).rejects.toThrow(/not found/);
    await tickets.cancelOwnTicket(staff, audit, ticket.id, "Found a spare");
    expect(await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })).toMatchObject({ status: "CANCELLED" });
  });

  it("turns ticket access on as Staff accounts with no password", async () => {
    const person = await db.person.create({ data: { companyId: cxr.id, employeeId: "E-NEW", firstName: "Nadia", lastName: "Test", email: "Nadia@Example.test" } });
    const result = await tickets.turnOnStaffAccess(audit, [person.id, staff.personId]);
    expect(result.turnedOn).toBe(1);
    expect(result.skipped[0]).toMatch(/already has an account/);
    const account = await db.systemUser.findUniqueOrThrow({ where: { personId: person.id }, include: { systemRole: true } });
    expect(account).toMatchObject({ passwordHash: null, username: "nadia@example.test" });
    expect(account.systemRole.key).toBe("STAFF");
  });
});

describe("email sign-in codes", () => {
  it("sends a code to a Staff account by email or employee ID, and nothing for unknown addresses", async () => {
    sent.length = 0;
    await codes.requestLoginCode("nobody@example.test", { ip: "10.0.0.1", userAgent: null });
    await codes.requestLoginCode("imran@example.test", { ip: "10.0.0.1", userAgent: null }); // IT, not Staff
    expect(sent).toHaveLength(0);

    await codes.requestLoginCode("AISHA@example.test", { ip: "10.0.0.1", userAgent: null });
    expect(sent).toHaveLength(1);
    const code = sent[0]!.subject.slice(0, 6);
    expect(code).toMatch(/^\d{6}$/);
    expect(sent[0]!.to).toBe("aisha@example.test");

    const stored = await db.loginCode.findFirstOrThrow({ where: { systemUserId: staff.userId } });
    expect(stored.codeHash).not.toContain(code);

    const user = await codes.verifyLoginCode("E-Aisha", code);
    expect(user.id).toBe(staff.userId);
    // Single use.
    await expect(codes.verifyLoginCode("aisha@example.test", code)).rejects.toThrow(/wrong or has expired/);
  });

  it("only the newest code works, and five wrong tries use a code up", async () => {
    sent.length = 0;
    await codes.requestLoginCode("badr@example.test", { ip: "10.0.0.2", userAgent: null });
    await codes.requestLoginCode("badr@example.test", { ip: "10.0.0.2", userAgent: null });
    const [first, second] = sent.map((mail) => mail.subject.slice(0, 6));
    if (first !== second) await expect(codes.verifyLoginCode("badr@example.test", first!)).rejects.toThrow();
    for (let i = 0; i < 5; i += 1) {
      const wrong = second === "000000" ? "111111" : "000000";
      await expect(codes.verifyLoginCode("badr@example.test", wrong)).rejects.toThrow();
    }
    await expect(codes.verifyLoginCode("badr@example.test", second!)).rejects.toThrow(/wrong or has expired/);
  });

  it("limits codes per account and per address", async () => {
    sent.length = 0;
    await db.loginCode.deleteMany({});
    for (let i = 0; i < 4; i += 1) await codes.requestLoginCode("nadia@example.test", { ip: "10.0.0.3", userAgent: null });
    expect(sent).toHaveLength(3);
    for (let i = 0; i < 6; i += 1) await codes.requestLoginCode("nobody@example.test", { ip: "10.0.0.3", userAgent: null });
    // Unknown addresses make no codes, so this address is still under its limit.
    await db.loginCode.createMany({
      data: Array.from({ length: 10 }, () => ({ systemUserId: staff.userId, codeHash: "x", expiresAt: new Date(), ipAddress: "10.0.0.4" })),
    });
    await expect(codes.requestLoginCode("aisha@example.test", { ip: "10.0.0.4", userAgent: null })).rejects.toThrow(/Too many/);
  });
});
