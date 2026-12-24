"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/shared/ui/button";

/**
 * When a page of the console fails to load (the database is unreachable, a
 * query times out), this takes the page's place inside the shell: the sidebar
 * and header stay, so the reader is still in Axivo and can go elsewhere.
 * It says what happened in plain words, offers to try again, and gives the
 * reference the server log carries, so IT can find the cause.
 */
export default function PortalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  if (error.digest === "not-permitted") {
    return (
      <div className="mx-auto max-w-lg py-16">
        <h1 className="font-display text-3xl">You don&apos;t have access to this page</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          Your role does not include it. Ask a System Administrator if you need it.
        </p>
        <Link href="/dashboard" className="mt-6 inline-block text-sm font-medium text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
          Go to the dashboard
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg py-16">
      <h1 className="font-display text-3xl">This page did not load</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Something went wrong on the server. Try again. If it keeps failing, the server log has details under the reference below.
      </p>
      {error.digest ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Reference for the server log: <span className="font-mono">{error.digest}</span>
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        {/* Loads the page again: the reset React offers only redraws the answer that failed. */}
        <Button onClick={() => window.location.reload()}>Try again</Button>
        <Link href="/dashboard" className="text-sm font-medium text-link underline decoration-link/40 underline-offset-4 hover:decoration-link">
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}
