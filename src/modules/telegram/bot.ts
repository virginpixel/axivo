import type { Permission } from "@/shared/auth/permissions";
import type { AuditContext } from "@/shared/audit/audit";
import { recordAudit } from "@/shared/audit/audit";
import { db } from "@/shared/db";
import { sha256 } from "@/shared/crypto/encryption";
import { AppError } from "@/shared/errors";
import { fullName } from "@/shared/utils";
import * as tickets from "@/modules/tickets/service";
import { OPEN_STATUSES, STATUS_LABELS } from "@/modules/tickets/labels";
import { getTelegramConfig } from "@/modules/telegram/config";
import type { InlineKeyboard, TelegramApi, TgCallbackQuery, TgChat, TgMessage, TgUpdate, TgUser } from "@/modules/telegram/api";
import { loadTicketView } from "@/modules/telegram/outbound";
import { esc, HELP_TEXT, privateCard, ticketListLine } from "@/modules/telegram/render";

/**
 * What the bot does with what people send it (Doc 26). In groups it only
 * answers the Acknowledge button; the rest happens in private chats with
 * linked IT accounts.
 */

/** How long the bot waits for an On hold or Complete note. */
export const NOTE_WAIT_MINUTES = 15;

const NOT_LINKED = "Link your Telegram first: in Axivo, open My account and press Link Telegram.";
const CANT = "You can't do this.";

type Linked = NonNullable<Awaited<ReturnType<typeof linkedAccount>>>;

/** The Axivo account behind a Telegram user, if linked and still allowed in. */
async function linkedAccount(telegramUserId: number) {
  const link = await db.telegramLink.findUnique({
    where: { telegramUserId: BigInt(telegramUserId) },
    include: { systemUser: { include: { person: true, systemRole: { include: { permissions: true } } } } },
  });
  if (!link) return null;
  const account = link.systemUser;
  if (!account.isEnabled || account.deletedAt || !account.systemRole.isActive || !account.person.isActive || account.person.deletedAt) return null;
  const user = {
    userId: account.id,
    personId: account.personId,
    displayName: fullName(account.person),
    companyId: account.person.companyId,
    systemRoleKey: account.systemRole.key,
    permissions: new Set(account.systemRole.permissions.map((row) => row.permission as Permission)),
  };
  const audit: AuditContext = {
    actorUserId: account.id,
    actorPersonId: account.personId,
    actorLabel: account.username,
    actorName: user.displayName,
    companyId: account.person.companyId,
    userAgent: "Telegram",
  };
  return { link, user, audit };
}

function messageOf(error: unknown): string {
  if (error instanceof AppError) {
    const first = error.fieldErrors ? Object.values(error.fieldErrors)[0] : undefined;
    return first ?? error.message;
  }
  console.error("[axivo-telegram]", error);
  return "Something went wrong. Try again in Axivo.";
}

async function rememberCard(message: TgMessage | null, ticketId: string, systemUserId: string) {
  if (!message) return;
  await db.telegramMessage.upsert({
    where: { chatId_messageId: { chatId: BigInt(message.chat.id), messageId: message.message_id } },
    create: { ticketId, kind: "PRIVATE_CARD", chatId: BigInt(message.chat.id), messageId: message.message_id, systemUserId },
    update: {},
  });
}

/** The bot's question for a note, so its button can be cleared once answered. */
async function rememberPrompt(message: TgMessage, ticketId: string, systemUserId: string) {
  await db.telegramMessage.create({
    data: { ticketId, kind: "PRIVATE_NOTE", chatId: BigInt(message.chat.id), messageId: message.message_id, systemUserId },
  });
}

async function clearPromptButtons(api: TelegramApi, ticketId: string, systemUserId: string, since: Date) {
  const prompts = await db.telegramMessage.findMany({ where: { ticketId, systemUserId, kind: "PRIVATE_NOTE", createdAt: { gte: since } } });
  for (const prompt of prompts) await api.clearButtons(prompt.chatId.toString(), prompt.messageId).catch(() => undefined);
}

