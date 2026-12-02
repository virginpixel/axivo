"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Select } from "./input";

/**
 * A filter drop-down that changes one query parameter as soon as a choice is
 * made, with no Filter button. Other parameters stay; the page goes back to 1.
 */
export function QuerySelect({
  param,
  options,
  label,
  className,
  pageParam = "page",
}: {
  param: string;
  options: { value: string; label: string }[];
  label: string;
  className?: string;
  pageParam?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const value = searchParams.get(param) ?? "";
  return (
    <Select
      aria-label={label}
      value={value}
      className={className}
      onChange={(event) => {
        const next = new URLSearchParams(Array.from(searchParams.entries()));
        if (event.target.value) next.set(param, event.target.value);
        else next.delete(param);
        next.delete(pageParam);
        const query = next.toString();
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </Select>
  );
}
