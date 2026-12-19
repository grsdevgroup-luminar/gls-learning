/** The one HTML shell every GRS Learning email renders inside — replaces what
 *  used to be six near-identical private methods on EmailService. Only
 *  `headline`/`bodyHtml`/`cta*` are admin-editable content; the chrome around
 *  them (header, footer, button styling) is fixed. */
export interface EmailLayoutInput {
  /** Already HTML-safe — Liquid's autoescape covers the templated path
   *  (EmailTemplatesService.compose); any other caller must escape its own
   *  raw input before passing it here, same as `bodyHtml`. */
  headline: string;
  /** Already-safe HTML (the caller is responsible for escaping/rendering). */
  bodyHtml: string;
  ctaLabel?: string;
  ctaHref?: string;
  /** Structural, non-editable content appended after `bodyHtml` — e.g. a
   *  credentials box that must always show the real account details
   *  regardless of what an admin writes in the template. */
  protectedHtml?: string;
  footerNote?: string;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Inbox preview text (the grey line under the subject). Without it, Gmail and
 *  Apple Mail preview the first visible text in the email — the "G" logo tile
 *  and "GRS Learning" header — so every email previewed as "G GRS Learning …".
 *  Built from the body's own text (already HTML-safe), then padded with
 *  invisible spacers so the client doesn't run on into the header text. */
function preheaderFrom(bodyHtml: string): string {
  const text = bodyHtml
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  return text + "&#847;&zwnj;&nbsp;".repeat(60);
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',Times,serif";
const BRAND = "#5b2bd6";

export function renderEmailLayout({
  headline,
  bodyHtml,
  ctaLabel,
  ctaHref,
  protectedHtml,
  footerNote,
}: EmailLayoutInput): string {
  // Solid bgcolor (not a gradient) so the button survives Outlook/Gmail.
  const cta =
    ctaLabel && ctaHref
      ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 4px"><tr>
          <td bgcolor="${BRAND}" style="border-radius:999px">
            <a href="${ctaHref}" style="display:inline-block;padding:15px 34px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;letter-spacing:0.01em">${escapeHtml(ctaLabel)}&nbsp;&nbsp;&rarr;</a>
          </td></tr></table>`
      : "";

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${headline}</title></head>
<body style="margin:0;padding:0;background:#f3f1ec;font-family:${FONT};-webkit-font-smoothing:antialiased">
  <div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f3f1ec">${preheaderFrom(bodyHtml)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#f3f1ec" style="background:#f3f1ec;padding:48px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
        <tr><td style="padding:0 8px 24px">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td bgcolor="${BRAND}" width="30" height="30" align="center" style="border-radius:8px;color:#ffffff;font-family:${SERIF};font-size:17px;font-weight:700;line-height:30px">G</td>
            <td style="padding-left:10px;font-family:${FONT};font-size:16px;font-weight:700;color:#1a1625;letter-spacing:-0.01em">GRS Learning</td>
          </tr></table>
        </td></tr>
        <tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:16px;border:1px solid #e7e3da;overflow:hidden">
          <div style="height:4px;line-height:4px;font-size:0;background:${BRAND}">&nbsp;</div>
          <div style="padding:44px 48px 40px">
            <h1 style="margin:0 0 20px;font-family:${SERIF};font-size:28px;line-height:1.25;font-weight:400;color:#1a1625;letter-spacing:-0.01em">${headline}</h1>
            <div style="color:#4a4658;font-size:15px;line-height:1.7">${bodyHtml}</div>
            ${protectedHtml ?? ""}
            ${cta}
            ${footerNote ? `<p style="margin:32px 0 0;padding-top:20px;border-top:1px solid #efece5;color:#8a8597;font-size:13px;line-height:1.6">${footerNote}</p>` : ""}
          </div>
        </td></tr>
        <tr><td align="center" style="padding:28px 24px 0">
          <p style="margin:0 0 6px;color:#8a8597;font-size:12px;line-height:1.6">You're receiving this because you have an account with GRS Learning.</p>
          <p style="margin:0;color:#b0abb9;font-size:12px">&copy; ${new Date().getFullYear()} GRS Learning &middot; All rights reserved</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Structural credential box for `org_admin_credentials` — never admin-editable,
 *  since it must always reflect the real generated account. */
export function credentialsBoxHtml(email: string, tempPassword: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f5ff;border:1px solid #e4dcfb;border-radius:12px;margin:24px 0 8px">
    <tr><td style="padding:20px 24px">
      <p style="margin:0 0 6px;color:#7a6fa0;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em">Email</p>
      <p style="margin:0 0 18px;color:#1a1625;font-size:15px;font-weight:600">${escapeHtml(email)}</p>
      <p style="margin:0 0 6px;color:#7a6fa0;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em">Temporary password</p>
      <p style="margin:0;color:#1a1625;font-size:17px;font-weight:700;letter-spacing:0.04em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace">${escapeHtml(tempPassword)}</p>
    </td></tr>
  </table>`;
}