async function sendCard(api: TelegramApi, account: Linked, ticketId: string) {
  const loaded = await loadTicketView(ticketId);
  if (!loaded) return;
  const { text, keyboard } = privateCard(loaded.view, loaded.ticket.assigneeUserId === account.user.userId);
  const message = await api.sendMessage(account.link.chatId.toString(), text, { keyboard });
  await rememberCard(message, ticketId, account.user.userId);
}

async function canWorkTicket(account: Linked, companyId: string): Promise<boolean> {
  if (!account.user.permissions.has("tickets.work")) return false;
  return (await tickets.ticketCompanyIds(account.user)).includes(companyId);
}

// ---------------------------------------------------------------------------
// Chats the bot is in
// ---------------------------------------------------------------------------

/** botStatus is known from membership updates; a plain message only proves the bot is there. */
async function rememberChat(chat: TgChat, botStatus: string | null) {
  if (chat.type === "private") return;
  const title = chat.title ?? chat.username ?? String(chat.id);
  await db.telegramChat.upsert({
    where: { chatId: BigInt(chat.id) },
    create: { chatId: BigInt(chat.id), title, type: chat.type, botStatus: botStatus ?? "member" },
    update: { title, type: chat.type, ...(botStatus ? { botStatus } : {}) },
  });
}

/** A group became a supergroup and got a new id: follow it in Settings. */
async function followMigration(fromId: number, toId: number) {
  await db.telegramChat.updateMany({ where: { chatId: BigInt(fromId) }, data: { botStatus: "left" } });
  const config = await getTelegramConfig();
  const from = String(fromId);
  const to = String(toId);
  // "chatId" or "chatId/topicId": swap the chat part.
  const move = (target: string) => (target === from || target.startsWith(`${from}/`) ? to + target.slice(from.length) : target);
  const chats = Object.fromEntries(Object.entries(config.chats).map(([companyId, target]) => [companyId, move(target)]));
  const topics = Object.fromEntries(Object.entries(config.topics ?? {}).map(([target, topic]) => [move(target), topic]));
  if (config.defaultChatId !== from && JSON.stringify(chats) === JSON.stringify(config.chats)) return;
  const { setSetting, SETTING_KEYS } = await import("@/shared/settings/settings");
  await setSetting(
    { actorLabel: "telegram" },
    {
      key: SETTING_KEYS.TELEGRAM,
      value: { ...config, defaultChatId: config.defaultChatId === from ? to : config.defaultChatId, chats, topics } as never,
      category: "tickets",
      isSecret: true,
    },
  );
}

// ---------------------------------------------------------------------------
// Linking
// ---------------------------------------------------------------------------

async function linkAccount(api: TelegramApi, message: TgMessage, from: TgUser, code: string) {
  const chatId = message.chat.id;
  const row = await db.telegramLinkCode.findUnique({ where: { codeHash: sha256(code) } });
  if (!row || row.consumedAt || row.expiresAt < new Date()) {
    await api.sendMessage(chatId, "This link has expired or was already used. In Axivo, open My account and press Link Telegram again.");
    return;
  }
  const account = await db.systemUser.findUnique({
    where: { id: row.systemUserId },
    include: { person: true, systemRole: { include: { permissions: true } }, telegramLink: true },
  });
  const allowed =
    !!account && account.isEnabled && !account.deletedAt && account.person.isActive && account.systemRole.permissions.some((p) => p.permission === "tickets.work");
  if (!account || !allowed) {
    await api.sendMessage(chatId, "This Axivo account can't work tickets, so it can't be linked.");
    return;
  }
  const other = await db.telegramLink.findUnique({ where: { telegramUserId: BigInt(from.id) }, include: { systemUser: true } });
  if (other && other.systemUserId !== account.id) {
    await api.sendMessage(chatId, `This Telegram account is already linked to ${esc(other.systemUser.username)} in Axivo. Unlink it there first.`);
    return;
  }
  const name = [from.first_name, from.last_name].filter(Boolean).join(" ");
  await db.$transaction(async (tx) => {
    await tx.telegramLinkCode.update({ where: { id: row.id }, data: { consumedAt: new Date() } });
    await tx.telegramLink.upsert({
      where: { systemUserId: account.id },
      create: { systemUserId: account.id, telegramUserId: BigInt(from.id), chatId: BigInt(chatId), telegramUsername: from.username ?? null, telegramName: name || null },
      update: {
        telegramUserId: BigInt(from.id),
        chatId: BigInt(chatId),
        telegramUsername: from.username ?? null,
        telegramName: name || null,
        linkedAt: new Date(),
        pendingAction: null,
        pendingTicketId: null,
        pendingAt: null,
      },
    });
    await recordAudit(
      { actorUserId: account.id, actorPersonId: account.personId, actorLabel: account.username, companyId: account.person.companyId, userAgent: "Telegram" },
      {
        module: "tickets",
        eventType: "telegram.linked",
        action: `Linked Telegram${from.username ? ` @${from.username}` : ""} to "${account.username}"`,
        targetType: "system_user",
        targetId: account.id,
        targetLabel: account.username,
      },
      tx,
    );
  });
  await api.sendMessage(
    chatId,
    `Linked to Axivo as <b>${esc(fullName(account.person))}</b>.\n\nTickets you acknowledge will come here with their buttons.\n\n${HELP_TEXT}`,
  );
}

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

