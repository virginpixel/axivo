import { db } from "@/shared/db";
import { randomToken, sha256 } from "@/shared/crypto/encryption";
import { recordAudit, type AuditContext } from "@/shared/audit/audit";
import { BusinessRuleError } from "@/shared/errors";
import { activeBot, getTelegramConfig, parseTarget } from "@/modules/telegram/config";
import { TelegramError } from "@/modules/telegram/api";

/** Linking an IT account to Telegram, and the Settings test message (Doc 26). */

export const LINK_CODE_MINUTES = 15;

/** A one-time link that opens the bot in Telegram and links this account. */
export async function createLinkCode(systemUserId: string): Promise<{ url: string; expiresAt: Date }> {
  const config = await getTelegramConfig();
  if (!config.enabled || !config.tokenCiphertext || !config.botUsername) {
    throw new BusinessRuleError("Telegram isn't set up yet. Ask a System Administrator to add the bot in Settings.");
  }
  const code = randomToken(18);
  const expiresAt = new Date(Date.now() + LINK_CODE_MINUTES * 60_000);
  await db.$transaction([
    db.telegramLinkCode.deleteMany({ where: { systemUserId, consumedAt: null } }),
    db.telegramLinkCode.create({ data: { systemUserId, codeHash: sha256(code), expiresAt } }),
  ]);
  return { url: `https://t.me/${config.botUsername}?start=${code}`, expiresAt };
}

export async function unlinkTelegram(context: AuditContext, systemUserId: string) {
  const link = await db.telegramLink.findUnique({ where: { systemUserId }, include: { systemUser: true } });
  if (!link) return;
  await db.telegramLink.delete({ where: { id: link.id } });
  await recordAudit(context, {
    module: "tickets",
    eventType: "telegram.unlinked",
    action: `Unlinked Telegram from "${link.systemUser.username}"`,
    targetType: "system_user",
    targetId: systemUserId,
    targetLabel: link.systemUser.username,
  });
}

export async function sendTestMessage(target: string): Promise<void> {
  const bot = await activeBot();
  if (!bot) throw new BusinessRuleError("Turn the bot on and save first.");
  const { chatId, threadId } = parseTarget(target);
  try {
    await bot.api.sendMessage(chatId, "Test from Axivo. New tickets will be posted here.", { threadId });
  } catch (error) {
    if (error instanceof TelegramError) {
      throw new BusinessRuleError(
        error.code === 403 || /chat not found/i.test(error.message)
          ? "The bot can't post there. Check it is still in the chat (in a channel, it must be an admin)."
          : `Telegram said: ${error.message}`,
      );
    }
    throw error;
  }
}
