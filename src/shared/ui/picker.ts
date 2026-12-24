"use client";

import { useEffect, useLayoutEffect, useState } from "react";

/** What the search pickers (Combobox and MultiSelect) share. */

/** True on phone-width viewports, where the full-screen sheet is used. */
export function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const update = () => setMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return mobile;
}

/** Scroll the list along with the highlight as the arrow keys move it. */
export function useKeepOptionInView(open: boolean, id: string, byPointer: React.RefObject<boolean>) {
  useLayoutEffect(() => {
    if (open && !byPointer.current) document.getElementById(id)?.scrollIntoView({ block: "nearest" });
  }, [open, id, byPointer]);
}
