/**
 * Draws every piece of every style on a sample video, wide and vertical, to look at after a change:
 *   node scripts/previews.mjs [folder] [style…]
 * and writes the pictures the page shows for each style (`src/styles/<id>.jpg`). Needs a build first.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = resolve(process.argv[2] ?? join(tmpdir(), "ferreto-styles"));
const only = process.argv.slice(3);
const work = mkdtempSync(join(tmpdir(), "ferreto-previews-"));
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
mkdirSync(out, { recursive: true });

const said = "We changed one page and got 184 percent more bookings in sixty days. Here is what we did.".split(" ");
const clock = (index, more) => `00:00:0${(0.2 + index * 0.3 + more).toFixed(3).replace(".", ",")}`;
writeFileSync(join(work, "words.srt"), said.map((word, index) => `${index + 1}\n${clock(index, 0)} --> ${clock(index, 0.25)}\n${word}\n`).join("\n"));
ffmpeg("-loop", "1", "-i", join(root, "scripts/sample.jpg"), "-t", "8", "-r", "30", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast", join(work, "wide.mp4"));
ffmpeg("-i", join(work, "wide.mp4"), "-vf", "crop=ih*9/16:ih,scale=1080:1920", "-c:v", "libx264", "-preset", "ultrafast", join(work, "tall.mp4"));

const client = new Client({ name: "previews", version: "1" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [join(root, "dist/main.mjs")], env: { ...process.env, FERRETO_EDITOR_DIR: join(work, "projects"), FERRETO_NO_BROWSER: "1" } }));
const call = async (name, input) => {
  const { content, isError } = await client.callTool({ name, arguments: input }, undefined, { timeout: 120_000 });
  const text = content.find((item) => item.type === "text").text;
  if (isError) throw new Error(`${name} ${JSON.stringify(input).slice(0, 200)}: ${text}`);
  return { ...JSON.parse(text), images: content.filter((item) => item.type === "image").map((item) => Buffer.from(item.data, "base64")) };
};
const plain = (example) => Object.fromEntries(Object.entries(example).map(([key, value]) => [key.replace("?", ""), value]));

const { styles } = await call("list_styles", {});
for (const shape of ["wide", "tall"]) {
  const { project_id } = await call("open_video", { path: join(work, `${shape}.mp4`) });
  await call("add_transcript", { project_id, path: join(work, "words.srt") });
  for (const name of ["screen-1", "screen-2", "screen-3"]) await call("add_media", { project_id, path: join(root, "scripts/sample.jpg"), name });
  for (const { style } of styles.filter((item) => !only.length || only.includes(item.style))) {
    const rows = [];
    for (const { piece, text, only_for } of (await call("list_styles", { style })).pieces) {
      if (only_for && only_for !== shape) continue;
      const { images, saved } = await call("use_style", { project_id, style, piece, text: plain(text), start: 1 });
      images.forEach((image, index) => writeFileSync(join(work, `${rows.length}-${index}.jpg`), image));
      if (shape === "wide" && piece === "title") {
        writeFileSync(join(work, "title.jpg"), images[1]);
        ffmpeg("-i", join(work, "title.jpg"), "-vf", "scale=480:-1", "-q:v", "5", join(root, `src/styles/${style}.jpg`));
      }
      await call("remove_effect", { project_id, effect_id: saved.effect_id });
      rows.push(piece);
    }
    // One sheet a style: a row (or a column of three, vertical) for each piece.
    const size = shape === "wide" ? "480:270" : "216:384";
    const inputs = rows.flatMap((_, row) => [0, 1, 2].flatMap((index) => ["-i", join(work, `${row}-${index}.jpg`)]));
    const scaled = rows.flatMap((_, row) => [0, 1, 2].map((index) => `[${row * 3 + index}]scale=${size}[p${row * 3 + index}]`)).join(";");
    const lines = rows.map((_, row) => `[p${row * 3}][p${row * 3 + 1}][p${row * 3 + 2}]hstack=3[r${row}]`).join(";");
    const stack = rows.length > 1 ? `${rows.map((_, row) => `[r${row}]`).join("")}${shape === "wide" ? "vstack" : "hstack"}=${rows.length}` : "[r0]null";
    ffmpeg(...inputs, "-filter_complex", `${scaled};${lines};${stack}`, "-frames:v", "1", join(out, `${style}-${shape}.jpg`));
    console.log(style, shape, rows.join(", "));
  }
}
await client.close();
rmSync(work, { recursive: true, force: true });
