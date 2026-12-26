import { continueRender, delayRender, staticFile } from "remotion";

import { LIBRARY, type LibraryFont } from "../../../clip-motion/src/remotion/fonts.ts";

const loaded = new Map<string, Promise<unknown>>();

/** The fonts the code can reach. Every frame of a render waits for them, so text never shows in a stand-in. */
export function loadFonts(names: LibraryFont[]): void {
  for (const family of names) {
    if (loaded.has(family)) continue;
    const { file, weights } = LIBRARY[family];
    const handle = delayRender(`Loading ${family}`);
    const face = new FontFace(family, `url(${staticFile(file)}) format('woff2')`, { weight: `${weights[0]} ${weights[1]}` });
    loaded.set(family, face.load().then((font) => document.fonts.add(font), () => loaded.delete(family)).finally(() => continueRender(handle)));
  }
}
