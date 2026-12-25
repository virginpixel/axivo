"use client";

import { useState } from "react";
import {
  createTelegramTopicsAction,
  removeTelegramTokenAction,
  saveTelegramChatsAction,
  saveTelegramTokenAction,
  sendTelegramTestAction,
} from "@/modules/telegram/actions";
import { useAction } from "@/shared/ui/use-action";
import { useToast } from "@/shared/ui/toast";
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

/** Topics Axivo made, labelled with their group: "IT team › Crossroads". */
function topicOptions(topics: Record<string, { name: string }>, available: ChatOption[]) {
  return Object.entries(topics).map(([target, topic]) => {
    const group = available.find((chat) => chat.id === target.split("/")[0]);
    return { id: target, label: `${group?.title ?? "Group"} › ${topic.name}` };
  });
}

/** One topic per property in a group with topics turned on (Doc 26). */
function TopicsCreator({ groups }: { groups: ChatOption[] }) {
  const [group, setGroup] = useState(groups[0]?.id ?? "");
  const { run, loading } = useAction();
  const { toast } = useToast();
  if (groups.length === 0) return null;
  return (
    <div className="mb-4 max-w-xl">
      <Label htmlFor="telegram-topic-group">Topics in one group</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Select id="telegram-topic-group" value={group} onChange={(event) => setGroup(event.target.value)} className="min-w-0 flex-1">
          {groups.map((chat) => (
            <option key={chat.id} value={chat.id}>
              {chat.title}
            </option>
          ))}
        </Select>
        <Button
          type="button"
          variant="outline"
          loading={loading}
          disabled={!group}
          onClick={() =>
            void run(() => createTelegramTopicsAction({ chatId: group }), {
              onSuccess: (result) => {
                if (result.created.length === 0) toast("success", "Every property already has a topic in this group.");
                else if (result.failure) toast("error", `Made topics for ${result.created.join(", ")}, then stopped: ${result.failure}`);
                else toast("success", `Made topics for ${result.created.join(", ")}.`);
              },
            })
          }
        >
          Create a topic for each property
        </Button>
      </div>
      <HelperText>
        Turn on Topics in the group&apos;s settings, and make the bot an admin with the Manage topics right. Each property then posts to its own topic. Press it again after adding a property.
      </HelperText>
    </div>
  );
}

export function TelegramChatsForm({
  enabled,
  defaultChatId,
  chats,
  topics,
  companies,
  available,
  canManage,
}: {
  enabled: boolean;
  defaultChatId: string | null;
  chats: Record<string, string>;
  topics: Record<string, { name: string }>;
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
  const topicList = topicOptions(topics, available);
  for (const id of [defaultChatId, ...Object.values(chats)]) {
    if (id && !id.includes("/") && !options.some((chat) => chat.id === id)) {
      options.push({ id, title: `Chat ${id} (the bot is not in it now)`, type: "group" });
    }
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
        <p className="mb-3 text-sm text-muted-foreground">
          A property can post to its own group, or to its own topic in one group, instead of the default chat.
        </p>
        {canManage ? <TopicsCreator groups={available.filter((chat) => chat.type === "supergroup" || chat.type === "group")} /> : null}
        <Table pageSize={false}>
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
                    {topicList.length > 0 ? (
                      <optgroup label="Topics">
                        {topicList.map((topic) => (
                          <option key={topic.id} value={topic.id}>
                            {topic.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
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
