"use client";

import { useEffect, useRef, useState } from "react";

/**
 * The server refuses an address that is both a shared account and somebody's
 * primary email until it is confirmed (SDS Doc 10 Ch4). The form shows the
 * reason and the next save goes through, unless what was warned about changed.
 */
export function useSharedEmailWarning(message: string | undefined, subject: string) {
  const [warnedAbout, setWarnedAbout] = useState<string | null>(null);
  const active = !!message && warnedAbout === subject;
  return {
    message: active ? message : undefined,
    /** Send this along with the form. */
    confirmed: active,
    /** Call when saving. */
    submitted: () => setWarnedAbout(subject),
  };
}

export function SharedEmailWarning({ message, className = "" }: { message?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  // It sits by the buttons, which a long form can have below the fold.
  useEffect(() => {
    if (message) box.current?.scrollIntoView({ block: "center" });
  }, [message]);
  if (!message) return null;
  return (
    <div ref={box} role="alert" className={`rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm ${className}`}>
      <p className="break-words">{message}</p>
      <p className="mt-1 text-muted-foreground">Use another address if they have one, or save it anyway.</p>
    </div>
  );
}
