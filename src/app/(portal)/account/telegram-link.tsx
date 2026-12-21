"use client";

import { useState } from "react";
import { createTelegramLinkAction, unlinkTelegramAction } from "@/modules/telegram/actions";
import { useAction } from "@/shared/ui/use-action";
import { Button } from "@/shared/ui/button";
import { ConfirmDialog } from "@/shared/ui/dialog";

/** Link or unlink this account's Telegram, so the bot knows who taps a button (Doc 26). */
export function TelegramLink({ linkedAs, botUsername }: { linkedAs: string | null; botUsername: string }) {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const create = useAction();
  const unlink = useAction();

  if (linkedAs) {
    return (
      <div className="space-y-3 text-sm">
        <p>
          Linked to <span className="font-medium">{linkedAs}</span>. Tickets you acknowledge come to your private chat with @{botUsername}.
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirm(true)}>
          Unlink
        </Button>
        <ConfirmDialog
          open={confirm}
          onOpenChange={setConfirm}
          title="Unlink Telegram?"
          message="The bot will stop sending you tickets, and its buttons won't work for you until you link again."
          confirmLabel="Unlink"
          loading={unlink.loading}
          onConfirm={async () => {
            const done = await unlink.run(() => unlinkTelegramAction(), { successMessage: "Telegram unlinked." });
            if (done) setConfirm(false);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">
        Link your Telegram to acknowledge and complete tickets from the IT group and your private chat with @{botUsername}.
      </p>
      {link ? (
        <div className="space-y-2">
          <a
            href={link.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center rounded-full bg-primary px-4 font-medium text-primary-foreground hover:bg-primary/90"
          >
            Open Telegram
          </a>
          <p className="text-muted-foreground">
            Press Start in Telegram. The link works once, for 15 minutes. Then refresh this page.
          </p>
        </div>
      ) : (
        <Button type="button" loading={create.loading} onClick={() => void create.run(() => createTelegramLinkAction(), { onSuccess: setLink })}>
          Link Telegram
        </Button>
      )}
    </div>
  );
}
