"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/shared/ui/toast";
import { useConfirm, type ConfirmRequest } from "@/shared/ui/confirm";
import { focusFirstError } from "@/shared/ui/field-error";
import type { ActionResult } from "@/shared/errors";

/**
 * Client helper for invoking server actions with consistent loading, toast
 * and inline-field-error handling (SDS Doc 03 Ch5/8).
 */
export function useAction() {
  const router = useRouter();
  const { toast } = useToast();
  const confirm = useConfirm();
  const [loading, setLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const run = useCallback(
    async <T,>(
      action: () => Promise<ActionResult<T>>,
      options: {
        successMessage?: string;
        onSuccess?: (data: T) => void;
        /** Ask first, for anything that is one click away and hard to undo. */
        confirm?: ConfirmRequest;
      } = {},
    ): Promise<boolean> => {
      if (options.confirm && !(await confirm(options.confirm))) return false;
      // Where the button was pressed, to find the field at fault afterwards.
      const form = document.activeElement?.closest<HTMLElement>("[role=dialog], form, main") ?? document;
      setLoading(true);
      setFieldErrors({});
      try {
        const result = await action();
        if (result.ok) {
          if (options.successMessage) toast("success", options.successMessage);
          options.onSuccess?.(result.data);
          router.refresh();
          return true;
        }
        const errors = result.fieldErrors ?? {};
        setFieldErrors(errors);
        if (Object.keys(errors).length === 0) {
          toast("error", result.error);
          return false;
        }
        // Once the messages are on the page, go to the first one. A problem
        // with something this form does not show is said in the toast instead.
        setTimeout(() => {
          toast("error", focusFirstError(form) ? result.error : Object.values(errors).join(" "));
        }, 60);
        return false;
      } catch {
        toast("error", unexpectedErrorMessage());
        return false;
      } finally {
        setLoading(false);
      }
    },
    [router, toast, confirm],
  );

  return { run, loading, fieldErrors, setFieldErrors };
}

/** What to say when the server gave no answer at all. */
export function unexpectedErrorMessage(): string {
  return navigator.onLine
    ? "An unexpected error occurred. Please try again."
    : "You are offline, so this was not saved. Try again once you are connected.";
}

/** Read all values of a form into a plain object, grouping repeated names into arrays. */
export function formDataToObject(form: HTMLFormElement): Record<string, unknown> {
  const data = new FormData(form);
  const result: Record<string, unknown> = {};
  for (const [key, value] of data.entries()) {
    if (typeof value !== "string") continue;
    if (key in result) {
      const existing = result[key];
      result[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
    } else {
      result[key] = value;
    }
  }
  return result;
}
