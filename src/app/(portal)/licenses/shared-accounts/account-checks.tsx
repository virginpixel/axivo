"use client";

import { FieldError } from "@/shared/ui/input";

export interface Checks {
  passwordReset: boolean;
  mfaReset: boolean;
  detailsGiven: boolean;
  signInBlocked: boolean;
  neverHadAccess: boolean;
}

export const NO_CHECKS: Checks = {
  passwordReset: false,
  mfaReset: false,
  detailsGiven: false,
  signInBlocked: false,
  neverHadAccess: false,
};

export function Tick({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 text-sm">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{children}</span>
    </label>
  );
}

/** Several names in a sentence: "Aishath, Ali and Moosa". */
export function listNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The steps IT does in the account's own system when somebody comes off it.
 * Axivo cannot see them done, so each one is ticked (SDS Doc 10 Ch4).
 */
export function ResetChecks({
  value,
  onChange,
  remaining,
  allowMistake,
  error,
}: {
  value: Checks;
  onChange: (value: Checks) => void;
  /** Who still uses it, and so needs the new details. */
  remaining: string[];
  /** Offers "added by mistake", when there was nothing to reset. */
  allowMistake?: boolean;
  error?: string;
}) {
  const set = (patch: Partial<Checks>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-2">
      {value.neverHadAccess ? null : (
        <>
          <Tick checked={value.passwordReset} onChange={(passwordReset) => set({ passwordReset })}>Password reset</Tick>
          <Tick checked={value.mfaReset} onChange={(mfaReset) => set({ mfaReset })}>MFA reset, or it has none</Tick>
          {remaining.length > 0 ? (
            <Tick checked={value.detailsGiven} onChange={(detailsGiven) => set({ detailsGiven })}>
              New details given to {listNames(remaining)}
            </Tick>
          ) : null}
        </>
      )}
      {allowMistake ? (
        <Tick checked={value.neverHadAccess} onChange={(neverHadAccess) => onChange({ ...NO_CHECKS, neverHadAccess })}>
          {value.neverHadAccess ? "Listed" : "Or listed"} by mistake, so they never had the password
        </Tick>
      ) : null}
      <FieldError message={error} />
    </div>
  );
}

/** Whether every step that applies is ticked; the server checks the same. */
export function resetConfirmed(value: Checks, remaining: number): boolean {
  return value.neverHadAccess || (value.passwordReset && value.mfaReset && (remaining === 0 || value.detailsGiven));
}
