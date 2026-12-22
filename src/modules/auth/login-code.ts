import "server-only";
import crypto from "node:crypto";
import { db } from "@/shared/db";
import { sha256, safeEqual } from "@/shared/crypto/encryption";
import { sendEmail } from "@/shared/email/mailer";
import { wrapEmail, escapeHtmlText as escape } from "@/shared/email/template";
import { getEmailChrome } from "@/modules/notifications/service";
import { recordAudit } from "@/shared/audit/audit";
import { AuthenticationError, RateLimitedError } from "@/shared/errors";
import { SYSTEM_ROLE_KEYS } from "@/shared/auth/permissions";

/**
 * Email sign-in codes for Staff accounts (SDS Doc 26, Doc 00 §2).
 * Axivo makes and checks the code itself, so this is local authentication.
 * Only a hash is stored. The code is sent straight to SMTP rather than through
 * the notification queue, so it never sits in the notification history.
 */

export const CODE_TTL_MINUTES = 10;
export const CODE_MAX_ATTEMPTS = 5;
const CODES_PER_ACCOUNT = 3;
const CODES_PER_IP = 10;
const WINDOW_MS = 15 * 60_000;

function hashCode(systemUserId: string, code: string): string {
  return sha256(`${systemUserId}:${code}`);
}

export function newCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Staff accounts that can sign in with this email address or employee ID. */
export async function findStaffAccounts(identifier: string) {
  const value = identifier.trim();
  if (!value) return [];
  return db.systemUser.findMany({
    where: {
      deletedAt: null,
      isEnabled: true,
      systemRole: { key: SYSTEM_ROLE_KEYS.STAFF, isActive: true },
      person: {
        isActive: true,
        deletedAt: null,
        OR: [
          { email: { equals: value, mode: "insensitive" } },
          { employeeId: { equals: value, mode: "insensitive" } },
        ],
      },
    },
    include: { person: true },
  });
}

interface RequestContext {
  ip: string | null;
  userAgent: string | null;
}

/**
 * Send a code to every Staff account matching the identifier. The caller
 * always shows the same answer, so nobody can tell which addresses exist.
 */
export async function requestLoginCode(identifier: string, context: RequestContext): Promise<void> {
  const since = new Date(Date.now() - WINDOW_MS);
  if (context.ip) {
    const fromIp = await db.loginCode.count({ where: { ipAddress: context.ip, createdAt: { gte: since } } });
    if (fromIp >= CODES_PER_IP) {
      throw new RateLimitedError("Too many codes asked for. Wait 15 minutes and try again.");
    }
  }

  const accounts = await findStaffAccounts(identifier);
  for (const account of accounts) {
    const recent = await db.loginCode.count({
      where: { systemUserId: account.id, createdAt: { gte: since } },
    });
    // Over the limit: say nothing different, so the answer does not reveal
    // that the account exists.
    if (recent >= CODES_PER_ACCOUNT) continue;

    const code = newCode();
    const now = new Date();
    // Only the newest code works.
    await db.loginCode.updateMany({
      where: { systemUserId: account.id, consumedAt: null, expiresAt: { gt: now } },
      data: { expiresAt: now },
    });
    await db.loginCode.create({
      data: {
        systemUserId: account.id,
        codeHash: hashCode(account.id, code),
        expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60_000),
        ipAddress: context.ip,
      },
    });

    const audit = {
      actorUserId: account.id,
      actorPersonId: account.personId,
      actorLabel: account.username,
      companyId: account.person.companyId,
      ipAddress: context.ip,
      userAgent: context.userAgent,
    };
    try {
      const chrome = await getEmailChrome(account.person.companyId);
      const subject = `${code} is your ${chrome.systemName} sign-in code`;
      const body =
        `Dear ${escape(account.person.firstName)},<br/><br/>` +
        `Your sign-in code is:<br/><br/>` +
        `<span style="font-size:28px;font-weight:bold;letter-spacing:6px;">${code}</span><br/><br/>` +
        `It works once, for ${CODE_TTL_MINUTES} minutes. If you did not ask for it, you can ignore this email.`;
      await sendEmail({
        to: [{ email: account.person.email, name: `${account.person.firstName} ${account.person.lastName}` }],
        subject,
        html: wrapEmail(subject, body, chrome),
        text: `Your sign-in code is ${code}. It works once, for ${CODE_TTL_MINUTES} minutes.`,
      });
      await recordAudit(audit, {
        module: "security",
        eventType: "login_code.sent",
        action: "Sign-in code sent",
        targetType: "system_user",
        targetId: account.id,
        targetLabel: account.username,
      });
    } catch (error) {
      console.error("[axivo] Could not send a sign-in code:", error);
      await recordAudit(audit, {
        module: "security",
        eventType: "login_code.send_failed",
        action: "Sign-in code could not be sent",
        outcome: "FAILURE",
        targetType: "system_user",
        targetId: account.id,
        targetLabel: account.username,
      });
    }
  }
}

/** Check a code. Returns the account it belongs to, and uses the code up. */
export async function verifyLoginCode(identifier: string, code: string) {
  const accounts = await findStaffAccounts(identifier);
  const wrong = new AuthenticationError("That code is wrong or has expired. Ask for a new one.");
  if (accounts.length === 0) throw wrong;

  const now = new Date();
  const codes = await db.loginCode.findMany({
    where: {
      systemUserId: { in: accounts.map((account) => account.id) },
      consumedAt: null,
      expiresAt: { gt: now },
      attempts: { lt: CODE_MAX_ATTEMPTS },
    },
  });
  const cleaned = code.replace(/\s+/g, "");
  const match = codes.find((row) => safeEqual(hashCode(row.systemUserId, cleaned), row.codeHash));
  if (!match) {
    if (codes.length > 0) {
      await db.loginCode.updateMany({
        where: { id: { in: codes.map((row) => row.id) } },
        data: { attempts: { increment: 1 } },
      });
    }
    throw wrong;
  }

  // Single use, even if two tabs submit the same code at once.
  const used = await db.loginCode.updateMany({
    where: { id: match.id, consumedAt: null },
    data: { consumedAt: now },
  });
  if (used.count !== 1) throw wrong;
  return accounts.find((account) => account.id === match.systemUserId)!;
}
