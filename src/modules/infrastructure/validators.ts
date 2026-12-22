import { z } from "zod";
import { uuidSchema, requiredText, optionalText, nullableUuid } from "@/shared/validation/common";
import { normalizePorts } from "./ports";

/**
 * Infrastructure register and credential vault validation (SDS Doc 24).
 * Client-safe: no server imports, so dialogs can share the constants.
 */

export const DEVICE_KINDS = ["NETWORK", "SERVER"] as const;
export const DEVICE_STATUSES = ["ACTIVE", "STANDBY", "DECOMMISSIONED"] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export const KIND_LABELS: Record<DeviceKind, string> = {
  NETWORK: "Network device",
  SERVER: "Server / host",
};

/** Where each register lives, so links and revalidation agree. */
export const KIND_PATHS: Record<DeviceKind, string> = {
  NETWORK: "/infrastructure/network",
  SERVER: "/infrastructure/servers",
};

/** Suggestions for the purpose of a login on a device; free text is allowed. */
export const CREDENTIAL_PURPOSES = ["SSH", "Web UI", "Console", "Enable", "OS admin", "iLO / iDRAC", "Login"] as const;

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+(%\w+)?$/i;

/** IPv4 dotted quad, or a plausible IPv6 address (hex groups and colons). */
export function isIpAddress(value: string): boolean {
  if (IPV4.test(value)) return true;
  if (!value.includes(":") || !IPV6.test(value) || value.includes(":::")) return false;
  const address = value.split("%")[0]!;
  const halves = address.split("::");
  if (halves.length > 2) return false;
  const groups = (part: string) => (part === "" ? [] : part.split(":"));
  const parts = halves.flatMap(groups);
  if (!parts.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return false;
  // Without "::" all eight groups are written out; with it, fewer stand in.
  return halves.length === 2 ? parts.length <= 7 : parts.length === 8;
}

/** An optional IP address that clears the column when emptied. */
export const nullableIp = () =>
  z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : null;
    })
    .refine((value) => value === null || isIpAddress(value), { message: "Enter a valid IP address, e.g. 10.100.200.10." });

export const ASSET_MODES = ["keep", "none", "create", "link"] as const;
export type AssetMode = (typeof ASSET_MODES)[number];

export const deviceSchema = z
  .object({
    companyId: uuidSchema,
    typeId: uuidSchema,
    name: requiredText("Name"),
    hostname: optionalText(255),
    ipAddress: nullableIp(),
    locationId: nullableUuid(),
    manufacturerId: nullableUuid(),
    model: optionalText(200),
    serialNumber: optionalText(200),
    operatingSystem: optionalText(200),
    version: optionalText(100),
    domain: optionalText(255),
    purpose: optionalText(500),
    status: z.enum(DEVICE_STATUSES).default("ACTIVE"),
    hostDeviceId: nullableUuid(),
    notes: optionalText(),
    /** Applications that run on a server. Ignored for network devices. */
    applicationIds: z.array(uuidSchema).max(200).default([]),
    /**
     * The asset record for this box: leave as it is, create one, link one by
     * its tag or serial number, or have none.
     */
    assetMode: z.enum(ASSET_MODES).default("keep"),
    assetCategoryId: nullableUuid(),
    /** Asset tag for a new asset, or the tag / serial / name to find one to link. */
    assetLookup: optionalText(200),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.assetMode === "create" && !value.assetCategoryId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["assetCategoryId"], message: "Choose the asset category." });
    }
    if (value.assetMode === "link" && !value.assetLookup) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["assetLookup"], message: "Enter the asset tag or serial number." });
    }
  });

export const deviceTypeSchema = z
  .object({
    name: requiredText("Name", 100),
    kind: z.enum(DEVICE_KINDS),
  })
  .strict();

export const credentialSetSchema = z
  .object({
    /** Null shares the set with the companies in companyIds. */
    companyId: nullableUuid(),
    /** The companies a shared set serves; null means every company. */
    companyIds: z.array(uuidSchema).max(200).nullish(),
    name: requiredText("Name"),
    username: optionalText(255),
    /**
     * New password. On edit, empty or absent keeps the stored one: a password
     * is never sent to the browser, so the form cannot round-trip it.
     */
    password: z.string().max(1000, "Password is too long.").optional(),
    notes: optionalText(),
  })
  .strict()
  .superRefine((set, ctx) => {
    // An empty list must never be read as "every company".
    if (!set.companyId && set.companyIds && set.companyIds.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["companyIds"], message: "Pick at least one company." });
    }
  });

