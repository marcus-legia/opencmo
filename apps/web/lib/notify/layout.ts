/**
 * The one look of every email Ferreto sends a founder (owner, 2026-12-01: "every email to a customer is designed").
 * The brand of the landing page and the paywall card: paper background, a white card, the brand orange for the one
 * button and the links, Geist when the mail client has it.
 *
 * Mail clients are not browsers, so this is built the old way on purpose: tables for layout, every style inline (Gmail
 * drops <style> in many views), a 600px column that shrinks on a phone, a button made of a table cell so Outlook draws
 * it, a PNG logo (no client shows SVG reliably), and a hidden preheader for the inbox preview. Light only: the color
 * scheme meta tells clients not to invert it into something unreadable.
 *
 * Every string a caller passes as `text` is escaped here; `html` parts are the caller's, built with the helpers below.
 */

export const EMAIL = {
  brand: "#d23d16",
  ink: "#2b2723",
  muted: "#69695d",
  paper: "#f3f3ee",
  card: "#ffffff",
  line: "#e3e1da",
  quote: "#faf8f3",
  font: "Geist, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  mono: "'Source Code Pro', ui-monospace, SFMono-Regular, Menlo, monospace",
  /** Always the production host: a mail client fetches it from anywhere, long after the email was sent. */
  logo: "https://ferreto.io/icon-192.png",
  site: "https://ferreto.io",
} as const;

/** The one HTML escaper of every email. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const esc = escapeHtml;

/** A link in the brand color, or another one (muted for the footer, ink for a quiet link). */
export function link(href: string, label: string, color: string = EMAIL.brand): string {
  return `<a href="${esc(href)}" style="color:${color};text-decoration:underline;text-underline-offset:2px">${esc(label)}</a>`;
}

/** A small uppercase heading that opens a section. */
export function sectionTitle(text: string): string {
  return `<p style="margin:28px 0 10px;font-family:${EMAIL.mono};font-size:11px;line-height:16px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${EMAIL.muted}">${esc(text)}</p>`;
}

/** A paragraph of body text. */
export function paragraph(html: string, opts: { muted?: boolean; margin?: string } = {}): string {
  return `<p style="margin:${opts.margin ?? "0 0 14px"};font-size:15px;line-height:24px;color:${opts.muted ? EMAIL.muted : EMAIL.ink}">${html}</p>`;
}

/** Someone's own words, set apart. */
export function quote(text: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 0"><tr><td style="background:${EMAIL.quote};border-left:3px solid ${EMAIL.brand};border-radius:0 8px 8px 0;padding:10px 14px;font-size:14px;line-height:22px;color:${EMAIL.ink}">“${esc(text)}”</td></tr></table>`;
}

/**
 * One item of a list (a person, a follow-up): a small meta line, the title as a link, and an optional quote. Items
 * are separated by a hairline.
 */
export function item(opts: { meta: string; title: string; href: string; quote?: string | null; note?: string | null; badge?: string | null; first?: boolean }): string {
  const badge = opts.badge
    ? ` <span style="display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;background:${EMAIL.brand};color:#ffffff;font-size:10px;line-height:16px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;vertical-align:1px">${esc(opts.badge)}</span>`
    : "";
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:${opts.first ? "0" : "14px"} 0 14px;${opts.first ? "" : `border-top:1px solid ${EMAIL.line};`}">` +
    `<p style="margin:0 0 4px;font-size:12px;line-height:18px;color:${EMAIL.muted}">${esc(opts.meta)}${badge}</p>` +
    `<p style="margin:0;font-size:15px;line-height:22px;font-weight:600"><a href="${esc(opts.href)}" style="color:${EMAIL.ink};text-decoration:none">${esc(opts.title)}</a></p>` +
    (opts.note ? `<p style="margin:4px 0 0;font-size:14px;line-height:21px;color:${EMAIL.muted}">${esc(opts.note)}</p>` : "") +
    (opts.quote ? quote(opts.quote) : "") +
    `</td></tr></table>`
  );
}

