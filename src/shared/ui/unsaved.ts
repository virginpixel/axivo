"use client";

import { useCallback, useRef } from "react";

/**
 * What a form holds right now, as one string: every field, tick box, picker
 * and chip inside the element. Comparing two of these answers "was anything
 * changed?" without each form having to keep track of it. Search boxes are
 * left out, because looking something up is not work that can be lost.
 */
export function formSnapshot(root: HTMLElement): string {
  const parts: string[] = [];
  const nodes = root.querySelectorAll<HTMLElement>(
    'input:not([type="search"]), textarea, select, button[aria-haspopup="listbox"], [data-chip]',
  );
  for (const node of nodes) {
    if (node instanceof HTMLInputElement && (node.type === "checkbox" || node.type === "radio")) {
      parts.push(node.checked ? "1" : "0");
    } else if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) {
      parts.push(node.value);
    } else {
      parts.push(node.textContent ?? "");
    }
  }
  return parts.join("\u0001");
}

/**
 * Remembers a form as it stood when the person first touched it, so what the
 * page fills in on its own before that never counts as a change.
 */
export function useChangeTracker<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const before = useRef<string | null>(null);
  const start = useCallback(() => {
    if (before.current === null && ref.current) before.current = formSnapshot(ref.current);
  }, []);
  const changed = useCallback(
    () => before.current !== null && !!ref.current && formSnapshot(ref.current) !== before.current,
    [],
  );
  return { ref, changed, handlers: { onPointerDownCapture: start, onKeyDownCapture: start } };
}
