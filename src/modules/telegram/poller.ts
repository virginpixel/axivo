import { redisConnection } from "@/shared/queue/queue";
import { activeBot, writeListenerStatus } from "@/modules/telegram/config";
import { TelegramError } from "@/modules/telegram/api";
import { handleUpdate } from "@/modules/telegram/bot";

/**
 * Listens to Telegram by long polling (Doc 26): Axivo asks Telegram for new
 * messages and taps, so it needs no public address or webhook. Settings are
 * read every round, so a new token or turning the bot off takes effect
 * without a restart.
 */

const POLL_SECONDS = 50;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function offsetKey(botId: number | undefined) {
  return `axivo:telegram:offset:${botId ?? "unknown"}`;
}

export function startTelegramListener(): { stop: () => void } {
  let stopped = false;
  let preparedFor: string | null = null;

  async function loop() {
    while (!stopped) {
      const bot = await activeBot().catch(() => null);
      if (!bot) {
        preparedFor = null;
        await sleep(15_000);
        continue;
      }
      const key = offsetKey(bot.config.botId);
      try {
        if (preparedFor !== bot.config.tokenCiphertext) {
          // Updates only come to getUpdates when no webhook is set.
          await bot.api.deleteWebhook();
          preparedFor = bot.config.tokenCiphertext ?? null;
        }
        const stored = await redisConnection().get(key);
        const offset = stored ? Number(stored) : undefined;
        const updates = await bot.api.getUpdates(offset, POLL_SECONDS);
        await writeListenerStatus({ ok: true, at: new Date().toISOString() });
        for (const update of updates) {
          try {
            await handleUpdate(bot.api, update);
          } catch (error) {
            console.error(`[axivo-telegram] Update ${update.update_id} failed:`, error instanceof Error ? error.message : error);
          }
          // Move past it either way: one bad update must not block the rest.
          await redisConnection().set(key, String(update.update_id + 1));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const code = error instanceof TelegramError ? error.code : 0;
        await writeListenerStatus({
          ok: false,
          at: new Date().toISOString(),
          error:
            code === 401
              ? "Telegram does not accept the token. Paste it again."
              : code === 409
                ? "Another program is reading this bot's messages. Only one Axivo can use a bot."
                : message,
        });
        console.error("[axivo-telegram] Listening failed:", message);
        await sleep(code === 401 ? 60_000 : code === 409 ? 30_000 : 10_000);
      }
    }
  }

  void loop();
  return {
    stop: () => {
      stopped = true;
    },
  };
}
