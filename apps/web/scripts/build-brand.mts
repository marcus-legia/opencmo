/**
 * Every picture of the brand, from two drawings: the ferret at its laptop (`public/logo.svg`) and the ferret's face,
 * drawn here (`face`). Run it after changing either, look at the results, and commit them (docs/brand.md):
 *
 *     cd apps/web && npx tsx scripts/build-brand.mts
 *
 * It writes the favicon and app icons, the logo of the emails (a GIF that moves and a still), the sender's picture,
 * the BIMI logo, the picture on the share cards, the lockups and the social profile images.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { chromium, type Page } from "@playwright/test";
import sharp from "sharp";

const WEB = join(import.meta.dirname, "..");
const at = (...p: string[]) => join(WEB, ...p);

const C = { ink: "#2b2723", paper: "#f3f3ee", card: "#fafaf8", fur: "#d8b088", brand: "#ef4a1a", ink2: "#5f5f54", blue: "#2557d6" };
/** Inter ExtraBold outlines of "Ferreto", tracked -0.03em: cap height 72.8, width 326.9, baseline at 0. */
const WORDMARK = readFileSync(at("assets/brand/wordmark.txt"), "utf8").trim();

/* ---------------------------------------------------------------- the face, on a 64 grid */

/** The classes only matter to the GIF; `scale` below 1 leaves room for a round crop, and widens the back to the edge. */
function face(scale = 1): string {
  const move = scale === 1 ? "" : ` transform="translate(${(32 * (1 - scale)).toFixed(2)} ${(32 * (1 - scale)).toFixed(2)}) scale(${scale})"`;
  return (
    `<g${move}><ellipse ${scale === 1 ? 'cx="20" cy="62" rx="20" ry="15"' : 'cx="17" cy="70" rx="27" ry="23"'} fill="${C.fur}"/><g class="head">` +
    `<g class="ear"><circle cx="21" cy="21" r="6" fill="${C.fur}"/><circle cx="21" cy="21" r="3" fill="${C.ink}"/></g>` +
    `<ellipse cx="28" cy="34" rx="15" ry="12" fill="${C.fur}"/><ellipse cx="40" cy="38" rx="8.5" ry="6" fill="${C.card}"/>` +
    `<ellipse cx="32.5" cy="31.5" rx="8.5" ry="5" transform="rotate(12 32.5 31.5)" fill="${C.ink}"/>` +
    `<g class="eye"><circle cx="35" cy="31.5" r="2.1" fill="#0b0b0a"/><circle cx="35.8" cy="30.7" r="0.7" fill="#fff"/></g>` +
    `<circle cx="48.2" cy="37.6" r="2.4" fill="${C.brand}"/></g>` +
    `<circle class="dot" cx="51" cy="15" r="4.6" fill="${C.brand}"/></g>`
  );
}
const svg = (inner: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${attrs}>${inner}</svg>`;
const ground = `<rect width="64" height="64" fill="${C.ink}"/>`;
const rounded = svg(`<defs><clipPath id="c"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#c)">${ground}${face()}</g>`);
/** Edge to edge: iOS, Android and mail clients cut their own corners. */
const square = (scale: number) => svg(ground + face(scale));

/* ---------------------------------------------------------------- the ferret at its laptop */

const ferretFile = readFileSync(at("public/logo.svg"), "utf8");
/** Inline, so its classes can be recoloured and its clock set. Its dark-mode colours are for pages, not for pictures. */
const ferret = (css = "") => ferretFile.replace(/@media \(prefers-color-scheme:dark\)\{.*\}\}?\n/, "").replace("</style>", `${css}</style>`);
/** On orange, what is orange in the drawing turns to paper. */
const ON_BRAND = `.brand{fill:${C.card}}.screen,.ringc{stroke:${C.card}}.glow{opacity:.3!important}.head circle.brand{fill:${C.ink}}`;
const STILL = "*{animation:none!important}.ping{opacity:1}";

