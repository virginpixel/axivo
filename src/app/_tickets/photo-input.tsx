"use client";

import { useEffect, useMemo, useRef } from "react";
import { ImagePlus, X } from "lucide-react";
import { TICKET_PHOTO_LIMIT, TICKET_PHOTO_MAX_MB } from "@/modules/tickets/labels";

/**
 * Picture picker for tickets. On a phone, "Add pictures" opens the camera or
 * the gallery. Shows thumbnails so the person can see what they are sending.
 */
export function PhotoInput({
  files,
  onChange,
  id = "photos",
}: {
  files: File[];
  onChange: (files: File[]) => void;
  id?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  function add(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, TICKET_PHOTO_LIMIT);
    onChange(next);
    if (inputRef.current) inputRef.current.value = "";
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {files.map((file, index) => (
          <div key={`${file.name}-${index}`} className="relative h-20 w-20 overflow-hidden rounded-md border bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previews[index]} alt={file.name} className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={() => onChange(files.filter((_, other) => other !== index))}
              className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Remove ${file.name}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
        {files.length < TICKET_PHOTO_LIMIT ? (
          <label
            htmlFor={id}
            className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed text-xs text-muted-foreground hover:border-primary/60 hover:text-foreground focus-within:ring-2 focus-within:ring-ring"
          >
            <ImagePlus className="h-5 w-5" aria-hidden />
            Add
            <input
              ref={inputRef}
              id={id}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              className="sr-only"
              onChange={(event) => add(event.target.files)}
            />
          </label>
        ) : null}
      </div>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Up to {TICKET_PHOTO_LIMIT} pictures, {TICKET_PHOTO_MAX_MB} MB each.
      </p>
    </div>
  );
}

/** Build the FormData a ticket action expects: a JSON payload plus pictures. */
export function ticketFormData(payload: unknown, files: File[]): FormData {
  const data = new FormData();
  data.set("payload", JSON.stringify(payload));
  for (const file of files) data.append("photos", file);
  return data;
}
