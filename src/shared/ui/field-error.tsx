"use client";

import { useEffect, useId, useRef } from "react";

const CONTROL =
  'input:not([type="hidden"]):not([type="search"]), textarea, select, button[aria-haspopup="listbox"]';

/** The field an error belongs to: the one named, or the nearest one above it. */
function controlFor(error: HTMLElement, controlId?: string): HTMLElement | null {
  if (controlId) return document.getElementById(controlId);
  for (let node = error.previousElementSibling; node; node = node.previousElementSibling) {
    if (node.matches(CONTROL)) return node as HTMLElement;
    const inside = node.querySelector<HTMLElement>(CONTROL);
    if (inside) return inside;
  }
  return null;
}

/**
 * The message under a field, and the red edge around it. The field is found
 * and marked here, so every form gets both from the one line it already has.
 */
export function FieldError({
  message,
  controlId,
}: {
  message?: string;
  /** Only needed when the message does not sit right under its field. */
  controlId?: string;
}) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();

  useEffect(() => {
    if (!message || !ref.current) return;
    const control = controlFor(ref.current, controlId);
    if (!control) return;
    const wasInvalid = control.getAttribute("aria-invalid");
    control.setAttribute("aria-invalid", "true");
    const describedBy = control.getAttribute("aria-describedby");
    control.setAttribute("aria-describedby", describedBy ? `${describedBy} ${id}` : id);
    return () => {
      // A form that marks the field itself has already updated it by now.
      if (wasInvalid !== "true") control.removeAttribute("aria-invalid");
      if (describedBy) control.setAttribute("aria-describedby", describedBy);
      else control.removeAttribute("aria-describedby");
    };
  }, [message, controlId, id]);

  if (!message) return null;
  return (
    <p ref={ref} id={id} role="alert" data-field-error={controlId ?? ""} tabIndex={-1} className="mt-1 text-xs text-danger outline-none">
      {message}
    </p>
  );
}

/**
 * Move to the first field with an error. False when none is showing, which is
 * how a caller learns that the message has to be said some other way.
 */
export function focusFirstError(root: ParentNode = document): boolean {
  const error = root.querySelector<HTMLElement>("[data-field-error]");
  if (!error) return false;
  const control = controlFor(error, error.dataset.fieldError || undefined);
  const target = control && !(control as HTMLInputElement).disabled ? control : error;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
  return true;
}
