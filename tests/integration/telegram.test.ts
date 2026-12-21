import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { execSync } from "node:child_process";

/**
 * The Telegram bot (Doc 26) against a real database and a fake Telegram:
 * linking, the group post and its Acknowledge button, the private chat
 * (notes, replies to the requester), and the completed line in the group.
 * Nothing reaches Telegram or a mailbox.
 */

const DB_NAME = "axivo_integration_telegram";
const TEST_DB_URL = `postgresql://axivo:axivo@localhost:5432/${DB_NAME}?schema=public`;

(process.env as Record<string, string>).NODE_ENV = "test";
process.env.APP_URL = "http://localhost:3000";
process.env.DATABASE_URL = TEST_DB_URL;
process.env.REDIS_URL = "redis://localhost:6379";
process.env.SESSION_SECRET = "integration-session-secret-0123456789abcdef0123456789";
process.env.ENCRYPTION_KEY = "integration-encryption-key-0123456789abcdef0123456789";
process.env.TOKEN_SIGNING_KEY = "integration-token-key-0123456789abcdef0123456789abcd";
process.env.STORAGE_PATH = "./storage-integration-test";

vi.mock("@/shared/email/mailer", () => ({ sendEmail: async () => undefined }));
const jobs: { name: string; data: import("@/modules/telegram/notify").TelegramJobPayload }[] = [];
const redis = new Map<string, string>();
vi.mock("@/shared/queue/queue", () => ({
  enqueueEmail: async () => undefined,
  getTelegramQueue: () => ({ add: async (name: string, data: never) => void jobs.push({ name, data }) }),
  redisConnection: () => ({
    get: async (key: string) => redis.get(key) ?? null,
    set: async (key: string, value: string) => void redis.set(key, value),
  }),
}));

// A fake Telegram: records every call and answers like the real one.
const calls: { method: string; params: Record<string, unknown> }[] = [];
let nextMessageId = 100;
let nextTopic = 1;
vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
  const method = url.split("/").pop()!;
  const params = JSON.parse(init.body) as Record<string, unknown>;
  calls.push({ method, params });
  let result: unknown = true;
  if (method === "getMe") result = { id: 999, is_bot: true, first_name: "Axivo", username: "axivo_test_bot" };
  if (method === "sendMessage") {
    result = {
      message_id: nextMessageId++,
      chat: { id: Number(params.chat_id), type: "private" },
      date: 0,
      ...(params.message_thread_id ? { message_thread_id: params.message_thread_id, is_topic_message: true } : {}),
    };
  }
  if (method === "createForumTopic") result = { message_thread_id: 700 + nextTopic++, name: params.name };
  return new Response(JSON.stringify({ ok: true, result }), { headers: { "content-type": "application/json" } });
});

let db: typeof import("@/shared/db").db;
let tickets: typeof import("@/modules/tickets/service");
let config: typeof import("@/modules/telegram/config");
let telegram: typeof import("@/modules/telegram/service");
let bot: typeof import("@/modules/telegram/bot");
let outbound: typeof import("@/modules/telegram/outbound");
let people: typeof import("@/modules/people/service");
let api: import("@/modules/telegram/api").TelegramApi;

const audit = { actorLabel: "integration-test" };
const GROUP = -1001234567890;
type TicketUser = Parameters<typeof import("@/modules/tickets/service").createTicket>[0];
let cxr: { id: string };
let hrh: { id: string };
let staff: TicketUser;
let imran: TicketUser;
let hassan: TicketUser;

async function makeUser(companyId: string, first: string, roleKey: string, permissions: string[], email: string): Promise<TicketUser> {
  const role = await db.systemRole.findUniqueOrThrow({ where: { key: roleKey } });
  const person = await db.person.create({ data: { companyId, employeeId: `E-${first}`, firstName: first, lastName: "Test", email } });
  const user = await db.systemUser.create({ data: { personId: person.id, systemRoleId: role.id, username: email, passwordHash: roleKey === "STAFF" ? null : "x" } });
  return { userId: user.id, personId: person.id, displayName: `${first} Test`, companyId, systemRoleKey: roleKey, permissions: new Set(permissions as never[]) };
}

