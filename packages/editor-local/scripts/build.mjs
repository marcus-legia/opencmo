/**
 * Builds `dist/`: the MCP server, the render process, and the editor page with its styles and fonts. The web app's own
 * modules come in through `@/`; the ones that need Next, Supabase or an account become the stand-ins in `src/web/shims`.
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import postcss from "postcss";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const web = join(root, "../../apps/web");
const dist = join(root, "dist");
const shims = join(root, "src/web/shims");

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "web"), { recursive: true });

/** The exporter starts its worker by file name; the built one has another extension. */
const workerName = {
  name: "worker-name",
  setup({ onLoad }) {
    onLoad({ filter: /clip-export[\\/]src[\\/]export\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, "utf8");
      const contents = source.replace("./segment-worker.ts", "./segment-worker.mjs");
      if (contents === source) throw new Error("clip-export no longer starts ./segment-worker.ts: update this build.");
      return { contents, loader: "ts" };
    });
  },
};

const node = await build({
  entryPoints: { main: join(root, "src/main.ts"), worker: join(root, "src/worker.ts"), "segment-worker": join(root, "../clip-export/src/segment-worker.ts") },
  outdir: dist,
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  conditions: ["react-server"],
  external: ["@napi-rs/canvas"],
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  tsconfig: join(root, "tsconfig.json"),
  plugins: [workerName],
  legalComments: "linked",
  metafile: true,
  logLevel: "warning",
});

const swaps = new Map(
  Object.entries({
    "lib/editor/session": "session.ts",
    "components/clipping/web/WebShell": "account.ts",
    "lib/upload-tus": "upload.ts",
    "lib/supabase/client": "empty.ts",
    "lib/client-errors": "empty.ts",
    "components/editor/library/local": "library-bytes.ts",
    "components/editor/assistant/AssistantPanel": "AssistantPanel.tsx",
    "components/editor/upload/UploadPanel": "OpenVideo.tsx",
  }),
);
const used = new Set();
const standIns = {
  name: "stand-ins",
  setup({ onResolve }) {
    onResolve({ filter: /^next\/(navigation|link)$/ }, ({ path }) => ({ path: join(shims, path === "next/link" ? "link.tsx" : "navigation.ts") }));
    // `recorder.ts` sits beside `Recorder.tsx`, and esbuild matches names without case: say which one is meant.
    onResolve({ filter: /^\.\/recorder$/ }, ({ resolveDir }) => ({ path: join(resolveDir, "recorder.ts") }));
    onResolve({ filter: /^(@\/|\.)/ }, ({ path, resolveDir, importer }) => {
      if (importer.startsWith(shims)) return undefined;
      const target = relative(web, path.startsWith("@/") ? join(web, path.slice(2)) : join(resolveDir, path)).replaceAll("\\", "/");
      const swap = swaps.get(target);
      if (swap) used.add(target);
      return swap ? { path: join(shims, swap) } : undefined;
    });
  },
};

const page = await build({
  entryPoints: { app: join(root, "src/web/main.tsx") },
  outdir: join(dist, "web"),
  bundle: true,
  splitting: true,
  minify: true,
  platform: "browser",
  target: ["chrome120", "safari17", "firefox125"],
  format: "esm",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_OPENCMO_UI": "undefined", "process.env.NEXT_PUBLIC_SUPABASE_URL": "undefined" },
  tsconfig: join(root, "tsconfig.json"),
  plugins: [standIns],
  legalComments: "linked",
  metafile: true,
  logLevel: "warning",
});
// A renamed web file would silently bring the real module, and its account, back into this page.
for (const name of swaps.keys()) if (!used.has(name)) throw new Error(`Nothing imports ${name} any more: update the stand-ins in scripts/build.mjs.`);

const from = join(root, "src/web/app.css");
const { css } = await postcss([tailwind({ optimize: true, base: web })]).process(await readFile(from, "utf8"), { from, to: join(dist, "web/app.css") });
await writeFile(join(dist, "web/app.css"), css);
await cp(join(root, "src/web/index.html"), join(dist, "web/index.html"));
await cp(join(web, "public/icon.svg"), join(dist, "web/icon.svg"));
await cp(join(root, "../clip-media/fonts"), join(dist, "fonts"), { recursive: true });

const size = (result) => (Object.values(result.metafile.outputs).reduce((sum, file) => sum + file.bytes, 0) / 1e6).toFixed(1);
console.log(`dist: server ${size(node)} MB, editor page ${size(page)} MB, styles ${(css.length / 1e6).toFixed(2)} MB`);