const lockup = (ink: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 470 112" role="img" aria-label="Ferreto"><g transform="scale(1.75)"><defs><clipPath id="c"><rect width="64" height="64" rx="14"/></clipPath></defs><g clip-path="url(#c)">${ground}${face()}</g></g><path transform="translate(138 92.4)" fill="${ink}" d="${WORDMARK}"/></svg>`;

/* ---------------------------------------------------------------- pictures */

const FONT = `@font-face{font-family:Inter;src:url(data:font/ttf;base64,${readFileSync(at("assets/fonts/inter-extrabold.ttf")).toString("base64")})}`;
const DOTS = `radial-gradient(#cfcfc2 1px, transparent 1px) 0 0 / 22px 22px ${C.paper}`;

async function draw(page: Page, html: string, width: number, height: number, opts: { clear?: boolean; css?: string } = {}): Promise<Buffer> {
  await page.setViewportSize({ width, height });
  await page.setContent(`<style>${FONT}*{box-sizing:border-box}html,body{margin:0;background:transparent;font-family:Inter}body{width:${width}px;height:${height}px;overflow:hidden;position:relative}svg{display:block}${opts.css ?? ""}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  return page.screenshot({ omitBackground: opts.clear ?? false });
}

/** One pass of the movement, as raw frames: the page's animations are stopped and set to each time in turn. */
async function film(page: Page, seconds: number, fps: number, paper?: string): Promise<Buffer[]> {
  const frames: Buffer[] = [];
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    await page.evaluate((ms) => {
      for (const a of document.getAnimations()) {
        a.pause();
        a.currentTime = ms;
      }
    }, (i / fps) * 1000);
    const shot = sharp(await page.screenshot({ omitBackground: !paper })).ensureAlpha();
    frames.push(await shot.raw().toBuffer());
  }
  return frames;
}

/**
 * GIF has no half transparency: a pixel is there or not. Edges are mixed with the email's paper first, so they are
 * smooth on it.
 */
function onOff(frame: Buffer): Buffer {
  const [r, g, b] = [0xf3, 0xf3, 0xee];
  const out = Buffer.alloc(frame.length);
  for (let i = 0; i < frame.length; i += 4) {
    const a = frame[i + 3]! / 255;
    if (a < 0.08) continue;
    out[i] = Math.round(frame[i]! * a + r * (1 - a));
    out[i + 1] = Math.round(frame[i + 1]! * a + g * (1 - a));
    out[i + 2] = Math.round(frame[i + 2]! * a + b * (1 - a));
    out[i + 3] = 255;
  }
  return out;
}

/** `loop` 1 plays once and rests on its last frame; 0 never stops. */
async function gif(frames: Buffer[], width: number, height: number, fps: number, loop: number, file: string): Promise<void> {
  const out = await sharp(Buffer.concat(frames), { raw: { width, height: height * frames.length, channels: 4, pageHeight: height } })
    .gif({ loop, delay: frames.map(() => 1000 / fps), colours: 40, dither: 0, effort: 10, interFrameMaxError: 6 })
    .toBuffer();
  writeFileSync(file, out);
  console.log(`${file.replace(WEB, "")} ${width}×${height}, ${frames.length} frames, ${Math.round(out.length / 1024)} KB`);
}

/** An .ico of PNGs. */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size, e);
    head.writeUInt8(size, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

const png = (source: string, size: number) => sharp(Buffer.from(source), { density: (72 * size) / 64 }).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
const opaque = async (source: string, size: number) => sharp(await png(source, size)).flatten({ background: C.ink }).png({ compressionLevel: 9 }).toBuffer();

for (const dir of ["public/brand", "public/email", "assets/brand/social"]) mkdirSync(at(dir), { recursive: true });

// Icons.
writeFileSync(at("public/icon.svg"), rounded);
writeFileSync(at("public/icon-192.png"), await png(rounded, 192));
writeFileSync(at("public/icon-512.png"), await png(rounded, 512));
writeFileSync(at("public/icon-maskable-512.png"), await opaque(square(0.74), 512));
writeFileSync(at("app/apple-icon.png"), await opaque(square(0.94), 180));
writeFileSync(at("public/favicon.ico"), ico(await Promise.all([16, 32, 48].map(async (size) => ({ size, png: await png(rounded, size) })))));

// The BIMI logo: SVG Tiny Portable/Secure, which allows no style, no script, no clip path and no movement.
writeFileSync(
  at("public/brand/bimi.svg"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps" width="512" height="512" viewBox="0 0 64 64"><title>Ferreto</title>${(ground + face(0.84)).replace(/ class="[a-z]+"/g, "")}</svg>\n`,
);
writeFileSync(at("assets/brand/lockup.svg"), lockup(C.ink));
writeFileSync(at("assets/brand/lockup-on-dark.svg"), lockup(C.paper));

const browser = await chromium.launch(process.env.BRAND_CHROMIUM ? { executablePath: process.env.BRAND_CHROMIUM } : {});
try {
  const at1 = await browser.newPage({ deviceScaleFactor: 1 });
  const at2 = await browser.newPage({ deviceScaleFactor: 2 });

  // The emails' logo: drawn at 72×40, twice as large for sharp screens. Every period divides the 4.8 seconds, so the
  // last frame meets the first; the dot is moved on so that the first frame, all some clients show, is the whole logo.
  const FPS = 12.5;
  const clock =
    ".tail{animation-duration:2.4s}.pa,.pb{animation-duration:.48s}.pb{animation-delay:-.24s}.head{animation-duration:2.4s}" +
    ".eye{animation-duration:4.8s;animation-delay:-2s}.ear{animation-duration:4.8s;animation-delay:-1.5s}.glow{animation-duration:1.6s}" +
    ".ping,.ring{animation-duration:4.8s;animation-delay:-3.3s}";
  // A paper outline: unseen on the email's paper, and what keeps the dark paws and tail visible where a client turns the
  // page dark.
  const rim = [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]].map(([x, y]) => `drop-shadow(${x}px ${y}px 0 ${C.paper})`).join(" ");
  const small = (css: string) => `<style>body>svg{width:72px;height:40px;filter:${rim}}</style>${ferret(css)}`;
  await draw(at2, small(clock), 72, 40, { clear: true });
  const frames = await film(at2, 4.8, FPS);
  await gif(frames.map(onOff), 144, 80, FPS, 1, at("public/email/logo.gif"));
  writeFileSync(at("public/email/logo.png"), await sharp(await draw(at2, small(STILL), 72, 40, { clear: true })).png({ compressionLevel: 9 }).toBuffer());

  // The sender's picture (a Google Account photo): the face blinks and the dot lights up. It never stops, because it
  // sits small in a list; the first frame is the whole logo.
  const alive =
    ".head{animation:b 3.2s ease-in-out infinite}.eye{transform-box:fill-box;transform-origin:center;animation:k 3.2s infinite}.ear{transform-box:fill-box;transform-origin:50% 100%;animation:e 3.2s infinite}.dot{transform-box:fill-box;transform-origin:center;animation:d 3.2s infinite}" +
    "@keyframes b{0%,100%{transform:none}50%{transform:translateY(1.2px)}}@keyframes k{0%,30%,38%,100%{transform:none}34%{transform:scaleY(.1)}}@keyframes e{0%,56%,68%,100%{transform:none}62%{transform:rotate(-16deg)}}@keyframes d{0%,68%,100%{transform:none}74%{transform:scale(0)}82%{transform:scale(1.35)}90%{transform:none}}";
  await draw(at1, square(0.84), 400, 400, { css: alive });
  await gif(await film(at1, 3.2, FPS, C.ink), 400, 400, FPS, 0, at("assets/brand/sender.gif"));
  writeFileSync(at("assets/brand/sender.png"), await opaque(square(0.84), 1024));

  // The same ferret on the brand orange, moving: the sign-in page.
  writeFileSync(
    at("public/brand/ferret-on-brand.svg"),
    ferret(ON_BRAND).replace('viewBox="4 70 236 132"', 'viewBox="-22 62 288 158"').replace('<g class="tail">', `<rect x="-22" y="62" width="288" height="158" fill="${C.brand}"/><rect x="-22" y="192" width="288" height="28" fill="#d63d11"/><g class="tail">`),
  );

  // The right half of every share card: the ferret at work, and the emails it wrote.
  const bar = (w: number, h: number, color: string) => `<i style="display:block;width:${w}px;height:${h}px;border-radius:9px;background:${color}"></i>`;
  const mail = (style: string, front = false) =>
    `<div style="position:absolute;width:300px;height:96px;border-radius:20px;background:#fff;box-shadow:0 18px 34px -14px rgba(70,16,0,.55);display:flex;align-items:center;gap:16px;padding:0 20px;${style}">` +
    `<svg width="52" height="52" viewBox="0 0 24 24" style="flex:none"><rect width="24" height="24" rx="7" fill="${front ? C.blue : C.ink}"/><g transform="translate(5.4 5.4) scale(.55)" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="m22 7-10 6L2 7"/></g></svg>` +
    `<div style="display:grid;gap:11px">${bar(front ? 128 : 104, 14, C.ink)}${bar(front ? 180 : 156, 11, "#d6d6c9")}</div></div>`;
  const panel =
    `<div style="position:absolute;inset:0;background:${C.brand}"></div>` +
    mail("left:118px;top:52px;transform:rotate(5deg);opacity:.55") +
    mail("left:58px;top:112px;transform:rotate(-4deg)", true) +
    `<div style="position:absolute;left:0;right:0;bottom:0;height:84px;background:#d63d11"></div>` +
    `<div style="position:absolute;left:26px;bottom:62px;width:428px">${ferret(STILL + ON_BRAND)}</div>`;
  writeFileSync(at("assets/og-panel.png"), await sharp(await draw(at1, panel, 480, 566)).png({ compressionLevel: 9 }).toBuffer());

  // Profile covers. X hides the lower left corner behind the picture, LinkedIn the same: nothing sits there.
  const name = (h: number) => `<div style="height:${h}px">${lockup(C.ink).replace("<svg ", `<svg height="${h}" `)}</div>`;
  const cover = (w: number, h: number, text: number, left: number, ferretWidth: number) =>
    `<div style="position:absolute;inset:0;background:${DOTS}"></div><div style="position:absolute;right:0;top:0;bottom:0;width:${ferretWidth + 90}px;background:${C.brand}"></div>` +
    `<div style="position:absolute;right:0;bottom:0;width:${ferretWidth + 90}px;height:${Math.round(h * 0.17)}px;background:#d63d11"></div>` +
    `<div style="position:absolute;right:42px;bottom:${Math.round(h * 0.12)}px;width:${ferretWidth}px">${ferret(STILL + ON_BRAND)}</div>` +
    `<div style="position:absolute;left:${left}px;top:${Math.round(h * 0.16)}px;display:grid;gap:${Math.round(text * 0.5)}px">${name(Math.round(text * 0.95))}<p style="margin:0;color:${C.ink};font-size:${text}px;line-height:1.06;letter-spacing:-.04em">The <span style="color:${C.blue}">email finder</span> for agencies<br>that writes the email too</p></div>`;
  const save = async (file: string, shot: Buffer) => writeFileSync(at("assets/brand/social", file), shot);
  await save("x-header-1500x500.png", await draw(at1, cover(1500, 500, 62, 90, 470), 1500, 500));
  await save("linkedin-cover-1128x191.png", await draw(at1, cover(1128, 191, 33, 250, 200), 1128, 191));
  await save("profile-1024.png", await opaque(square(0.84), 1024));
  await save("lockup-2000.png", await sharp(Buffer.from(lockup(C.ink)), { density: 320 }).resize(2000).png().toBuffer());
  await save("lockup-on-dark-2000.png", await sharp(Buffer.from(lockup(C.paper)), { density: 320 }).resize(2000).png().toBuffer());
} finally {
  await browser.close();
}
console.log("Look at every file before you commit it. The covers repeat the landing page's headline: change it here when that changes.");
