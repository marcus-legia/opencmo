/**
 * The one look of every email Ferreto sends a founder (owner, 2026-12-01: "every email to a customer is designed").
 * The look of the landing page and the Feed (2026-12-26): paper background, a white card, the ferret and the name on
 * top, a business's letter tile beside its name. Orange is the Email agent's own work (answer, read, send); every other
 * button and every link is blue, as in the app.
 *
 * Mail clients are not browsers, so this is built the old way on purpose: tables for layout, every style inline (Gmail
 * drops <style> in many views), a 600px column that shrinks on a phone, a button made of a table cell so Outlook draws
 * it, a GIF logo that moves for five seconds and rests (no client shows SVG reliably), and a hidden preheader for the inbox preview. Light only: the color
 * scheme meta tells clients not to invert it into something unreadable.
 *
 * Every string a caller passes as `text` is escaped here; `html` parts are the caller's, built with the helpers below.
 */

export const EMAIL = {
  /** The Email agent's button. */
  brand: "#d63d11",
  /** Links, and every other button. */
  blue: "#2557d6",
  ink: "#2b2723",
  muted: "#5f5f54",
  paper: "#f3f3ee",
  card: "#ffffff",
  line: "#e3e1da",
  /** Behind someone's own words. */
  quote: "#fdf0eb",
  font: "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
  /** Always the production host: a mail client fetches it from anywhere, long after the email was sent. */
  logo: "https://ferreto.io/email/logo.gif",
  /** The same picture, still: for a reader who asked their device for less motion (Apple Mail; Gmail drops the tag). */
  logoStill: "https://ferreto.io/email/logo.png",
  site: "https://ferreto.io",
} as const;

/** The one HTML escaper of every email. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

const esc = escapeHtml;

const TABLE = `<table role="presentation" cellpadding="0" cellspacing="0" border="0"`;

/** A link, blue unless told otherwise (muted for the footer, ink for a quiet one). */
export function link(href: string, label: string, color: string = EMAIL.blue, nowrap = false): string {
  return `<a href="${esc(href)}" style="color:${color};text-decoration:underline;text-underline-offset:2px${nowrap ? ";white-space:nowrap" : ""}">${esc(label)}</a>`;
}

/** The heading that opens a section. */
export function sectionTitle(text: string): string {
  return `<h2 style="margin:32px 0 12px;font-family:${EMAIL.font};font-size:16px;line-height:22px;font-weight:700;letter-spacing:-.01em;color:${EMAIL.ink}">${esc(text)}</h2>`;
}

/** A paragraph of body text. */
export function paragraph(html: string, opts: { muted?: boolean; margin?: string } = {}): string {
  return `<p style="margin:${opts.margin ?? "0 0 14px"};font-size:16px;line-height:25px;color:${opts.muted ? EMAIL.muted : EMAIL.ink}">${html}</p>`;
}

/** The letter tiles of the app (`components/today/company-logo.tsx`): the same name gets the same colour there and here. */
const TILE_COLORS = ["#3b4cca", "#b45309", "#0e7490", "#be185d", "#15803d", "#6b5b3e", "#7c3aed", "#b4402f"];

function tile(name: string, size = 36): string {
  let n = 0;
  for (const ch of name) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const color = TILE_COLORS[n % TILE_COLORS.length]!;
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
  return `${TABLE}><tr><td width="${size}" height="${size}" align="center" valign="middle" bgcolor="${color}" style="width:${size}px;height:${size}px;background:${color};border-radius:10px;font-size:${Math.round(size * 0.45)}px;line-height:${size}px;font-weight:700;color:#ffffff">${esc(letter)}</td></tr></table>`;
}

/** Someone who wrote back: who, their own words, and the button that answers them. The first thing in any email it is in. */
export function replyPanel(opts: { name: string; person: string | null; meta?: string | null; words: string | null; action?: { href: string; label: string } }): string {
  return (
    `${TABLE} width="100%" style="margin:0 0 12px"><tr><td bgcolor="${EMAIL.quote}" style="background:${EMAIL.quote};border-radius:14px;padding:20px">` +
    `${TABLE} width="100%"><tr><td width="48" valign="top">${tile(opts.name)}</td><td valign="middle">` +
    `<p style="margin:0;font-size:15px;line-height:20px;font-weight:700;color:${EMAIL.ink}">${esc(opts.person ?? opts.name)}</p>` +
    `<p style="margin:0;font-size:13px;line-height:18px;color:${EMAIL.muted};word-break:break-word">${esc([opts.person ? opts.name : null, opts.meta].filter(Boolean).join(" · "))}</p>` +
    `</td></tr></table>` +
    (opts.words ? `<p style="margin:16px 0 0;font-size:17px;line-height:27px;color:${EMAIL.ink}">“${esc(opts.words).replace(/\n{2,}/g, "<br><br>").replace(/\n/g, "<br>")}”</p>` : "") +
    (opts.action ? button(opts.action.href, opts.action.label, { margin: "18px 0 0" }) : "") +
    `</td></tr></table>`
  );
}

/**
 * One item of a list (a business, a post, a step), its title a link: a tile with the letter of `tile`, or with the text
 * of `mark` (a step's number). Items are separated by a hairline.
 */
