import { cn } from "@/shared/utils";

/**
 * A company's logo. Logos are usually dark artwork, so on the dark theme they
 * sit on a white plate and keep their own colours.
 */
export function CompanyLogo({ src, name, className }: { src: string; name: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name}
      className={cn("max-w-full object-contain dark:rounded-md dark:bg-white dark:p-1.5", className)}
    />
  );
}