let updateId = 1;
const tgUser = (id: number, first: string) => ({ id, is_bot: false, first_name: first, username: first.toLowerCase() });
const privateMessage = (from: number, text: string, replyTo?: number) => ({
  update_id: updateId++,
  message: {
    message_id: 5000 + updateId,
    from: tgUser(from, from === 501 ? "Imran" : "Someone"),
    chat: { id: from, type: "private" as const },
    date: 0,
    text,
    ...(replyTo ? { reply_to_message: { message_id: replyTo, chat: { id: from, type: "private" as const }, date: 0 } } : {}),
  },
});
const tap = (from: number, data: string, chatId = GROUP) => ({
  update_id: updateId++,
  callback_query: { id: `cb${updateId}`, from: tgUser(from, "Tapper"), data, message: { message_id: 1, chat: { id: chatId, type: chatId < 0 ? ("supergroup" as const) : ("private" as const) }, date: 0 } },
});

async function runJobs() {
  while (jobs.length) await outbound.processTelegramJob(jobs.shift()!.data);
}

function lastCall(method: string) {
  return [...calls].reverse().find((call) => call.method === method);
}

async function link(user: TicketUser, telegramId: number) {
  const { url } = await telegram.createLinkCode(user.userId);
  const code = new URL(url).searchParams.get("start")!;
  await bot.handleUpdate(api, privateMessage(telegramId, `/start ${code}`));
}

beforeAll(async () => {
  execSync(`docker exec axivo-dev-pg psql -U axivo -d postgres -c "DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE);" -c "CREATE DATABASE ${DB_NAME};"`, { stdio: "pipe" });
  const env = { ...process.env, DATABASE_URL: TEST_DB_URL, SEED_ADMIN_USERNAME: "", SEED_ADMIN_EMAIL: "", SEED_ADMIN_PASSWORD: "" };
  execSync(`npx prisma migrate deploy`, { cwd: process.cwd(), env, stdio: "pipe" });
  execSync(`npx tsx prisma/seed.ts`, { cwd: process.cwd(), env, stdio: "pipe" });
  ({ db } = await import("@/shared/db"));
  tickets = await import("@/modules/tickets/service");
  config = await import("@/modules/telegram/config");
  telegram = await import("@/modules/telegram/service");
  bot = await import("@/modules/telegram/bot");
  outbound = await import("@/modules/telegram/outbound");
  people = await import("@/modules/people/service");
  const { TelegramApi } = await import("@/modules/telegram/api");
  api = new TelegramApi("123456:test-token-not-real");

  cxr = await db.company.create({ data: { name: "Crossroads" } });
  hrh = await db.company.create({ data: { name: "Hard Rock Hotel" } });
  const IT = ["tickets.submit", "tickets.view", "tickets.work"];
  staff = await makeUser(cxr.id, "Aisha", "STAFF", ["tickets.submit"], "aisha@example.test");
  imran = await makeUser(cxr.id, "Imran", "IT_SUPPORT", IT, "imran@example.test");
  hassan = await makeUser(hrh.id, "Hassan", "IT_SUPPORT", IT, "hassan@example.test");
}, 240_000);

afterAll(async () => {
  await db?.$disconnect();
});

