import fs from "node:fs/promises";
import path from "node:path";

import { ImageResponse } from "next/og";

/**
 * The 1200×630 share card of the landing page, the SEO pages and every blog post: a big headline on the landing's paper,
 * and the ferret at work on the brand orange, so it stands out in a feed, light or dark (docs/brand.md).
 *
 * Satori reads neither woff2 nor variable fonts, so the headline's face is a static cut of the site's Inter
 * (`assets/fonts/inter-extrabold.ttf`, OFL). The pictures come from `scripts/build-brand.mts`: run it again when the logo
 * changes. Drawn at build time on static routes, so a bot fetching a card costs nothing.
 */
export const OG_SIZE = { width: 1200, height: 630 };

const PAPER = "#f3f3ee";
const INK = "#2b2723";
const INK2 = "#5f5f54";
const BLUE = "#2557d6";

const dataUrl = (type: string, file: Buffer) => `data:${type};base64,${file.toString("base64")}`;

async function assets() {
  const read = (...p: string[]) => fs.readFile(path.join(process.cwd(), ...p));
  const [bold, semibold, panel, lockup] = await Promise.all([
    read("assets/fonts/inter-extrabold.ttf"),
    read("assets/fonts/inter.ttf"),
    read("assets/og-panel.png"),
    read("assets/brand/lockup.svg"),
  ]);
  return {
    fonts: [
      { name: "Inter", data: semibold, weight: 600 as const, style: "normal" as const },
      { name: "Inter", data: bold, weight: 800 as const, style: "normal" as const },
    ],
    panel: dataUrl("image/png", panel),
    lockup: dataUrl("image/svg+xml", lockup),
  };
}

/** The headline's size: as large as its length allows in a 600px column. */
export function ogTitleSize(title: string): number {
  const n = title.length;
  return n <= 40 ? 76 : n <= 60 ? 64 : n <= 80 ? 56 : n <= 110 ? 47 : 40;
}

/** `keyword`: the words of the title in blue, as in the landing's headlines. Left out when the title does not hold them. */
export async function ogCard({ kicker, title, footer, keyword }: { kicker: string; title: string; footer: string; keyword?: string }) {
  const { fonts, panel, lockup } = await assets();
  const from = keyword ? title.indexOf(keyword) : -1;
  // Satori lays out whole boxes, not runs of text: one box per word lets a line break fall inside the keyword too.
  const words = title.split(" ");
  let at = 0;
  const colored = words.map((word) => {
    const start = at;
    at += word.length + 1;
    return { word, blue: from >= 0 && start >= from && start < from + keyword!.length };
  });
  const size = ogTitleSize(title);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: PAPER, fontFamily: "Inter", color: INK, padding: 32 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", padding: "20px 32px 16px 28px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws plain <img> only. */}
          <img src={lockup} width={235} height={56} alt="" />
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            <div style={{ display: "flex", fontSize: 24, fontWeight: 600, color: INK2 }}>{kicker}</div>
            <div style={{ display: "flex", flexWrap: "wrap", columnGap: size * 0.21, fontSize: size, fontWeight: 800, lineHeight: 1.05, letterSpacing: size * -0.042 }}>
              {colored.map(({ word, blue }, i) => (
                <span key={i} style={{ color: blue ? BLUE : INK }}>{word}</span>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 600, color: INK2 }}>{footer}</div>
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element -- Satori draws plain <img> only. */}
        <img src={panel} width={480} height={566} alt="" style={{ borderRadius: 32 }} />
      </div>
    ),
    { ...OG_SIZE, fonts },
  );
}
