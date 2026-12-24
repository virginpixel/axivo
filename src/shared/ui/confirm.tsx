"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { ConfirmDialog } from "./dialog";

export interface ConfirmRequest {
  title: string;
  message: string;
  /** What the button does, as a verb: "Terminate", "Remove". */
  confirmLabel: string;
  cancelLabel?: string;
  /** False for a change that is only worth a second look, not a removal. */
  destructive?: boolean;
}

type Ask = (request: ConfirmRequest) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

/** Ask before doing something: resolves true when the person says yes. */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext);
  if (!ask) throw new Error("useConfirm must be used within ToastProvider");
  return ask;
}

/** One confirm window for the whole page; ToastProvider puts it in place. */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [open, setOpen] = useState(false);
  const answer = useRef<((yes: boolean) => void) | null>(null);

  const ask = useCallback<Ask>(
    (next) =>
      new Promise((resolve) => {
        answer.current?.(false);
        answer.current = resolve;
        setRequest(next);
        setOpen(true);
      }),
    [],
  );

  function settle(yes: boolean) {
    setOpen(false);
    answer.current?.(yes);
    answer.current = null;
  }

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          if (!next) settle(false);
        }}
        title={request?.title ?? ""}
        message={request?.message ?? ""}
        confirmLabel={request?.confirmLabel}
        cancelLabel={request?.cancelLabel}
        destructive={request?.destructive ?? true}
        onConfirm={() => settle(true)}
      />
    </ConfirmContext.Provider>
  );
}