async function onCallback(api: TelegramApi, query: TgCallbackQuery) {
  const [kind, ticketId] = (query.data ?? "").split(":");
  if (!kind || !ticketId) return api.answerCallback(query.id);
  const account = await linkedAccount(query.from.id);
  if (!account) return api.answerCallback(query.id, NOT_LINKED, true);

  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, select: { id: true, number: true, companyId: true, status: true, assigneeUserId: true } });
  if (!ticket || !(await canWorkTicket(account, ticket.companyId))) return api.answerCallback(query.id, CANT, true);
  const inPrivate = query.message?.chat.type === "private";

  try {
    if (kind === "a") {
      await tickets.changeStatus(account.user, account.audit, ticket.id, "acknowledge", null, { source: "TELEGRAM" });
      // The worker edits the group post and sends the card with their buttons.
      await api.answerCallback(query.id, inPrivate ? `${ticket.number} is yours.` : `${ticket.number} is yours. It's in your private chat with the bot.`);
      return;
    }
    if (kind === "r") {
      await tickets.changeStatus(account.user, account.audit, ticket.id, "resume", null, { source: "TELEGRAM" });
      await api.answerCallback(query.id, `${ticket.number} resumed.`);
      return;
    }
    if (kind === "h" || kind === "c") {
      if (ticket.assigneeUserId !== account.user.userId) return api.answerCallback(query.id, "Only the person this ticket is assigned to can do that.", true);
      const allowed = kind === "h" ? ["ACKNOWLEDGED", "IN_PROGRESS"] : ["ACKNOWLEDGED", "IN_PROGRESS", "ON_HOLD"];
      if (!allowed.includes(ticket.status)) return api.answerCallback(query.id, "This ticket has moved on. Send /ticket " + ticket.number + " to see it now.", true);
      await db.telegramLink.update({
        where: { id: account.link.id },
        data: { pendingAction: kind === "h" ? "hold" : "complete", pendingTicketId: ticket.id, pendingAt: new Date() },
      });
      await api.answerCallback(query.id);
      // A plain question, not a forced reply: Telegram Desktop kept the
      // forced reply box open after the note was sent.
      const prompt =
        kind === "h"
          ? await api.sendMessage(account.link.chatId.toString(), `Why is <b>${esc(ticket.number)}</b> on hold? Send the reason.\n\n<i>/cancel to stop.</i>`)
          : await api.sendMessage(
              account.link.chatId.toString(),
              `Send a completion note for <b>${esc(ticket.number)}</b>: what was done. The requester sees it.\n\nOr complete it without a note.\n\n<i>/cancel to stop.</i>`,
              { keyboard: [[{ text: "Complete without a note", callback_data: `n:${ticket.id}` }]] },
            );
      await rememberPrompt(prompt, ticket.id, account.user.userId);
      return;
    }
    if (kind === "n") {
      await db.telegramLink.update({ where: { id: account.link.id }, data: { pendingAction: null, pendingTicketId: null, pendingAt: null } });
      const done = await tickets.changeStatus(account.user, account.audit, ticket.id, "complete", null, { source: "TELEGRAM" });
      await api.answerCallback(query.id);
      if (query.message) await api.clearButtons(query.message.chat.id, query.message.message_id);
      await api.sendMessage(account.link.chatId.toString(), `<b>${esc(done.number)}</b> is completed.`);
      return;
    }
    if (kind === "s") {
      await api.answerCallback(query.id);
      await sendCard(api, account, ticket.id);
      return;
    }
    await api.answerCallback(query.id);
  } catch (error) {
    await api.answerCallback(query.id, messageOf(error), true);
  }
}