export function item(opts: { title: string; href?: string; note?: string | null; tile?: string; mark?: string; first?: boolean }): string {
  const title = opts.href ? `<a href="${esc(opts.href)}" style="color:${EMAIL.ink};text-decoration:none">${esc(opts.title)}</a>` : esc(opts.title);
  const side = opts.mark
    ? `${TABLE}><tr><td width="28" height="28" align="center" valign="middle" bgcolor="${EMAIL.paper}" style="width:28px;height:28px;background:${EMAIL.paper};border-radius:14px;font-size:14px;line-height:28px;font-weight:700;color:${EMAIL.ink}">${esc(opts.mark)}</td></tr></table>`
    : opts.tile
      ? tile(opts.tile)
      : null;
  return (
    `${TABLE} width="100%"><tr>` +
    (side ? `<td width="${opts.mark ? 42 : 50}" valign="top" style="padding:${opts.first ? 0 : 14}px 0 14px;${opts.first ? "" : `border-top:1px solid ${EMAIL.line};`}">${side}</td>` : "") +
    `<td valign="${opts.note ? "top" : "middle"}" style="padding:${opts.first ? 0 : 14}px 0 14px;${opts.first ? "" : `border-top:1px solid ${EMAIL.line};`}">` +
    `<p style="margin:0;font-size:15px;line-height:21px;font-weight:600;color:${EMAIL.ink}">${title}</p>` +
    (opts.note ? `<p style="margin:2px 0 0;font-size:14px;line-height:21px;color:${EMAIL.muted}">${esc(opts.note)}</p>` : "") +
    `</td></tr></table>`
  );
}

/** A row of numbers in boxes, two or three of them (the weekly report). */
export function stats(rows: readonly (readonly [string, number | string])[]): string {
  const width = Math.floor(100 / Math.max(1, rows.length));
  const cells = rows
    .map(
      ([label, n], i) =>
        `<td width="${width}%" valign="top" style="padding:0 ${i === rows.length - 1 ? 0 : 8}px 0 0">` +
        `${TABLE} width="100%"><tr><td bgcolor="${EMAIL.paper}" style="background:${EMAIL.paper};border-radius:12px;padding:16px 14px 14px">` +
        `<p style="margin:0;font-size:30px;line-height:34px;font-weight:700;letter-spacing:-.02em;color:${EMAIL.ink}">${esc(String(n))}</p>` +
        `<p style="margin:4px 0 0;font-size:13px;line-height:18px;color:${EMAIL.muted}">${esc(label)}</p>` +
        `</td></tr></table></td>`,
    )
    .join("");
  return `${TABLE} width="100%"><tr>${cells}</tr></table>`;
}

/** The one button of an email: a table cell, so Outlook draws it too. Blue unless it opens the Email agent's work. */
export function button(href: string, label: string, opts: { color?: string; margin?: string } = {}): string {
  const color = opts.color ?? EMAIL.brand;
  return (
    `${TABLE} style="margin:${opts.margin ?? "26px 0 4px"}"><tr>` +
    `<td align="center" bgcolor="${color}" style="border-radius:999px;background:${color}">` +
    `<a href="${esc(href)}" style="display:inline-block;padding:13px 24px;font-family:${EMAIL.font};font-size:15px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px">${esc(label)}</a>` +
    `</td></tr></table>`
  );
}

export type EmailLayout = {
  /** The inbox preview line after the subject. */
  preview: string;
  title: string;
  /** Beside the logo, on the right (the date). */
  date?: string;
  /** The body, built with the helpers above. */
  body: string;
  /** Plain sentences of the footer, escaped here. */
  footer: readonly string[];
  /** The footer's links (settings, unsubscribe, support). */
  links: readonly { href: string; label: string }[];
};

/** The whole email document. */
export function emailLayout(e: EmailLayout): string {
  const footerLinks = e.links.map((l) => link(l.href, l.label, EMAIL.muted, true)).join(`<span style="color:${EMAIL.muted}"> &nbsp;·&nbsp; </span>`);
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
    // Header: the ferret and the name, and the date.
    `<tr><td style="padding:0 4px 18px">${TABLE} width="100%"><tr>`,
    `<td width="82" valign="middle"><a href="${EMAIL.site}" style="text-decoration:none"><picture><source media="(prefers-reduced-motion: reduce)" srcset="${EMAIL.logoStill}"><img src="${EMAIL.logo}" width="72" height="40" alt="" style="display:block;border:0"></picture></a></td>`,
    `<td valign="middle" style="font-family:${EMAIL.font};font-size:21px;line-height:26px;font-weight:800;color:${EMAIL.ink};letter-spacing:-.03em">Ferreto</td>`,
    e.date ? `<td align="right" valign="middle" style="font-family:${EMAIL.font};font-size:13px;line-height:18px;color:${EMAIL.muted}">${esc(e.date)}</td>` : "",
    `</tr></table></td></tr>`,
    // The card.
    `<tr><td bgcolor="${EMAIL.card}" style="background:${EMAIL.card};border:1px solid ${EMAIL.line};border-radius:18px;padding:32px 28px">`,
    `<h1 style="margin:0 0 18px;font-family:${EMAIL.font};font-size:26px;line-height:32px;font-weight:700;letter-spacing:-.025em;color:${EMAIL.ink}">${esc(e.title)}</h1>`,
    e.body,
    `</td></tr>`,
    // Footer.
    `<tr><td style="padding:20px 8px 0;font-family:${EMAIL.font};font-size:13px;line-height:20px;color:${EMAIL.muted}">`,
    e.footer.map((line) => `<p style="margin:0 0 6px">${esc(line)}</p>`).join(""),
    footerLinks ? `<p style="margin:10px 0 0">${footerLinks}</p>` : "",
    `</td></tr>`,
    `</table></td></tr></table></body></html>`,
  ].join("");
}