describe("Telegram bot", () => {
  let ticketId: string;
  let postId: number;

  it("does nothing until the bot is set up", async () => {
    const category = await db.ticketCategory.findFirstOrThrow({ where: { kind: "STANDARD" } });
    await tickets.createTicket(staff, audit, {
      companyId: cxr.id, categoryId: category.id, applicationId: null, topic: null, locationId: null, assetId: null,
      title: "Before the bot", description: "No Telegram yet.", requestedForPersonId: null, relatedTicketId: null,
    });
    expect(jobs).toHaveLength(0);
  });

  it("checks the token with Telegram, stores it encrypted and learns the group", async () => {
    await config.saveTelegramToken(audit, "123456:test-token-not-real");
    const saved = await config.getTelegramConfig();
    expect(saved.botUsername).toBe("axivo_test_bot");
    expect(saved.tokenCiphertext).not.toContain("test-token");
    expect(saved.enabled).toBe(true);

    await bot.handleUpdate(api, {
      update_id: updateId++,
      my_chat_member: { chat: { id: GROUP, type: "supergroup", title: "IT team" }, from: tgUser(1, "Admin"), new_chat_member: { status: "member", user: tgUser(999, "Axivo") } },
    });
    expect(await config.availableChats()).toEqual([{ id: String(GROUP), title: "IT team", type: "supergroup" }]);
    await config.saveTelegramChats(audit, { enabled: true, defaultChatId: String(GROUP), chats: {} });
  });

  it("links an IT account with a one-time code", async () => {
    await link(imran, 501);
    const row = await db.telegramLink.findUniqueOrThrow({ where: { systemUserId: imran.userId } });
    expect(row.telegramUserId).toBe(501n);
    expect(lastCall("sendMessage")!.params.text).toContain("Linked to Axivo as <b>Imran Test</b>");

    // The same code does not work twice.
    const { url } = await telegram.createLinkCode(hassan.userId);
    const code = new URL(url).searchParams.get("start")!;
    await bot.handleUpdate(api, privateMessage(502, `/start ${code}`));
    await bot.handleUpdate(api, privateMessage(503, `/start ${code}`));
    expect(lastCall("sendMessage")!.params.text).toContain("expired or was already used");
    expect(await db.telegramLink.count({ where: { telegramUserId: 503n } })).toBe(0);
  });

  it("posts a new ticket to the group with an Acknowledge button", async () => {
    const category = await db.ticketCategory.findFirstOrThrow({ where: { kind: "STANDARD" } });
    const ticket = await tickets.createTicket(staff, audit, {
      companyId: cxr.id, categoryId: category.id, applicationId: null, topic: null, locationId: null, assetId: null,
      title: "Printer offline", description: "The front office printer stopped.", requestedForPersonId: null, relatedTicketId: null,
    });
    ticketId = ticket.id;
    await runJobs();
    const post = lastCall("sendMessage")!;
    expect(post.params.chat_id).toBe(String(GROUP));
    expect(post.params.text).toContain("Printer offline");
    expect(JSON.stringify(post.params.reply_markup)).toContain(`a:${ticketId}`);
    const stored = await db.telegramMessage.findFirstOrThrow({ where: { ticketId, kind: "GROUP_POST" } });
    postId = stored.messageId;
  });

  it("refuses taps from people who are not linked or not on that property", async () => {
    await bot.handleUpdate(api, tap(777, `a:${ticketId}`));
    expect(String(lastCall("answerCallbackQuery")!.params.text)).toContain("Link your Telegram first");
    await bot.handleUpdate(api, tap(502, `a:${ticketId}`));
    expect(lastCall("answerCallbackQuery")!.params.text).toBe("You can't do this.");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe("NEW");
  });

  it("acknowledges from the group, edits the post quietly and sends the card privately", async () => {
    const before = calls.length;
    await bot.handleUpdate(api, tap(501, `a:${ticketId}`));
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: { events: true } });
    expect(ticket.status).toBe("ACKNOWLEDGED");
    expect(ticket.assigneeUserId).toBe(imran.userId);
    expect(ticket.events.find((event) => event.type === "ACKNOWLEDGED")!.source).toBe("TELEGRAM");
    const logged = await db.auditEvent.findFirstOrThrow({ where: { targetId: ticketId, eventType: "ticket.acknowledge" } });
    expect(logged.actorUserId).toBe(imran.userId);

    await runJobs();
    const sent = calls.slice(before);
    const edit = sent.find((call) => call.method === "editMessageText")!;
    expect(edit.params.message_id).toBe(postId);
    expect(edit.params.text).toContain("Acknowledged by Imran Test");
    expect(edit.params.reply_markup).toEqual({ inline_keyboard: [] });
    // Nothing new in the group, only the private card.
    const messages = sent.filter((call) => call.method === "sendMessage");
    expect(messages).toHaveLength(1);
    expect(messages[0]!.params.chat_id).toBe("501");
    const buttons = JSON.stringify(messages[0]!.params.reply_markup);
    expect(buttons).toContain("On hold");
    expect(buttons).toContain("Complete");
    expect(buttons).not.toContain("Start");
  });

  it("sends the requester's comment privately, and a reply goes back to the requester", async () => {
    await tickets.addComment(staff, audit, ticketId, { note: "It shows error E5.", internal: false });
    const before = calls.length;
    await runJobs();
    const notice = calls.slice(before).find((call) => call.method === "sendMessage")!;
    expect(notice.params.chat_id).toBe("501");
    expect(notice.params.text).toContain("It shows error E5.");
    const noticeId = (await db.telegramMessage.findFirstOrThrow({ where: { ticketId, kind: "PRIVATE_NOTE" }, orderBy: { createdAt: "desc" } })).messageId;

    await bot.handleUpdate(api, privateMessage(501, "Turn it off and on, I'm coming.", noticeId));
    const comment = await db.ticketEvent.findFirstOrThrow({ where: { ticketId, type: "COMMENT", actorUserId: imran.userId } });
    expect(comment.note).toBe("Turn it off and on, I'm coming.");
    expect(comment.source).toBe("TELEGRAM");
    expect(comment.internal).toBe(false);
    expect(await db.notification.count({ where: { entityId: ticketId, eventType: "ticket.comment" } })).toBe(1);
    expect(lastCall("sendMessage")!.params.text).toContain("emailed to the requester");
  });

  it("asks for an optional note on Complete, and /cancel stops it", async () => {
    await bot.handleUpdate(api, tap(501, `c:${ticketId}`, 501));
    // A plain question with a "without a note" button, not a forced reply box.
    const prompt = lastCall("sendMessage")!;
    expect(prompt.params.reply_markup).toEqual({ inline_keyboard: [[{ text: "Complete without a note", callback_data: `n:${ticketId}` }]] });
    await bot.handleUpdate(api, privateMessage(501, "/cancel"));
    expect(lastCall("sendMessage")!.params.text).toContain("Nothing was changed");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe("ACKNOWLEDGED");
  });

  it("completes with the note, and the group gets one line with who and how long", async () => {
    await bot.handleUpdate(api, tap(501, `c:${ticketId}`, 501));
    await bot.handleUpdate(api, privateMessage(501, "Cleared the paper jam and reset the tray."));
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: ticketId }, include: { events: true } });
    expect(ticket.status).toBe("COMPLETED");
    const done = ticket.events.find((event) => event.type === "COMPLETED")!;
    expect(done.note).toBe("Cleared the paper jam and reset the tray.");
    expect(done.source).toBe("TELEGRAM");

    const before = calls.length;
    await runJobs();
    const sent = calls.slice(before);
    const groupEdit = sent.find((call) => call.method === "editMessageText" && call.params.message_id === postId)!;
    expect(groupEdit.params.text).toContain("Completed by Imran Test in");
    const reply = sent.find((call) => call.method === "sendMessage")!;
    expect(reply.params.chat_id).toBe(String(GROUP));
    expect(reply.params.reply_parameters).toMatchObject({ message_id: postId });
    expect(reply.params.text).toContain("completed by Imran Test");
    expect(sent.filter((call) => call.method === "sendMessage")).toHaveLength(1);
  });

  it("completes without a note from the button", async () => {
    const category = await db.ticketCategory.findFirstOrThrow({ where: { kind: "STANDARD" } });
    const other = await tickets.createTicket(staff, audit, {
      companyId: cxr.id, categoryId: category.id, applicationId: null, topic: null, locationId: null, assetId: null,
      title: "Mouse missing", description: "No mouse at desk 4.", requestedForPersonId: null, relatedTicketId: null,
    });
    await bot.handleUpdate(api, tap(501, `a:${other.id}`));
    await bot.handleUpdate(api, tap(501, `c:${other.id}`, 501));
    await bot.handleUpdate(api, tap(501, `n:${other.id}`, 501));
    const done = await db.ticket.findUniqueOrThrow({ where: { id: other.id }, include: { events: true } });
    expect(done.status).toBe("COMPLETED");
    expect(done.events.find((event) => event.type === "COMPLETED")!.note).toBeNull();
    expect(lastCall("sendMessage")!.params.text).toContain("is completed.");
    await runJobs();
  });

  it("answers /mine and /ticket", async () => {
    await bot.handleUpdate(api, privateMessage(501, "/mine"));
    expect(lastCall("sendMessage")!.params.text).toBe("You have no open tickets.");
    const number = (await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).number;
    await bot.handleUpdate(api, privateMessage(501, `/ticket ${number.toLowerCase()}`));
    expect(lastCall("sendMessage")!.params.text).toContain("Completed by Imran Test");
  });

  it("puts a reopened ticket back in the queue with a fresh group post", async () => {
    await tickets.reopenTicket(staff, audit, ticketId, "Jammed again.");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe("NEW");
    const before = calls.length;
    await runJobs();
    const sent = calls.slice(before);
    expect(sent.find((call) => call.method === "editMessageText" && call.params.message_id === postId)!.params.text).toContain("Back in the queue");
    const fresh = sent.find((call) => call.method === "sendMessage" && call.params.chat_id === String(GROUP))!;
    expect(fresh.params.text).toContain("<b>Reopened:</b> Jammed again.");
    expect(JSON.stringify(fresh.params.reply_markup)).toContain(`a:${ticketId}`);
    // Whoever completed it is told privately.
    const told = sent.find((call) => call.method === "sendMessage" && call.params.chat_id === "501")!;
    expect(told.params.text).toContain("was reopened: Jammed again.");
    expect(await db.telegramMessage.count({ where: { ticketId, kind: "GROUP_POST", supersededAt: null } })).toBe(1);

    // Completing it again counts from the reopening, not the first raise.
    await bot.handleUpdate(api, tap(501, `a:${ticketId}`));
    await db.ticketEvent.updateMany({ where: { ticketId, type: "REOPENED" }, data: { createdAt: new Date(Date.now() - 30 * 60_000) } });
    await db.ticket.update({ where: { id: ticketId }, data: { createdAt: new Date(Date.now() - 10 * 86400_000) } });
    await runJobs();
    await tickets.changeStatus(imran, audit, ticketId, "complete", null);
    const after = calls.length;
    await runJobs();
    const reply = calls.slice(after).find((call) => call.method === "sendMessage" && call.params.chat_id === String(GROUP))!;
    expect(reply.params.text).toContain("completed again by Imran Test in 30 m after reopening");
  });

  it("unlinks an account when it is disabled", async () => {
    await people.setSystemUserEnabled(audit, imran.userId, false);
    expect(await db.telegramLink.count({ where: { systemUserId: imran.userId } })).toBe(0);
    await bot.handleUpdate(api, tap(501, `a:${ticketId}`));
    expect(String(lastCall("answerCallbackQuery")!.params.text)).toContain("Link your Telegram first");
  });
});