// ---------------------------------------------------------------------------
// Private messages
// ---------------------------------------------------------------------------

async function listTickets(api: TelegramApi, account: Linked, mine: boolean) {
  const companyIds = await tickets.ticketCompanyIds(account.user);
  const rows = await db.ticket.findMany({
    where: {
      companyId: { in: companyIds },
      status: { in: OPEN_STATUSES },
      ...(mine ? { assigneeUserId: account.user.userId } : {}),
    },
    orderBy: { createdAt: "asc" },
    take: 15,
    include: { company: { select: { name: true } } },
  });
  const total = await db.ticket.count({
    where: { companyId: { in: companyIds }, status: { in: OPEN_STATUSES }, ...(mine ? { assigneeUserId: account.user.userId } : {}) },
  });
  if (rows.length === 0) {
    await api.sendMessage(account.link.chatId.toString(), mine ? "You have no open tickets." : "There are no open tickets for your properties.");
    return;
  }
  const heading = mine ? "<b>Your open tickets</b>" : "<b>Open tickets for your properties</b>";
  const lines = rows.map((row) => ticketListLine({ number: row.number, title: row.title, companyName: row.company.name, statusLabel: STATUS_LABELS[row.status] }));
  const more = total > rows.length ? `\n\n<i>Showing the oldest ${rows.length} of ${total}. The rest are in Axivo.</i>` : "";
  const keyboard: InlineKeyboard = rows.map((row) => [{ text: `${row.number}: ${row.title}`.slice(0, 60), callback_data: `s:${row.id}` }]);
  await api.sendMessage(account.link.chatId.toString(), `${heading}\n\n${lines.join("\n")}${more}\n\nTap one to open it.`, { keyboard });
}

