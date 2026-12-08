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
export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-lg py-16">
      <h1 className="font-display text-3xl">This page did not load</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Something went wrong on the server while this page was loading. Try again in a moment; if it
        keeps failing, the server log has the details under the reference below.
      </p>
      {error.digest ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Reference for the server log: <span className="font-mono">{error.digest}</span>
        </p>
      ) : null}
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button onClick={() => reset()}>Try again</Button>
        <Link href="/dashboard" className="text-sm font-medium text-link hover:underline">
          Go to the dashboard
        </Link>
      </div>
    </div>
  );
}
