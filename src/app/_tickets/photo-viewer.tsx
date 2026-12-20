"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, ChevronRight, ExternalLink, RotateCcw, X, ZoomIn, ZoomOut } from "lucide-react";

export interface ViewerPhoto {
  id: string;
  fileName: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 5;
const STEP = 0.5;

const photoUrl = (id: string) => `/api/tickets/attachments/${id}`;

/**
 * Thumbnails for one history entry. They open a viewer over the page that steps
 * through every picture on the ticket, with zoom (buttons, wheel or double-click)
 * and drag to move around a zoomed picture. Arrow keys step, Escape closes.
 */
export function PhotoThumbs({ photos, all }: { photos: ViewerPhoto[]; all: ViewerPhoto[] }) {
  const [index, setIndex] = useState<number | null>(null);
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-2">
        {photos.map((photo) => (
          <button
            key={photo.id}
            type="button"
            onClick={() => setIndex(Math.max(0, all.findIndex((item) => item.id === photo.id)))}
            className="block h-20 w-20 overflow-hidden rounded-md border bg-muted transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`View ${photo.fileName}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photoUrl(photo.id)} alt="" loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {index !== null ? <PhotoViewer photos={all} start={index} onClose={() => setIndex(null)} /> : null}
    </>
  );
}

function PhotoViewer({ photos, start, onClose }: { photos: ViewerPhoto[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const photo = photos[index]!;
  const many = photos.length > 1;

  const reset = useCallback(() => {
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const go = useCallback(
    (step: number) => {
      setIndex((current) => (current + step + photos.length) % photos.length);
      reset();
    },
    [photos.length, reset],
  );

  const zoomBy = useCallback((delta: number) => {
    setZoom((current) => {
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current + delta));
      if (next === MIN_ZOOM) setOffset({ x: 0, y: 0 });
      return next;
    });
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "ArrowLeft" && many) go(-1);
      else if (event.key === "ArrowRight" && many) go(1);
      else if (event.key === "+" || event.key === "=") zoomBy(STEP);
      else if (event.key === "-") zoomBy(-STEP);
      else if (event.key === "0") reset();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, zoomBy, reset, many]);

  const control =
    "inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40";

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/95 backdrop-blur-sm" />
        <DialogPrimitive.Content
          className="fixed inset-0 z-50 flex flex-col text-white focus:outline-none"
          aria-describedby={undefined}
        >
          <div className="flex items-center gap-3 px-4 py-3">
            <DialogPrimitive.Title className="min-w-0 flex-1 truncate text-sm font-medium">
              {photo.fileName}
              {many ? <span className="ml-2 text-white/60">{index + 1} of {photos.length}</span> : null}
            </DialogPrimitive.Title>
            <button type="button" className={control} onClick={() => zoomBy(-STEP)} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
              <ZoomOut className="h-5 w-5" aria-hidden />
            </button>
            <span className="w-12 text-center text-xs tabular-nums text-white/70">{Math.round(zoom * 100)}%</span>
            <button type="button" className={control} onClick={() => zoomBy(STEP)} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
              <ZoomIn className="h-5 w-5" aria-hidden />
            </button>
            <button type="button" className={control} onClick={reset} disabled={zoom === 1} aria-label="Reset zoom">
              <RotateCcw className="h-4 w-4" aria-hidden />
            </button>
            <a href={photoUrl(photo.id)} target="_blank" rel="noreferrer" className={control} aria-label="Open the original">
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
            <DialogPrimitive.Close className={control} aria-label="Close">
              <X className="h-5 w-5" aria-hidden />
            </DialogPrimitive.Close>
          </div>

          <div
            className={`relative flex-1 touch-none select-none overflow-hidden ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
            onWheel={(event) => zoomBy(event.deltaY < 0 ? STEP / 2 : -STEP / 2)}
            onDoubleClick={() => (zoom > 1 ? reset() : setZoom(2.5))}
            onPointerDown={(event) => {
              if (zoom <= 1) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = { x: event.clientX, y: event.clientY, startX: offset.x, startY: offset.y };
            }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              setOffset({
                x: drag.current.startX + (event.clientX - drag.current.x) / zoom,
                y: drag.current.startY + (event.clientY - drag.current.y) / zoom,
              });
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={photo.id}
              src={photoUrl(photo.id)}
              alt={photo.fileName}
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain p-4 transition-transform duration-100"
              style={{ transform: `scale(${zoom}) translate(${offset.x}px, ${offset.y}px)` }}
            />
            {many ? (
              <>
                <button
                  type="button"
                  className={`${control} absolute left-4 top-1/2 h-12 w-12 -translate-y-1/2`}
                  onClick={() => go(-1)}
                  onDoubleClick={(event) => event.stopPropagation()}
                  aria-label="Previous picture"
                >
                  <ChevronLeft className="h-6 w-6" aria-hidden />
                </button>
                <button
                  type="button"
                  className={`${control} absolute right-4 top-1/2 h-12 w-12 -translate-y-1/2`}
                  onClick={() => go(1)}
                  onDoubleClick={(event) => event.stopPropagation()}
                  aria-label="Next picture"
                >
                  <ChevronRight className="h-6 w-6" aria-hidden />
                </button>
              </>
            ) : null}
          </div>

          {many ? (
            <div className="flex justify-center gap-2 overflow-x-auto px-4 py-3">
              {photos.map((item, itemIndex) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setIndex(itemIndex);
                    reset();
                  }}
                  className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border-2 ${
                    itemIndex === index ? "border-white" : "border-transparent opacity-60 hover:opacity-100"
                  }`}
                  aria-label={`Show ${item.fileName}`}
                  aria-current={itemIndex === index}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(item.id)} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
