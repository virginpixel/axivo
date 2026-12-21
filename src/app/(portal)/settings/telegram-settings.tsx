"use client";

import { useState } from "react";
import {
  removeTelegramTokenAction,
  saveTelegramChatsAction,
  saveTelegramTokenAction,
  sendTelegramTestAction,
} from "@/modules/telegram/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/dialog";
import { FieldError, HelperText, Input, Label, Select } from "@/shared/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/shared/ui/table";

/** Settings → Telegram (Doc 26): the bot token, and where ticket posts go. */

export function TelegramTokenForm({ botUsername, canManage }: { botUsername: string | null; canManage: boolean }) {
  const [editing, setEditing] = useState(!botUsername);
  const [token, setToken] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const { run, loading, fieldErrors } = useAction();
  const remove = useAction();

  if (botUsername && !editing) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm">
          Connected as <span className="font-medium">@{botUsername}</span>
        </p>
        {canManage ? (
          <div className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
              Replace token
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
              Remove
            </Button>
          </div>
        ) : null}
        <ConfirmDialog
          open={confirmRemove}
          onOpenChange={setConfirmRemove}
          title="Remove the bot token?"
          message="Axivo stops posting to Telegram and stops answering the bot. Linked accounts stay linked, so adding the token back resumes everything."
          confirmLabel="Remove"
          loading={remove.loading}
          onConfirm={async () => {
            const done = await remove.run(() => removeTelegramTokenAction(), { successMessage: "Bot token removed." });
            if (done) setConfirmRemove(false);
          }}
        />
      </div>
    );
  }

  if (!canManage) return <p className="text-sm text-muted-foreground">No bot is set up yet.</p>;

  return (
    <form
      noValidate
      className="max-w-xl space-y-3"
      onSubmit={async (event) => {
        event.preventDefault();
        await run(() => saveTelegramTokenAction({ token }), {
          onSuccess: () => {
            setToken("");
            setEditing(false);
          },
          successMessage: "Bot connected.",
        });
      }}
    >
      <div>
        <Label htmlFor="telegram-token" required>
          Bot token
        </Label>
        <Input
          id="telegram-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          onChange={(event) => setToken(event.target.value)}
          placeholder="123456789:AA…"
        />
        <HelperText>
          In Telegram, open @BotFather, send /newbot and follow the steps. Paste the token it gives you. It is stored encrypted.
        </HelperText>
        <FieldError message={fieldErrors.token} />
      </div>
      <div className="flex gap-2">
        <Button type="submit" loading={loading} disabled={!token.trim()}>
          Connect
        </Button>
        {botUsername ? (
          <Button type="button" variant="outline" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

interface ChatOption {
  id: string;
  title: string;
  type: string;
}

function chatLabel(chat: ChatOption): string {
  return `${chat.title} (${chat.type === "channel" ? "channel" : "group"})`;
}

export function TelegramChatsForm({
  enabled,
  defaultChatId,
  chats,
  companies,
  available,
  canManage,
}: {
  enabled: boolean;
  defaultChatId: string | null;
  chats: Record<string, string>;
  companies: { id: string; name: string }[];
  available: ChatOption[];
  canManage: boolean;
}) {
  const [on, setOn] = useState(enabled);
  const [defaultChat, setDefaultChat] = useState(defaultChatId ?? "");
  const [perCompany, setPerCompany] = useState<Record<string, string>>(chats);
  const { run, loading, fieldErrors } = useAction();
  const test = useAction();

  // A saved chat the bot has since left still shows, so it isn't silently dropped.
  const options = [...available];
  for (const id of [defaultChatId, ...Object.values(chats)]) {
    if (id && !options.some((chat) => chat.id === id)) options.push({ id, title: `Chat ${id} (the bot is not in it now)`, type: "group" });
  }

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        void run(
          () => saveTelegramChatsAction({ enabled: on, defaultChatId: defaultChat || null, chats: perCompany }),
          { successMessage: "Saved." },
        );
      }}
    >
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-input"
          checked={on}
          disabled={!canManage}
          onChange={(event) => setOn(event.target.checked)}
        />
        Post tickets to Telegram and answer the bot
      </label>

      <div className="max-w-xl">
        <Label htmlFor="telegram-default-chat">Default chat</Label>
        <div className="flex flex-wrap items-center gap-2">
          <Select
            id="telegram-default-chat"
            value={defaultChat}
            disabled={!canManage}
            onChange={(event) => setDefaultChat(event.target.value)}
            className="min-w-0 flex-1"
          >
            <option value="">No default chat</option>
            {options.map((chat) => (
              <option key={chat.id} value={chat.id}>
                {chatLabel(chat)}
              </option>
            ))}
          </Select>
          {canManage ? (
            <Button
              type="button"
              variant="outline"
              loading={test.loading}
              disabled={!defaultChat}
              onClick={() => void test.run(() => sendTelegramTestAction({ chatId: defaultChat }), { successMessage: "Test message sent." })}
            >
              Send a test
            </Button>
          ) : null}
        </div>
        <HelperText>
          {available.length === 0
            ? "No chats yet. Add the bot to your IT group (for a channel, make it an admin), then refresh this page."
            : "Add the bot to another group and refresh this page to see it here."}
        </HelperText>
        <FieldError message={fieldErrors.defaultChatId} />
      </div>

      <section aria-label="Chat for each property">
        <h3 className="mb-1 text-sm font-semibold">Chat for each property</h3>
        <p className="mb-3 text-sm text-muted-foreground">A property with its own chat posts there instead of the default chat.</p>
        <Table>
          <THead>
            <TR>
              <TH>Property</TH>
              <TH>Chat</TH>
            </TR>
          </THead>
          <TBody>
            {companies.map((company) => (
              <TR key={company.id}>
                <TD className="font-medium">{company.name}</TD>
                <TD>
                  <Select
                    aria-label={`Chat for ${company.name}`}
                    value={perCompany[company.id] ?? ""}
                    disabled={!canManage}
                    onChange={(event) => setPerCompany((current) => ({ ...current, [company.id]: event.target.value }))}
                    className="max-w-sm"
                  >
                    <option value="">Default chat</option>
                    {options.map((chat) => (
                      <option key={chat.id} value={chat.id}>
                        {chatLabel(chat)}
                      </option>
                    ))}
                  </Select>
                </TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </section>

      {canManage ? (
        <Button type="submit" loading={loading}>
          Save
        </Button>
      ) : null}
    </form>
  );
}
