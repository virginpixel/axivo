"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/**
 * The box around a table, which makes the columns fit. While they do, the box
 * is not a scroller, so the header can stay in view as the page scrolls. When
 * they do not, the cells close up a step at a time (see "table-frame" in
 * globals.css), and only when that is not enough does the box scroll sideways.
 *
 * The step is set on the element itself, not in state, so that measuring and
 * tightening happen together, before anything is painted.
 */
const STEPS = ["roomy", "tight", "tighter"] as const;

export function TableFrame({ pinLast, children }: { pinLast?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  const fit = () => {
    const box = ref.current;
    const table = box?.querySelector("table");
    // Nothing to measure while the box is hidden, in a closed tab for one.
    if (!box || !table || box.clientWidth === 0) return;
    for (const step of STEPS) {
      box.dataset.fit = step;
      if (table.offsetWidth <= box.clientWidth) return;
    }
    box.dataset.fit = "scroll";
  };

  // New rows can be wider or narrower than the ones before.
  useLayoutEffect(fit);

  useEffect(() => {
    const box = ref.current;
    const table = box?.querySelector("table");
    if (!box || !table) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(box);
    observer.observe(table);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={ref} data-pin-last={pinLast || undefined} className="table-frame relative w-full rounded-2xl border bg-card">
      {children}
    </div>
  );
}
