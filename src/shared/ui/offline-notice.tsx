"use client";

import { useSyncExternalStore } from "react";
import { WifiOff } from "lucide-react";

function subscribe(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Says so while the connection is gone, on every page, and goes once it is back. */
export function OfflineNotice() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-4 z-[250] flex justify-center px-4">
      {online ? null : (
        <p className="flex items-center gap-2 rounded-full border border-warning/40 bg-popover px-4 py-2 text-sm font-medium shadow-pop">
          <WifiOff className="h-4 w-4 shrink-0 text-warning" aria-hidden />
          You are offline. Nothing is saved until the connection is back.
        </p>
      )}
    </div>
  );
}
