import zlib from "node:zlib";
import { db } from "@/shared/db";
import { storage } from "@/shared/storage/storage";
import { ValidationError } from "@/shared/errors";
import { COMPANY_LOGO_MAX_BYTES } from "@/shared/company-logo";
import { getSetting, SETTING_KEYS } from "@/shared/settings/settings";

/** Company logos: checking an upload, and finding the one a document needs. */

export interface HeaderLogos {
  left?: Buffer;
  center?: Buffer;
  right?: Buffer;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** Decoded pixels allowed: about 4000 x 4000 with transparency. */
const MAX_PNG_PIXEL_BYTES = 64 * 1024 * 1024;

/**
 * Whether a PNG can really be decoded. The PDF library unpacks the pixels in a
 * callback nothing can catch, so a damaged file has to be stopped here.
 */
function pngDecodes(content: Buffer): boolean {
  const pixels: Buffer[] = [];
  let offset = PNG_SIGNATURE.length;
  while (offset + 12 <= content.length) {
    const length = content.readUInt32BE(offset);
    const type = content.toString("latin1", offset + 4, offset + 8);
    if (offset + 12 + length > content.length) return false;
    if (type === "IDAT") pixels.push(content.subarray(offset + 8, offset + 8 + length));
    if (type === "IEND") {
      try {
        return zlib.inflateSync(Buffer.concat(pixels), { maxOutputLength: MAX_PNG_PIXEL_BYTES }).length > 0;
      } catch {
        return false;
      }
    }
    offset += 12 + length;
  }
  return false;
}

/** The logo's type read from the file itself, since a name can say anything. */
export function logoExtension(content: Buffer): "png" | "jpg" | null {
  if (content.subarray(0, 8).equals(PNG_SIGNATURE)) return pngDecodes(content) ? "png" : null;
  if (content[0] === 0xff && content[1] === 0xd8 && content[2] === 0xff) return "jpg";
  return null;
}

/** Check an uploaded logo and store it. Returns the storage key. */
export async function storeCompanyLogo(file: File): Promise<string> {
  if (file.size > COMPANY_LOGO_MAX_BYTES) {
    throw new ValidationError(undefined, { logo: "The logo must be 2 MB or smaller." });
  }
  const content = Buffer.from(await file.arrayBuffer());
  const extension = logoExtension(content);
  if (!extension) {
    throw new ValidationError(undefined, { logo: "The logo must be a working PNG or JPG image." });
  }
  return (await storage.save(content, extension, "company-logos")).storageKey;
}

/** Whether any company has its own logo yet. */
export async function companyLogosInUse(): Promise<boolean> {
  return (await db.company.count({ where: { logoPath: { not: null }, deletedAt: null } })) > 0;
}

/**
 * The logo at the top of a document for one company. Until the first company
 * logo is uploaded, the three logos that used to be set for everyone still
 * show, so updating Axivo does not leave documents without any.
 */
export async function headerLogos(
  companyId: string,
  earlier: typeof SETTING_KEYS.GENERATED_LOGOS | typeof SETTING_KEYS.REQUEST_FORM_LOGOS = SETTING_KEYS.GENERATED_LOGOS,
): Promise<HeaderLogos | null> {
  const read = (key: string | undefined | null) =>
    key ? storage.read(key).catch(() => undefined) : Promise.resolve(undefined);

  const company = await db.company.findUnique({ where: { id: companyId }, select: { logoPath: true } });
  const own = await read(company?.logoPath);
  if (own) return { center: own };
  if (await companyLogosInUse()) return null;

  const set = await getSetting<Record<string, { storageKey: string } | null>>(earlier);
  const [left, center, right] = await Promise.all([
    read(set.left?.storageKey),
    read(set.center?.storageKey),
    read(set.right?.storageKey),
  ]);
  return left || center || right ? { left, center, right } : null;
}