/** A row of numbers in boxes, two to four of them (the weekly report). */
export function stats(rows: readonly (readonly [string, number | string])[]): string {
  const width = Math.floor(100 / Math.max(1, rows.length));
  const cells = rows
    .map(
      ([label, n], i) =>
        `<td width="${width}%" valign="top" style="padding:0 ${i === rows.length - 1 ? 0 : 8}px 0 0">` +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:${EMAIL.paper};border-radius:10px;padding:12px 12px 10px">` +
        `<p style="margin:0;font-size:24px;line-height:30px;font-weight:700;color:${EMAIL.ink}">${esc(String(n))}</p>` +
        `<p style="margin:2px 0 0;font-size:12px;line-height:16px;color:${EMAIL.muted}">${esc(label)}</p>` +
        `</td></tr></table></td>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 4px"><tr>${cells}</tr></table>`;
}

/** The one button of an email: a table cell, so Outlook draws it too. */
export function button(href: string, label: string): string {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 4px"><tr>` +
    `<td align="center" bgcolor="${EMAIL.brand}" style="border-radius:10px;background:${EMAIL.brand}">` +
    `<a href="${esc(href)}" style="display:inline-block;padding:13px 22px;font-family:${EMAIL.font};font-size:15px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px">${esc(label)} →</a>` +
    `</td></tr></table>`
  );
}

export type EmailLayout = {
  /** The inbox preview line after the subject. */
  preview: string;
  /** A small label above the title ("Morning email", "Your week"). */
  eyebrow: string;
  title: string;
  /** A line under the title (the date). */
  subtitle?: string;
  /** The body, built with the helpers above. */
  body: string;
  /** Plain sentences of the footer, escaped here. */
  footer: readonly string[];
  /** The footer's links (settings, unsubscribe, support). */
  links: readonly { href: string; label: string }[];
};

/** The whole email document. */
export function emailLayout(e: EmailLayout): string {
  const footerLinks = e.links.map((l) => link(l.href, l.label, EMAIL.muted)).join(`<span style="color:${EMAIL.line}">&nbsp;&nbsp;·&nbsp;&nbsp;</span>`);
  return [
    `<!doctype html><html lang="en"><head><meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width,initial-scale=1">`,
    `<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light">`,
    `<title>${esc(e.title)}</title></head>`,
    `<body style="margin:0;padding:0;background:${EMAIL.paper};-webkit-text-size-adjust:100%">`,
    // The preheader, then filler so clients do not pull body text into the preview.
    `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all">${esc(e.preview)}${"&#8199;&#65279;&#847; ".repeat(40)}</div>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${EMAIL.paper}" style="background:${EMAIL.paper}"><tr><td align="center" style="padding:32px 12px">`,
    `<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;font-family:${EMAIL.font}">`,
    // Header: the logo and the name.
    `<tr><td style="padding:0 8px 18px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>`,
    `<td valign="middle"><a href="${EMAIL.site}" style="text-decoration:none"><img src="${EMAIL.logo}" width="32" height="32" alt="" style="display:block;border:0;border-radius:8px"></a></td>`,
    `<td valign="middle" style="padding-left:10px;font-family:${EMAIL.font};font-size:17px;line-height:20px;font-weight:700;color:${EMAIL.ink};letter-spacing:-.01em">Ferreto</td>`,
    `</tr></table></td></tr>`,
    // The card.
    `<tr><td bgcolor="${EMAIL.card}" style="background:${EMAIL.card};border:1px solid ${EMAIL.line};border-radius:16px;overflow:hidden">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="4" bgcolor="${EMAIL.brand}" style="height:4px;line-height:4px;font-size:0;background:${EMAIL.brand}">&nbsp;</td></tr></table>`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:28px 32px 32px">`,
    `<p style="margin:0 0 8px;font-family:${EMAIL.mono};font-size:11px;line-height:16px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:${EMAIL.brand}">${esc(e.eyebrow)}</p>`,
    `<h1 style="margin:0;font-family:${EMAIL.font};font-size:24px;line-height:31px;font-weight:700;letter-spacing:-.02em;color:${EMAIL.ink}">${esc(e.title)}</h1>`,
    e.subtitle ? `<p style="margin:6px 0 0;font-size:14px;line-height:20px;color:${EMAIL.muted}">${esc(e.subtitle)}</p>` : "",
    `<div style="height:20px;line-height:20px;font-size:0">&nbsp;</div>`,
    e.body,
    `</td></tr></table></td></tr>`,
    // Footer.
    `<tr><td style="padding:20px 8px 0;font-family:${EMAIL.font};font-size:12px;line-height:19px;color:${EMAIL.muted}">`,
    e.footer.map((line) => `<p style="margin:0 0 6px">${esc(line)}</p>`).join(""),
    footerLinks ? `<p style="margin:10px 0 0">${footerLinks}</p>` : "",
    `<p style="margin:14px 0 0;color:#9a988c">Ferreto · ferreto.io</p>`,
    `</td></tr>`,
    `</table></td></tr></table></body></html>`,
  ].join("");
}
