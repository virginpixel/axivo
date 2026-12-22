import zlib from "node:zlib";
import { db } from "@/shared/db";
import { storage } from "@/shared/storage/storage";
import { ValidationError } from "@/shared/errors";
import { COMPANY_LOGO_MAX_BYTES, companyLogoUrl } from "@/shared/company-logo";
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

/** A PNG or JPG's size in pixels, read from its header. */
export function imageSize(content: Buffer): { width: number; height: number } | null {
  if (content.subarray(0, 8).equals(PNG_SIGNATURE) && content.length >= 24) {
    return { width: content.readUInt32BE(16), height: content.readUInt32BE(20) };
  }
  if (content[0] !== 0xff || content[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < content.length) {
    if (content[offset] !== 0xff) return null;
    const marker = content[offset + 1]!;
    // The frame header; C4, C8 and CC are tables that share its range.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: content.readUInt16BE(offset + 7), height: content.readUInt16BE(offset + 5) };
    }
    offset += 2 + content.readUInt16BE(offset + 2);
  }
  return null;
}

/** The room a logo gets in an email: wide ones fill it, tall ones stay short. */
const EMAIL_LOGO_BOX = { width: 180, height: 80 };

/**
 * How a company is shown at the top of an email about it, or null while no
 * company has a logo and the brand logo still stands for everyone.
 */
export async function emailLogo(
  companyId: string,
): Promise<{ name: string; path: string | null; size: { width: number; height: number } | null } | null> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { id: true, name: true, logoPath: true } });
  if (!company) return null;
  if (!company.logoPath) return (await companyLogosInUse()) ? { name: company.name, path: null, size: null } : null;
  const content = await storage.read(company.logoPath).catch(() => null);
  if (!content) return { name: company.name, path: null, size: null };
  // Outlook takes no maximum height, so the size is worked out beforehand.
  const size = imageSize(content);
  const scale = size ? Math.min(1, EMAIL_LOGO_BOX.width / size.width, EMAIL_LOGO_BOX.height / size.height) : 0;
  return {
    name: company.name,
    path: companyLogoUrl(company),
    size:
      size && scale > 0 && Number.isFinite(scale)
        ? { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }
        : null,
  };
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
