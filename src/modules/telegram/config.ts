import type { Prisma } from "@prisma/client";
import { db } from "@/shared/db";
import { decryptSecret, encryptSecret } from "@/shared/crypto/encryption";
import { getSetting, setSetting, SETTING_KEYS } from "@/shared/settings/settings";
import type { AuditContext } from "@/shared/audit/audit";
import { recordAudit } from "@/shared/audit/audit";
import { redisConnection } from "@/shared/queue/queue";
import { TelegramApi } from "@/modules/telegram/api";

/**
 * The Telegram bot's settings (Doc 26). The token is stored encrypted and
 * only decrypted to talk to Telegram. Chat ids are kept as strings: group ids
 * are negative 13-digit numbers.
 */
export interface TelegramConfig {
  enabled: boolean;
  tokenCiphertext?: string;
  botId?: number;
  botUsername?: string;
  botName?: string;
  /** Where ticket posts go when the property has no chat of its own. */
  defaultChatId?: string;
  /** Property (company id) to chat id. */
  chats: Record<string, string>;
}

export async function getTelegramConfig(): Promise<TelegramConfig> {
  const stored = await getSetting<Partial<TelegramConfig>>(SETTING_KEYS.TELEGRAM);
  return { enabled: false, ...stored, chats: stored?.chats ?? {} };
}

/** The bot client, when the bot is set up and turned on. */
export async function activeBot(): Promise<{ api: TelegramApi; config: TelegramConfig } | null> {
  const config = await getTelegramConfig();
  if (!config.enabled || !config.tokenCiphertext) return null;
  try {
    return { api: new TelegramApi(decryptSecret(config.tokenCiphertext)), config };
  } catch {
    return null;
  }
}

export function chatForCompany(config: TelegramConfig, companyId: string): string | null {
  return config.chats[companyId] || config.defaultChatId || null;
}

async function store(context: AuditContext, config: TelegramConfig) {
  await setSetting(context, {
    key: SETTING_KEYS.TELEGRAM,
    value: config as unknown as Prisma.InputJsonValue,
    category: "tickets",
    isSecret: true,
    description: "Telegram bot for tickets",
  });
}

/** Check the token with Telegram, then store it encrypted. */
export async function saveTelegramToken(context: AuditContext, token: string) {
  const me = await new TelegramApi(token).getMe();
  const config = await getTelegramConfig();
  await store(context, {
    ...config,
    // A new bot starts on; turning it off is a separate choice.
    enabled: true,
    tokenCiphertext: encryptSecret(token),
    botId: me.id,
    botUsername: me.username,
    botName: me.first_name,
  });
  await recordAudit(context, {
    module: "tickets",
    eventType: "telegram.token_saved",
    action: `Connected the Telegram bot @${me.username ?? me.id}`,
    targetType: "system_setting",
    targetLabel: SETTING_KEYS.TELEGRAM,
  });
  return me;
}

export async function removeTelegramToken(context: AuditContext) {
  const config = await getTelegramConfig();
  await store(context, { ...config, enabled: false, tokenCiphertext: undefined, botId: undefined, botUsername: undefined, botName: undefined });
  await recordAudit(context, {
    module: "tickets",
    eventType: "telegram.token_removed",
    action: "Removed the Telegram bot token",
    targetType: "system_setting",
    targetLabel: SETTING_KEYS.TELEGRAM,
  });
}

export async function saveTelegramChats(
  context: AuditContext,
  input: { enabled: boolean; defaultChatId: string | null; chats: Record<string, string> },
) {
  const config = await getTelegramConfig();
  const chats = Object.fromEntries(Object.entries(input.chats).filter(([, chatId]) => !!chatId));
  await store(context, { ...config, enabled: input.enabled && !!config.tokenCiphertext, defaultChatId: input.defaultChatId ?? undefined, chats });
}

/** Groups and channels the bot is in now, newest first. */
export async function availableChats() {
  const chats = await db.telegramChat.findMany({
    where: { botStatus: { in: ["member", "administrator", "creator"] }, type: { not: "private" } },
    orderBy: { updatedAt: "desc" },
  });
  return chats.map((chat) => ({ id: chat.chatId.toString(), title: chat.title, type: chat.type }));
}

// ---------------------------------------------------------------------------
// The listener's health, kept in Redis so Settings can show it.
// ---------------------------------------------------------------------------

const STATUS_KEY = "axivo:telegram:status";

export interface ListenerStatus {
  ok: boolean;
  at: string;
  error?: string;
}

export async function writeListenerStatus(status: ListenerStatus): Promise<void> {
  try {
    await redisConnection().set(STATUS_KEY, JSON.stringify(status), "EX", 24 * 3600);
  } catch {
    // Only a display aid.
  }
}

export async function readListenerStatus(): Promise<ListenerStatus | null> {
  try {
    const raw = await redisConnection().get(STATUS_KEY);
    return raw ? (JSON.parse(raw) as ListenerStatus) : null;
  } catch {
    return null;
  }
}
