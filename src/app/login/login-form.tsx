"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { loginAction, requestLoginCodeAction, verifyLoginCodeAction } from "@/modules/auth/actions";
import { Button } from "@/shared/ui/button";
import { Input, Label, FieldError, HelperText } from "@/shared/ui/input";

type Mode = "code" | "password";
const MODE_KEY = "axivo.loginMode";

/**
 * Two ways in (Doc 26): staff get a code by email, IT signs in with a
 * username and password. The last way used on this device is remembered, so
 * IT staff switch once and staff never see the password form.
 */
export function LoginForm({ next }: { next?: string }) {
  const [mode, setMode] = useState<Mode>("code");

  useEffect(() => {
    const saved = window.localStorage.getItem(MODE_KEY);
    if (saved === "password" || saved === "code") setMode(saved);
  }, []);

  function switchTo(value: Mode) {
    setMode(value);
    window.localStorage.setItem(MODE_KEY, value);
  }

  return mode === "code" ? (
    <CodeForm next={next} onSwitch={() => switchTo("password")} />
  ) : (
    <PasswordForm next={next} onSwitch={() => switchTo("code")} />
  );
}

function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-destructive/25 bg-destructive/10 px-3 py-2 text-sm text-danger">
      {message}
    </p>
  );
}

function SwitchLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-auto block rounded text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

function CodeForm({ next, onSwitch }: { next?: string; onSwitch: () => void }) {
  const router = useRouter();
  const [identifier, setIdentifier] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  // "I already have a code": go straight to the code box without sending one.
  const [hadCode, setHadCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [resent, setResent] = useState(false);

  async function sendCode(event?: React.FormEvent) {
    event?.preventDefault();
    setError(null);
    setFieldErrors({});
    setLoading(true);
    try {
      const result = await requestLoginCodeAction({ identifier });
      if (result.ok) {
        if (sent) setResent(true);
        setSent(true);
        setHadCode(false);
        setCode("");
      } else {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
      }
    } catch {
      setError("Something stopped the code from being sent. Try again.");
    }
    setLoading(false);
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setLoading(true);
    try {
      const result = await verifyLoginCodeAction({ identifier, code, next });
      if (result.ok) {
        router.replace(result.data.redirectTo);
        router.refresh();
        return;
      }
      setError(result.error);
      setFieldErrors(result.fieldErrors ?? {});
    } catch {
      setError("Something went wrong. Try again.");
    }
    setLoading(false);
  }

  if (!sent) {
    return (
      <form onSubmit={sendCode} noValidate className="space-y-4">
        <p className="text-center text-sm text-muted-foreground">We will email you a sign-in code.</p>
        <div>
          <Label htmlFor="identifier" required>
            Email or employee ID
          </Label>
          <Input
            id="identifier"
            name="identifier"
            autoComplete="username"
            autoFocus
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            aria-invalid={!!fieldErrors.identifier}
          />
          <FieldError message={fieldErrors.identifier} />
        </div>
        <ErrorBox message={error} />
        <Button type="submit" className="w-full" loading={loading}>
          Email me a code
        </Button>
        <SwitchLink
          onClick={() => {
            if (!identifier.trim()) {
              setFieldErrors({ identifier: "Enter your email or employee ID first." });
              return;
            }
            setError(null);
            setFieldErrors({});
            setHadCode(true);
            setSent(true);
          }}
        >
          I already have a code
        </SwitchLink>
        <SwitchLink onClick={onSwitch}>IT staff: sign in with a password</SwitchLink>
      </form>
    );
  }

  return (
    <form onSubmit={verify} noValidate className="space-y-4">
      <p className="text-center text-sm text-muted-foreground">
        {hadCode ? (
          <>
            Enter the code you got for <span className="font-medium text-foreground">{identifier}</span>.
          </>
        ) : (
          <>
            If <span className="font-medium text-foreground">{identifier}</span> has access, a 6-digit code is on its
            way. It works for 10 minutes.
          </>
        )}
      </p>
      <div>
        <Label htmlFor="code" required>
          Code
        </Label>
        <Input
          id="code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={8}
          autoFocus
          value={code}
          onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ""))}
          aria-invalid={!!fieldErrors.code}
          className="text-center text-lg tracking-[0.4em]"
        />
        <FieldError message={fieldErrors.code} />
        {resent ? <HelperText>A new code was sent. Only the newest code works.</HelperText> : null}
      </div>
      <ErrorBox message={error} />
      <Button type="submit" className="w-full" loading={loading}>
        Sign in
      </Button>
      <div className="flex items-center justify-between gap-3 text-sm">
        <button
          type="button"
          onClick={() => {
            setSent(false);
            setResent(false);
            setError(null);
          }}
          className="rounded text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Use a different email
        </button>
        <button
          type="button"
          onClick={() => void sendCode()}
          disabled={loading}
          className="rounded text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          Send a new code
        </button>
      </div>
    </form>
  );
}

function PasswordForm({ next, onSwitch }: { next?: string; onSwitch: () => void }) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setLoading(true);
    try {
      const result = await loginAction({ username, password, next });
      if (result.ok) {
        router.replace(result.data.redirectTo);
        router.refresh();
      } else {
        setError(result.error);
        setFieldErrors(result.fieldErrors ?? {});
        setLoading(false);
      }
    } catch {
      setError("An unexpected error occurred. Please try again.");
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      <div className="space-y-4">
        <div>
          <Label htmlFor="username" required>
            Username
          </Label>
          <Input
            id="username"
            name="username"
            autoComplete="username"
            autoFocus
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            aria-invalid={!!fieldErrors.username}
          />
          <FieldError message={fieldErrors.username} />
        </div>
        <div>
          <Label htmlFor="password" required>
            Password
          </Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={!!fieldErrors.password}
          />
          <FieldError message={fieldErrors.password} />
        </div>
        <ErrorBox message={error} />
        <Button type="submit" className="w-full" loading={loading}>
          Sign in
        </Button>
        <SwitchLink onClick={onSwitch}>Sign in with an email code instead</SwitchLink>
      </div>
    </form>
  );
}
