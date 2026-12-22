import type { ReactNode } from "react";

/** Shared layout for secure email action pages. */
export function ActionShell({
  title,
  subtitle,
  children,
  /** Roomier column for pages carrying a multi-column table (e.g. handover). */
  wide,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <main className="min-h-screen bg-background py-8">
      <div className={`mx-auto w-full px-4 ${wide ? "max-w-4xl" : "max-w-2xl"}`}>
        <div className="mb-6 text-center">
          <p className="label-caps text-link">Axivo</p>
          <h1 className="mt-1.5 text-3xl font-semibold">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {children}
      </div>
    </main>
  );
}

/** Friendly page for expired/invalid links (SDS Doc 05 Ch8). */
export function InvalidTokenNotice({ reason, flow }: { reason: string; flow: string }) {
  const message =
    reason === "expired"
      ? "This secure link has expired."
      : reason === "consumed"
        ? "This secure link has already been used."
        : reason === "revoked"
          ? "This secure link is no longer valid because the related record has moved on."
          : "This secure link is invalid.";
  return (
    <ActionShell title="Link not available">
      <div className="rounded-xl border bg-card p-8 text-center">
        <p className="text-sm">{message}</p>
        <p className="mt-3 text-sm text-muted-foreground">
          {flow === "credentials"
            ? "Contact your IT department to resend your credentials."
            : flow === "correction"
              ? "If it still needs a correction, sign in to Axivo and open it under My requests, or contact your IT department."
            : "If you still need to act on this, contact your IT department and ask them to resend the notification."}
        </p>
      </div>
    </ActionShell>
  );
}