describe("Telegram topics", () => {
  const FORUM = -1009876543210;

  it("lists a group the bot joined earlier once someone sends it a command there", async () => {
    await bot.handleUpdate(api, {
      update_id: updateId++,
      message: { message_id: 42, from: tgUser(600, "Cina"), chat: { id: FORUM, type: "supergroup", title: "IT desk" }, date: 0, text: "/start@axivo_test_bot" },
    });
    expect((await config.availableChats()).map((chat) => chat.title)).toContain("IT desk");
    const reply = lastCall("sendMessage")!;
    expect(reply.params.chat_id).toBe(FORUM);
    expect(reply.params.text).toContain("now listed in Axivo");
  });

  it("creates one topic per property and posts each property's tickets there", async () => {
    const result = await config.createPropertyTopics(audit, String(FORUM));
    expect(result.created.sort()).toEqual(["Crossroads", "Hard Rock Hotel"]);
    const saved = await config.getTelegramConfig();
    const target = saved.chats[cxr.id]!;
    expect(target).toMatch(new RegExp(`^${FORUM}/7\\d\\d$`));
    expect(saved.topics?.[target]?.name).toBe("Crossroads");

    // Pressing it again changes nothing.
    expect((await config.createPropertyTopics(audit, String(FORUM))).created).toEqual([]);

    jobs.length = 0;
    const category = await db.ticketCategory.findFirstOrThrow({ where: { kind: "STANDARD" } });
    const ticket = await tickets.createTicket(staff, audit, {
      companyId: cxr.id, categoryId: category.id, applicationId: null, topic: null, locationId: null, assetId: null,
      title: "Phone dead", description: "No dial tone.", requestedForPersonId: null, relatedTicketId: null,
    });
    await runJobs();
    const post = lastCall("sendMessage")!;
    expect(post.params.chat_id).toBe(String(FORUM));
    expect(post.params.message_thread_id).toBe(Number(target.split("/")[1]));
    const stored = await db.telegramMessage.findFirstOrThrow({ where: { ticketId: ticket.id, kind: "GROUP_POST" } });
    expect(stored.threadId).toBe(Number(target.split("/")[1]));
  });

  it("follows the group when Telegram gives it a new id", async () => {
    const before = (await config.getTelegramConfig()).chats[cxr.id]!;
    await bot.handleUpdate(api, {
      update_id: updateId++,
      message: { message_id: 43, chat: { id: FORUM, type: "group", title: "IT desk" }, date: 0, migrate_to_chat_id: -1005555 },
    });
    const after = await config.getTelegramConfig();
    expect(after.chats[cxr.id]).toBe(before.replace(String(FORUM), "-1005555"));
    expect(Object.keys(after.topics ?? {}).every((key) => !key.startsWith(String(FORUM)))).toBe(true);
  });
});
