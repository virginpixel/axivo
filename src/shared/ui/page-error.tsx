"use client";

import { useEffect } from "react";
import { Button } from "@/shared/ui/button";

/**
 * Shown in place of a staff, request form or email-link page that failed to
 * load. Plain words for people outside IT, and the reference IT needs.
 */
export function PageError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-lg px-4 py-16 text-center">
      <h1 className="text-3xl">This page did not load</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        Check your connection and try again. If it keeps happening, tell your IT department.
      </p>
      {error.digest ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Reference for IT: <span className="font-mono">{error.digest}</span>
        </p>
      ) : null}
      {/* Loads the page again: the reset React offers only redraws the answer that failed. */}
      <Button className="mt-6" onClick={() => window.location.reload()}>
        Try again
      </Button>
    </div>
  );
}
