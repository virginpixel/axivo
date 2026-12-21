import { db } from "@/shared/db";
import { publicBaseUrl } from "@/shared/settings/runtime";
import { fullName } from "@/shared/utils";
import { activeBot, chatForCompany, parseTarget } from "@/modules/telegram/config";
import { TelegramError, type TelegramApi, type TgMessage } from "@/modules/telegram/api";
import type { TelegramJobPayload } from "@/modules/telegram/notify";
import { completedReply, esc, groupPost, privateCard, requesterComment, type TicketView } from "@/modules/telegram/render";

/**
 * Sends ticket changes to Telegram (Doc 26). The group stays quiet: a post
 * when a ticket arrives, quiet edits as it moves, and one reply when it is
 * completed. Everything else goes to the assignee's private chat.
 */

const VIEW_INCLUDE = {
  company: { select: { name: true } },
  category: { select: { name: true, kind: true } },
  application: { select: { name: true } },
  location: { select: { name: true } },
  requester: true,
  requestedFor: true,
  assignee: { include: { person: true, telegramLink: true } },
} as const;

export async function loadTicketView(ticketId: string) {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, include: VIEW_INCLUDE });
  if (!ticket) return null;
  const reopened =
    ticket.reopenCount > 0
      ? await db.ticketEvent.findFirst({ where: { ticketId, type: "REOPENED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true, note: true } })
      : null;
  const view: TicketView = {
    id: ticket.id,
    number: ticket.number,
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    priority: ticket.priority,
    companyName: ticket.company.name,
    categoryName: ticket.category.name,
    categoryKind: ticket.category.kind,
    applicationName: ticket.application?.name ?? null,
    topic: ticket.topic,
    locationName: ticket.location?.name ?? null,
    requesterName: fullName(ticket.requester),
    requestedForName: ticket.requestedFor ? fullName(ticket.requestedFor) : null,
    assigneeName: ticket.assignee ? fullName(ticket.assignee.person) : null,
    createdAt: ticket.createdAt,
    completedAt: ticket.completedAt,
    reopenedAt: reopened?.createdAt ?? null,
    reopenNote: reopened?.note ?? null,
    url: `${await publicBaseUrl()}/tickets/${ticket.id}`,
  };
  return { ticket, view };
}

/** Tracks whether anything reached Telegram, so a retry never posts twice. */
class Sender {
  sent = false;
  constructor(readonly api: TelegramApi) {}

  async run<T>(step: () => Promise<T>): Promise<T | null> {
    try {
      const result = await step();
      this.sent = true;
      return result;
    } catch (error) {
      // Nothing sent yet and Telegram unreachable: let the job retry whole.
      if (!this.sent && error instanceof TelegramError && error.unreachable) throw error;
      console.error("[axivo-telegram]", error instanceof Error ? error.message : error);
      return null;
    }
  }
}

async function remember(message: TgMessage | null, ticketId: string, kind: "GROUP_POST" | "PRIVATE_CARD" | "PRIVATE_NOTE", systemUserId: string | null) {
  if (!message) return;
  await db.telegramMessage.upsert({
    where: { chatId_messageId: { chatId: BigInt(message.chat.id), messageId: message.message_id } },
    create: {
      ticketId,
      kind,
      chatId: BigInt(message.chat.id),
      messageId: message.message_id,
      threadId: message.is_topic_message ? (message.message_thread_id ?? null) : null,
      systemUserId,
    },
    update: {},
  });
}

function currentGroupPost(ticketId: string) {
  return db.telegramMessage.findFirst({
    where: { ticketId, kind: "GROUP_POST", supersededAt: null },
    orderBy: { createdAt: "desc" },
  });
}

/** Refresh every private card for this ticket, with the right buttons for each person. */
async function refreshCards(sender: Sender, view: TicketView, assigneeUserId: string | null) {
  const cards = await db.telegramMessage.findMany({
    where: { ticketId: view.id, kind: "PRIVATE_CARD" },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  for (const card of cards) {
    const { text, keyboard } = privateCard(view, card.systemUserId === assigneeUserId);
    await sender.run(() => sender.api.editMessage(card.chatId.toString(), card.messageId, text, keyboard));
  }
}

async function postToGroup(sender: Sender, view: TicketView, target: string) {
  const { text, keyboard } = groupPost(view);
  const { chatId, threadId } = parseTarget(target);
  const message = await sender.run(async () => {
    try {
      return await sender.api.sendMessage(chatId, text, { keyboard, threadId });
    } catch (error) {
      // The property's topic was deleted in Telegram: post in the group itself.
      if (threadId && error instanceof TelegramError && /thread not found|TOPIC_DELETED|TOPIC_CLOSED/i.test(error.message)) {
        return sender.api.sendMessage(chatId, text, { keyboard });
      }
      throw error;
    }
  });
  await remember(message, view.id, "GROUP_POST", null);
}

async function editGroupPost(sender: Sender, view: TicketView) {
  const post = await currentGroupPost(view.id);
  if (!post) return null;
  const { text, keyboard } = groupPost(view);
  await sender.run(() => sender.api.editMessage(post.chatId.toString(), post.messageId, text, keyboard));
  return post;
}

async function sendCardToAssignee(sender: Sender, view: TicketView, link: { systemUserId: string; chatId: bigint } | null, heading?: string) {
  if (!link) return;
  const { text, keyboard } = privateCard(view, true, heading);
  const message = await sender.run(() => sender.api.sendMessage(link.chatId.toString(), text, { keyboard }));
  await remember(message, view.id, "PRIVATE_CARD", link.systemUserId);
}

async function noteTo(sender: Sender, ticketId: string, systemUserId: string | null | undefined, html: string) {
  if (!systemUserId) return;
  const link = await db.telegramLink.findUnique({ where: { systemUserId } });
  if (!link) return;
  const message = await sender.run(() => sender.api.sendMessage(link.chatId.toString(), html));
  await remember(message, ticketId, "PRIVATE_NOTE", systemUserId);
}

export async function processTelegramJob(payload: TelegramJobPayload): Promise<void> {
  const bot = await activeBot();
  if (!bot) return;
  const loaded = await loadTicketView(payload.ticketId);
  if (!loaded) return;
  const { ticket, view } = loaded;
  const sender = new Sender(bot.api);
  const groupChat = chatForCompany(bot.config, ticket.companyId);
  const assigneeLink = ticket.assignee?.telegramLink ?? null;
  const actorIsAssignee = !!payload.actorUserId && payload.actorUserId === ticket.assigneeUserId;
  const previous = payload.previousAssigneeUserId ?? null;

  switch (payload.event) {
    case "created": {
      if (groupChat && !(await currentGroupPost(ticket.id))) await postToGroup(sender, view, groupChat);
      // Logged by IT and taken straight away: it is already theirs.
      if (ticket.status !== "NEW") await sendCardToAssignee(sender, view, assigneeLink);
      break;
    }
    case "acknowledged":
    case "assigned": {
      if (!(await editGroupPost(sender, view)) && groupChat && payload.event === "assigned") await postToGroup(sender, view, groupChat);
      await refreshCards(sender, view, ticket.assigneeUserId);
      // A card they opened with /ticket or /open was just refreshed with
      // their buttons; only send one when they have none.
      const hasCard = await db.telegramMessage.count({
        where: { ticketId: ticket.id, kind: "PRIVATE_CARD", systemUserId: ticket.assigneeUserId, createdAt: { gt: new Date(Date.now() - 10 * 60_000) } },
      });
      const heading = payload.event === "assigned" && !actorIsAssignee ? "<b>Assigned to you</b>" : undefined;
      if (!hasCard || heading) await sendCardToAssignee(sender, view, assigneeLink, heading);
      if (previous && previous !== ticket.assigneeUserId && previous !== payload.actorUserId) {
        await noteTo(sender, ticket.id, previous, `<b>${esc(ticket.number)}</b> is now with ${esc(view.assigneeName ?? "someone else")}.`);
      }
      break;
    }
    case "started":
    case "held":
    case "resumed":
    case "priority": {
      await editGroupPost(sender, view);
      await refreshCards(sender, view, ticket.assigneeUserId);
      break;
    }
    case "completed": {
      const post = await editGroupPost(sender, view);
      if (post) {
        await sender.run(() =>
          sender.api.sendMessage(post.chatId.toString(), completedReply(view), { replyTo: post.messageId, threadId: post.threadId ?? undefined }),
        );
      }
      await refreshCards(sender, view, ticket.assigneeUserId);
      break;
    }
    case "cancelled": {
      await editGroupPost(sender, view);
      await refreshCards(sender, view, ticket.assigneeUserId);
      if (previous && previous !== payload.actorUserId) {
        await noteTo(sender, ticket.id, previous, `<b>${esc(ticket.number)}</b> was cancelled.`);
      }
      break;
    }
    case "released":
    case "reopened": {
      await refreshCards(sender, view, ticket.assigneeUserId);
      if (ticket.status === "NEW") {
        // Back in the queue: a fresh post people will see, and the old one points to it.
        const old = await currentGroupPost(ticket.id);
        if (old) {
          await db.telegramMessage.update({ where: { id: old.id }, data: { supersededAt: new Date() } });
          const { text } = groupPost(view, true);
          await sender.run(() => sender.api.editMessage(old.chatId.toString(), old.messageId, text, []));
        }
        if (groupChat) await postToGroup(sender, view, groupChat);
        if (previous && previous !== payload.actorUserId) {
          await noteTo(
            sender,
            ticket.id,
            previous,
            payload.event === "reopened"
              ? `<b>${esc(ticket.number)}</b> was reopened: ${esc(view.reopenNote ?? "")}\n\nIt's back in the queue, so anyone can acknowledge it in the group.`
              : `<b>${esc(ticket.number)}</b> is back in the queue.`,
          );
        }
      } else {
        await editGroupPost(sender, view);
        if (!actorIsAssignee) await sendCardToAssignee(sender, view, assigneeLink, "<b>Reopened</b>");
      }
      break;
    }
    case "requester_comment": {
      if (!assigneeLink || !payload.commentEventId) break;
      const event = await db.ticketEvent.findUnique({
        where: { id: payload.commentEventId },
        include: { _count: { select: { attachments: true } } },
      });
      if (!event || event.internal) break;
      const html = requesterComment(view, event.actorName, event.note, event._count.attachments);
      const message = await sender.run(() => sender.api.sendMessage(assigneeLink.chatId.toString(), html));
      await remember(message, ticket.id, "PRIVATE_NOTE", assigneeLink.systemUserId);
      break;
    }
  }
}