export const credentialLinkSchema = z
  .object({
    deviceId: uuidSchema,
    credentialSetId: uuidSchema,
    purpose: optionalText(100),
  })
  .strict();

/** A cable between two devices. Both ends may be one device, which records a loop. */
export const linkSchema = z
  .object({
    deviceAId: uuidSchema,
    portA: optionalText(100),
    deviceBId: uuidSchema,
    portB: optionalText(100),
    notes: optionalText(),
  })
  .strict();

/** Something a server offers: a Docker stack, a web app, a database. */
export const serviceSchema = z
  .object({
    deviceId: uuidSchema,
    name: requiredText("Name", 150),
    ports: optionalText(200),
    url: optionalText(500),
    notes: optionalText(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ports = normalizePorts(value.ports);
    if (!ports.ok) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["ports"], message: ports.error });
    if (value.url && !/^https?:\/\/[^\s]+$/i.test(value.url)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["url"], message: "Start the address with http:// or https://." });
    }
  })
  .transform((value) => {
    const ports = normalizePorts(value.ports);
    return { ...value, ports: ports.ok ? ports.value : null };
  });

export type ServiceInput = z.infer<typeof serviceSchema>;
export type DeviceInput = z.infer<typeof deviceSchema>;
export type DeviceTypeInput = z.infer<typeof deviceTypeSchema>;
export type CredentialSetInput = z.infer<typeof credentialSetSchema>;
export type CredentialLinkInput = z.infer<typeof credentialLinkSchema>;
export type LinkInput = z.infer<typeof linkSchema>;

export const assetLinkRunSchema = z
  .object({
    kind: z.enum(DEVICE_KINDS),
    /** Category for the assets that have to be created; none means link only. */
    categoryId: nullableUuid(),
  })
  .strict();

export const backupSettingsSchema = z
  .object({
    enabled: z.boolean(),
    hour: z.coerce.number().int().min(0).max(23),
  })
  .strict();

// ---------------------------------------------------------------------------
// IP & VLAN plan
// ---------------------------------------------------------------------------

export const IP_PLAN_STATUSES = ["ACTIVE", "RESERVED", "UNUSED"] as const;
export const IP_PLAN_STATUS_LABELS: Record<(typeof IP_PLAN_STATUSES)[number], string> = {
  ACTIVE: "Active",
  RESERVED: "Reserved",
  UNUSED: "Not in use",
};
export const IP_ADDRESS_STATUSES = ["USED", "RESERVED"] as const;

/** An optional IPv4 address that clears the column when emptied. */
const nullableIpv4 = () =>
  z
    .string()
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : null;
    })
    .refine((value) => value === null || IPV4.test(value), { message: "Enter an IPv4 address, e.g. 10.100.100.254." });

export const vlanSchema = z
  .object({
    companyId: uuidSchema,
    number: z.coerce.number({ invalid_type_error: "Enter the VLAN number." }).int().min(1, "VLANs run from 1 to 4094.").max(4094, "VLANs run from 1 to 4094."),
    name: requiredText("Name", 100),
    purpose: optionalText(300),
    status: z.enum(IP_PLAN_STATUSES).default("ACTIVE"),
    notes: optionalText(),
  })
  .strict();

export const subnetSchema = z
  .object({
    companyId: uuidSchema,
    /** "10.100.100.0/24" or "10.100.100.0 255.255.255.0". */
    cidr: requiredText("Subnet", 50),
    vlanId: nullableUuid(),
    gateway: nullableIpv4(),
    dhcpRelay: optionalText(200),
    locationId: nullableUuid(),
    purpose: optionalText(300),
    status: z.enum(IP_PLAN_STATUSES).default("ACTIVE"),
    notes: optionalText(),
  })
  .strict();

export const ipAddressSchema = z
  .object({
    companyId: uuidSchema,
    address: z.string().trim().refine((value) => IPV4.test(value), { message: "Enter an IPv4 address, e.g. 10.100.100.25." }),
    status: z.enum(IP_ADDRESS_STATUSES).default("USED"),
    hostname: optionalText(255),
    macAddress: optionalText(50),
    deviceId: nullableUuid(),
    description: optionalText(500),
  })
  .strict();

export type VlanInput = z.infer<typeof vlanSchema>;
export type SubnetInput = z.infer<typeof subnetSchema>;
export type IpAddressInput = z.infer<typeof ipAddressSchema>;
