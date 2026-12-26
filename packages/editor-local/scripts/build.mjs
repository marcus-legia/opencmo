/**
 * Builds `dist/`: the MCP server, the export process, the page, the frame that plays the video, and the Remotion bundle
 * that draws it into a file.
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { bundle } from "@remotion/bundler";
import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import postcss from "postcss";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const web = join(root, "../../apps/web");
const dist = join(root, "dist");
/** In the order the page shows them. */
const STYLES = ["clean", "punch", "editorial", "product", "documentary", "collage", "podcast", "developer", "numbers", "question"];

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "web"), { recursive: true });

async function server() {
  await build({
    entryPoints: { main: join(root, "src/main.ts"), worker: join(root, "src/worker.ts") },
    outdir: dist,
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    // Both carry programs of their own, one per kind of computer.
    external: ["@remotion/renderer", "esbuild"],
    loader: { ".md": "text" },
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
    tsconfig: join(root, "tsconfig.json"),
    legalComments: "linked",
    logLevel: "warning",
  });
}

async function page() {
  await build({
    entryPoints: { app: join(root, "src/web/main.tsx"), player: join(root, "src/web/player.tsx") },
    outdir: join(dist, "web"),
    bundle: true,
    minify: true,
    platform: "browser",
    target: ["chrome120", "safari17", "firefox125"],
    format: "esm",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"' },
    tsconfig: join(root, "tsconfig.json"),
    legalComments: "linked",
    logLevel: "warning",
  });
  const from = join(root, "src/web/app.css");
  const { css } = await postcss([tailwind({ optimize: true, base: join(root, "src/web") })]).process(await readFile(from, "utf8"), { from, to: join(dist, "web/app.css") });
  await writeFile(join(dist, "web/app.css"), css);
  await cp(join(root, "src/web/index.html"), join(dist, "web/index.html"));
  await cp(join(root, "src/web/player.html"), join(dist, "web/player.html"));
  await cp(join(web, "public/icon.svg"), join(dist, "web/icon.svg"));
  // What the page shows of each style; the scenes have no picture of their own.
  await mkdir(join(dist, "web/styles"));
  const styles = [];
  for (const id of STYLES) {
    const source = await readFile(join(root, `src/styles/${id}.md`), "utf8");
    styles.push({ id, name: /^name: (.*)$/m.exec(source)[1], look: /^look: (.*)$/m.exec(source)[1] });
    await cp(join(root, `src/styles/${id}.jpg`), join(dist, `web/styles/${id}.jpg`));
  }
  await writeFile(join(dist, "web/styles.json"), JSON.stringify(styles));
  for (const font of ["geist", "geist-mono"]) await cp(join(root, `../clip-media/fonts/${font}.woff2`), join(dist, `web/fonts/${font}.woff2`));
}

async function scene() {
  const files = join(root, "node_modules/.cache/ferreto-public");
  await rm(files, { recursive: true, force: true });
  await cp(join(root, "../clip-media/fonts"), files, { recursive: true });
  await cp(join(root, "../clip-icons/data/icons.json"), join(files, "icons.json"));
  const out = join(dist, "scene");
  await bundle({ entryPoint: join(root, "src/scene/index.tsx"), outDir: out, publicDir: files, publicPath: "/", enableCaching: false });
  // Written by Claude, so it gets no way out: nothing but this computer can be reached from a render.
  const html = await readFile(join(out, "index.html"), "utf8");
  const here = "'self' http://localhost:* http://127.0.0.1:*";
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src ${here} 'unsafe-inline' 'unsafe-eval' data: blob:; connect-src ${here} data: blob:">`;
  if (!html.includes("<head>") || !html.includes('remotion_staticBase = "/public"')) throw new Error("Remotion's index.html changed: check the policy and the public path in scripts/build.mjs.");
  await writeFile(join(out, "index.html"), html.replace("<head>", `<head>${policy}`));
}

await Promise.all([server(), page(), scene()]);