async function onPrivateMessage(api: TelegramApi, message: TgMessage) {
  const from = message.from;
  if (!from || from.is_bot) return;
  const text = message.text?.trim() ?? "";
  const [command, ...args] = text.startsWith("/") ? text.split(/\s+/) : [""];
  const name = command?.split("@")[0]?.toLowerCase() ?? "";

  if (name === "/start" && args[0]) return linkAccount(api, message, from, args[0]);

  const account = await linkedAccount(from.id);
  if (!account) {
    await api.sendMessage(message.chat.id, `This bot is for the IT team. ${NOT_LINKED}`);
    return;
  }
  const chatId = account.link.chatId.toString();

  if (name === "/cancel") {
    const had = !!account.link.pendingAction;
    if (had && account.link.pendingTicketId && account.link.pendingAt) {
      await clearPromptButtons(api, account.link.pendingTicketId, account.user.userId, account.link.pendingAt);
    }
    await db.telegramLink.update({ where: { id: account.link.id }, data: { pendingAction: null, pendingTicketId: null, pendingAt: null } });
    await api.sendMessage(chatId, had ? "Stopped. Nothing was changed." : "There was nothing to stop.");
    return;
  }
  if (name === "/start" || name === "/help") return void (await api.sendMessage(chatId, HELP_TEXT));
  if (name === "/mine") return listTickets(api, account, true);
  if (name === "/open") return listTickets(api, account, false);
  if (name === "/ticket") {
    const number = (args[0] ?? "").toUpperCase();
    const ticket = number ? await db.ticket.findUnique({ where: { number }, select: { id: true, companyId: true } }) : null;
    if (!ticket || !(await canWorkTicket(account, ticket.companyId))) {
      await api.sendMessage(chatId, number ? `${esc(number)} was not found in your properties.` : "Send the number too, like /ticket TKT-2026-000123.");
      return;
    }
    return sendCard(api, account, ticket.id);
  }
  if (name) return void (await api.sendMessage(chatId, HELP_TEXT));

  // A note the bot asked for.
  const pending = account.link.pendingAction && account.link.pendingTicketId && account.link.pendingAt;
  if (pending && account.link.pendingAt!.getTime() > Date.now() - NOTE_WAIT_MINUTES * 60_000) {
    if (!text) {
      await api.sendMessage(chatId, "Send the note as text, or /cancel to stop.");
      return;
    }
    const action = account.link.pendingAction as "hold" | "complete";
    const ticketId = account.link.pendingTicketId!;
    await db.telegramLink.update({ where: { id: account.link.id }, data: { pendingAction: null, pendingTicketId: null, pendingAt: null } });
    await clearPromptButtons(api, ticketId, account.user.userId, account.link.pendingAt!);
    try {
      const done = await tickets.changeStatus(account.user, account.audit, ticketId, action, text, { source: "TELEGRAM" });
      await api.sendMessage(chatId, action === "hold" ? `<b>${esc(done.number)}</b> is on hold. The requester was told why.` : `<b>${esc(done.number)}</b> is completed. The requester was sent your note.`);
    } catch (error) {
      await api.sendMessage(chatId, esc(messageOf(error)));
    }
    return;
  }

  // A reply to one of the bot's messages about a ticket: a comment to the requester.
  const repliedTo = message.reply_to_message;
  if (repliedTo) {
    const known = await db.telegramMessage.findUnique({
      where: { chatId_messageId: { chatId: BigInt(message.chat.id), messageId: repliedTo.message_id } },
      select: { ticketId: true },
    });
    if (known) {
      if (!text) {
        await api.sendMessage(chatId, "Only text can be sent from Telegram. Add pictures in Axivo.");
        return;
      }
      try {
        const ticket = await db.ticket.findUniqueOrThrow({ where: { id: known.ticketId }, select: { number: true, companyId: true } });
        if (!(await canWorkTicket(account, ticket.companyId))) {
          await api.sendMessage(chatId, CANT);
          return;
        }
        await tickets.addComment(account.user, account.audit, known.ticketId, { note: text, internal: false }, { source: "TELEGRAM" });
        await api.sendMessage(chatId, `Added to <b>${esc(ticket.number)}</b> and emailed to the requester.`);
      } catch (error) {
        await api.sendMessage(chatId, esc(messageOf(error)));
      }
      return;
    }
  }

  await api.sendMessage(chatId, `To answer a requester, reply to the bot's message about their ticket.\n\n${HELP_TEXT}`);
}

// ---------------------------------------------------------------------------

export async function handleUpdate(api: TelegramApi, update: TgUpdate): Promise<void> {
  if (update.my_chat_member) {
    await rememberChat(update.my_chat_member.chat, update.my_chat_member.new_chat_member.status);
    return;
  }
  if (update.callback_query) {
    await onCallback(api, update.callback_query);
    return;
  }
  const message = update.message ?? update.channel_post;
  if (!message) return;
  if (message.migrate_to_chat_id) {
    await followMigration(message.chat.id, message.migrate_to_chat_id);
    return;
  }
  if (message.chat.type === "private") {
    await onPrivateMessage(api, message);
    return;
  }
  // Anything said in a group or channel: only note that the bot is there.
  await rememberChat(message.chat, null);
  // A command to the bot in a group (the only messages it sees there, with
  // privacy on) is how a group the bot joined earlier gets listed.
  if (message.text?.startsWith("/") && message.chat.type !== "channel") {
    await api
      .sendMessage(message.chat.id, "This chat is now listed in Axivo, in Settings → Telegram.", {
        replyTo: message.message_id,
        threadId: message.is_topic_message ? message.message_thread_id : undefined,
      })
      .catch(() => undefined);
  }
}
