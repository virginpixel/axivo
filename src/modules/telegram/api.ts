/**
 * A small Telegram Bot API client (Doc 26). Only the calls Axivo uses, over
 * plain HTTPS: no webhook, so Axivo needs no public address.
 */

const API = "https://api.telegram.org";

export class TelegramError extends Error {
  constructor(
    message: string,
    /** Telegram's error code (400, 401, 403, 409, 429), or 0 when it could not be reached. */
    readonly code: number,
    readonly retryAfter?: number,
  ) {
    super(message);
    this.name = "TelegramError";
  }

  /** Telegram could not be reached at all, so nothing was sent. */
  get unreachable(): boolean {
    return this.code === 0;
  }
}

export interface TgUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  title?: string;
  username?: string;
  first_name?: string;
}

export interface TgMessage {
  message_id: number;
  from?: TgUser;
  chat: TgChat;
  date: number;
  text?: string;
  photo?: unknown[];
  document?: unknown;
  reply_to_message?: TgMessage;
  migrate_to_chat_id?: number;
  /** The topic, in a group with topics turned on. */
  message_thread_id?: number;
  is_topic_message?: boolean;
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgChatMemberUpdated {
  chat: TgChat;
  from: TgUser;
  new_chat_member: { status: string; user: TgUser };
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  channel_post?: TgMessage;
  callback_query?: TgCallbackQuery;
  my_chat_member?: TgChatMemberUpdated;
}

export interface InlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export type InlineKeyboard = InlineButton[][];

export interface SendOptions {
  keyboard?: InlineKeyboard;
  replyTo?: number;
  /** Ask the app to open a reply to this message, with this hint in the box. */
  forceReply?: string;
  /** Post in this topic of a group with topics. */
  threadId?: number;
}

function replyMarkup(options: SendOptions): unknown {
  if (options.forceReply !== undefined) {
    return { force_reply: true, input_field_placeholder: options.forceReply.slice(0, 64) };
  }
  return { inline_keyboard: options.keyboard ?? [] };
}

export class TelegramApi {
  constructor(private readonly token: string) {}

  async call<T>(method: string, params: Record<string, unknown> = {}, timeoutMs = 15_000): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(`${API}/bot${this.token}/${method}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(params),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        // Never include the URL: it carries the token.
        const reason = error instanceof Error && error.name === "TimeoutError" ? "timed out" : "could not be reached";
        throw new TelegramError(`Telegram ${reason}.`, 0);
      }
      let body: { ok: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };
      try {
        body = await response.json();
      } catch {
        throw new TelegramError(`Telegram answered with HTTP ${response.status}.`, response.status || 0);
      }
      if (body.ok) return body.result as T;
      const retryAfter = body.parameters?.retry_after;
      // Too many messages: wait as asked, once, if the wait is short.
      if (body.error_code === 429 && retryAfter && retryAfter <= 30 && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
        continue;
      }
      throw new TelegramError(body.description ?? "Telegram refused the request.", body.error_code ?? response.status, retryAfter);
    }
  }

  getMe() {
    return this.call<TgUser>("getMe");
  }

  deleteWebhook() {
    return this.call<boolean>("deleteWebhook", { drop_pending_updates: false });
  }

  getUpdates(offset: number | undefined, timeoutSeconds: number) {
    return this.call<TgUpdate[]>(
      "getUpdates",
      {
        offset,
        timeout: timeoutSeconds,
        allowed_updates: ["message", "channel_post", "callback_query", "my_chat_member"],
      },
      (timeoutSeconds + 15) * 1000,
    );
  }

  sendMessage(chatId: number | string, html: string, options: SendOptions = {}) {
    return this.call<TgMessage>("sendMessage", {
      chat_id: chatId,
      text: html,
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: replyMarkup(options),
      ...(options.threadId ? { message_thread_id: options.threadId } : {}),
      ...(options.replyTo ? { reply_parameters: { message_id: options.replyTo, allow_sending_without_reply: true } } : {}),
    });
  }

  createForumTopic(chatId: number | string, name: string) {
    return this.call<{ message_thread_id: number; name: string }>("createForumTopic", { chat_id: chatId, name: name.slice(0, 128) });
  }

  async editMessage(chatId: number | string, messageId: number, html: string, keyboard: InlineKeyboard = []): Promise<void> {
    try {
      await this.call("editMessageText", {
        chat_id: chatId,
        message_id: messageId,
        text: html,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: keyboard },
      });
    } catch (error) {
      // Same text again, or the message was deleted in Telegram: nothing to do.
      if (error instanceof TelegramError && /not modified|message to edit not found|message can't be edited/i.test(error.message)) return;
      throw error;
    }
  }

  async clearButtons(chatId: number | string, messageId: number): Promise<void> {
    try {
      await this.call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
    } catch (error) {
      if (error instanceof TelegramError && /not modified|not found|can't be edited/i.test(error.message)) return;
      throw error;
    }
  }

  async answerCallback(callbackId: string, text?: string, alert = false): Promise<void> {
    try {
      await this.call("answerCallbackQuery", { callback_query_id: callbackId, text: text?.slice(0, 200), show_alert: alert });
    } catch {
      // A late answer is harmless; the tap still did what it did.
    }
  }
}
