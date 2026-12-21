"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/shared/auth/guard";
import { ok, toActionError, ValidationError, BusinessRuleError, type ActionResult } from "@/shared/errors";
import { parseInput as parse, uuidSchema } from "@/shared/validation/common";
import { TelegramError } from "@/modules/telegram/api";
import { createPropertyTopics, removeTelegramToken, saveTelegramChats, saveTelegramToken } from "@/modules/telegram/config";
import { createLinkCode, sendTestMessage, unlinkTelegram } from "@/modules/telegram/service";

/** Telegram setup (Settings, tickets.manage) and linking (My account, tickets.work). Doc 26. */

/** A chat id, or "chatId/topicId" for a topic in a group with topics. */
const chatIdSchema = z.string().trim().regex(/^-?\d{1,20}(\/\d{1,10})?$/, "Pick a chat.");

export async function saveTelegramTokenAction(raw: unknown): Promise<ActionResult<{ username: string }>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    const { token } = parse(z.object({ token: z.string().trim().min(20, "Paste the whole token from BotFather.").max(100) }).strict(), raw);
    try {
      const me = await saveTelegramToken(audit, token);
      revalidatePath("/settings");
      return ok({ username: me.username ?? String(me.id) });
    } catch (error) {
      if (error instanceof TelegramError) {
        throw error.code === 401 || error.code === 404
          ? new ValidationError(undefined, { token: "Telegram does not accept this token. Copy it again from BotFather." })
          : new BusinessRuleError(`Could not reach Telegram to check the token: ${error.message}`);
      }
      throw error;
    }
  } catch (error) {
    return toActionError(error);
  }
}

export async function removeTelegramTokenAction(): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    await removeTelegramToken(audit);
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

const chatsSchema = z
  .object({
    enabled: z.boolean(),
    defaultChatId: chatIdSchema.nullable(),
    chats: z.record(uuidSchema, z.union([chatIdSchema, z.literal("")])),
  })
  .strict();

export async function saveTelegramChatsAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    const input = parse(chatsSchema, raw);
    await saveTelegramChats(audit, {
      enabled: input.enabled,
      defaultChatId: input.defaultChatId,
      chats: Object.fromEntries(Object.entries(input.chats).filter(([, chatId]) => chatId !== "")) as Record<string, string>,
    });
    revalidatePath("/settings");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function sendTelegramTestAction(raw: unknown): Promise<ActionResult<undefined>> {
  try {
    await requirePermission("tickets.manage");
    const { chatId } = parse(z.object({ chatId: chatIdSchema }).strict(), raw);
    await sendTestMessage(chatId);
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createTelegramLinkAction(): Promise<ActionResult<{ url: string; expiresAt: string }>> {
  try {
    const { user } = await requirePermission("tickets.work");
    const link = await createLinkCode(user.userId);
    return ok({ url: link.url, expiresAt: link.expiresAt.toISOString() });
  } catch (error) {
    return toActionError(error);
  }
}

export async function unlinkTelegramAction(): Promise<ActionResult<undefined>> {
  try {
    const { user, audit } = await requirePermission("tickets.work");
    await unlinkTelegram(audit, user.userId);
    revalidatePath("/account");
    return ok(undefined);
  } catch (error) {
    return toActionError(error);
  }
}

export async function createTelegramTopicsAction(raw: unknown): Promise<ActionResult<{ created: string[]; failure: string | null }>> {
  try {
    const { audit } = await requirePermission("tickets.manage");
    const { chatId } = parse(z.object({ chatId: z.string().trim().regex(/^-?\d{1,20}$/, "Pick a group.") }).strict(), raw);
    const result = await createPropertyTopics(audit, chatId);
    revalidatePath("/settings");
    return ok(result);
  } catch (error) {
    return toActionError(error);
  }
}
