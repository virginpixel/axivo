"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/shared/utils";

/**
 * The box around a table. While every column fits, the box is not a scroller,
 * so the header can stay in view as the page scrolls. When the columns do not
 * fit, the box scrolls sideways instead.
 */
export function TableFrame({ pinLast, children }: { pinLast?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fits, setFits] = useState(false);

  useLayoutEffect(() => {
    const box = ref.current;
    const table = box?.querySelector("table");
    if (!box || !table) return;
    const measure = () => setFits(table.offsetWidth <= box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={cn(
        "relative w-full rounded-2xl border bg-card",
        fits ? "overflow-clip" : "overflow-x-auto",
        pinLast && !fits && "pin-last",
      )}
    >
      {children}
    </div>
  );
}
