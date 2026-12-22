/** Uploaded pictures: what a file really is, and how it is sent back. */

/** The type read from the file itself, since a name can say anything. */
export function sniffImage(bytes: Buffer): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 6 && ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString("ascii"))) return "image/gif";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

const looksLikeSvg = (bytes: Buffer) => /^\uFEFF?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(bytes.toString("utf8"));

const EXTENSIONS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/svg+xml": "svg" };

/** The extension to store an uploaded picture under, or null when it is not one we take. */
export function pictureExtension(bytes: Buffer, options: { svg?: boolean } = {}): string | null {
  const type = sniffImage(bytes) ?? (options.svg && looksLikeSvg(bytes) ? "image/svg+xml" : null);
  return type ? (EXTENSIONS[type] ?? null) : null;
}

const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };

/**
 * A stored picture as a response. An SVG is a document that can carry scripts,
 * so nothing in any picture may run or load, even when it is opened on its own.
 */
export function pictureResponse(content: Buffer, storageKey: string, cacheControl: string): Response {
  const extension = storageKey.split(".").pop()?.toLowerCase() ?? "";
  return new Response(new Uint8Array(content), {
    headers: {
      "Content-Type": MIME[extension] ?? "application/octet-stream",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": cacheControl,
    },
  });
}
