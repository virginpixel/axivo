/**
 * The chrome every Axivo email is wrapped in (SDS Doc 14 Ch5).
 *
 * Deliberately free of database and server imports: the Notifications page
 * renders a preview with this exact function, so what an administrator sees
 * before saving a template is what the recipient receives. Previously the
 * preview showed the bare template body while delivery added a header and
 * footer nobody could see, which is how the two drifted apart.
 */

export interface EmailChrome {
  /** Absolute URL of the logo at the top, or null to show the name instead. */
  logoUrl: string | null;
  /** Shown size, worked out from the picture. Without it the logo is 140 wide. */
  logoSize?: { width: number; height: number } | null;
  /** Whose email it is, when that is a company: its name stands in for a logo. */
  companyName?: string | null;
  systemName: string;
  primaryColor: string;
}

/** Escape user-entered text before it goes into an email body. */
export function escapeHtmlText(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Markup Axivo wrote itself, to go into an email body as it is. */
export class SafeHtml {
  constructor(readonly html: string) {}
}

/**
 * An email body as a template literal. Whatever is filled in is escaped, so a
 * name or a note typed on a form can never add a link or a picture to an email
 * that people trust; only SafeHtml goes in as markup.
 */
export function html(strings: TemplateStringsArray, ...values: (string | number | SafeHtml | SafeHtml[])[]): SafeHtml {
  let out = strings[0]!;
  values.forEach((value, index) => {
    const parts = Array.isArray(value) ? value : [value];
    out += parts.map((part) => (part instanceof SafeHtml ? part.html : escapeHtmlText(String(part)))).join("");
    out += strings[index + 1]!;
  });
  return new SafeHtml(out);
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, "&quot;");
}

/**
 * A centred, pill-shaped call-to-action button for email bodies.
 *
 * "Bulletproof": Outlook on Windows renders mail with the Word engine, which
 * ignores display:inline-block + border-radius on links (the pill collapses to
 * a plain text link). So a VML rounded-rectangle is emitted inside an mso-only
 * conditional comment for Outlook, and the styled <a> for every other client.
 * The brand indigo is baked in because it is a fixed product constant.
 */
export function emailButton(url: string, label: string, color = "#3f53ca"): SafeHtml {
  const href = escapeHtmlAttribute(url);
  const text = escapeHtmlText(label);
  // VML needs an explicit pixel width; approximate from the label length.
  const width = Math.max(160, label.length * 9 + 56);
  return new SafeHtml(
    `<table role="presentation" border="0" cellpadding="0" cellspacing="0" align="center" style="margin:24px auto;"><tr><td align="center">` +
    `<!--[if mso]>` +
    `<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${href}" style="height:44px;v-text-anchor:middle;width:${width}px;" arcsize="50%" stroke="f" fillcolor="${color}">` +
    `<w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:14px;font-weight:bold;">${text}</center>` +
    `</v:roundrect>` +
    `<![endif]-->` +
    `<!--[if !mso]><!-->` +
    `<a href="${href}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-weight:bold;font-size:14px;line-height:44px;padding:0 30px;border-radius:999px;">${text}</a>` +
    `<!--<![endif]-->` +
    `</td></tr></table>`
  );
}

/**
 * Wrap a rendered template body in the email chrome. The logo sits
 * centred above the greeting rather than inside a coloured bar carrying the
 * product name: a recipient should see the organisation writing to them, not
 * the software that sent it. The brand colour survives as a thin top rule.
 */
export function wrapEmail(subject: string, bodyHtml: string, chrome: EmailChrome): string {
  const sender = chrome.companyName ?? chrome.systemName;
  const size = chrome.logoSize;
  const header = chrome.logoUrl
    ? // Word (Outlook on Windows) ignores max-width/max-height, so a width
      // attribute is set explicitly or the logo renders at its native size.
      `<img src="${escapeHtmlAttribute(chrome.logoUrl)}" alt="${escapeHtmlAttribute(sender)}" ${
        size
          ? `width="${size.width}" height="${size.height}" style="width:${size.width}px;height:${size.height}px;display:inline-block;"`
          : `width="140" style="width:140px;max-width:140px;height:auto;display:inline-block;"`
      } />`
    : `<span style="font-size:18px;font-weight:bold;color:${escapeHtmlAttribute(chrome.primaryColor)};">${escapeHtmlText(sender)}</span>`;

  return `<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="x-apple-disable-message-reformatting" />
<meta name="color-scheme" content="light dark" />
<meta name="supported-color-schemes" content="light dark" />
</head>
<body style="margin:0;padding:0;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 0;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
        <tr><td style="border-top:3px solid ${escapeHtmlAttribute(chrome.primaryColor)};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:28px 32px 4px 32px;">${header}</td></tr>
        <tr><td style="padding:16px 32px 32px 32px;color:#1f2937;font-size:14px;line-height:1.6;">
          ${bodyHtml}
        </td></tr>
        <tr><td style="padding:16px 32px;background:#f9fafb;color:#6b7280;font-size:11px;">
          This is an automated message from ${escapeHtmlText(chrome.systemName)} regarding "${escapeHtmlText(subject)}". Please do not reply to this email.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
