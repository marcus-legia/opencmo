/**
 * Pictures and videos of the edit, drawn by Remotion in a headless browser. The page's player draws the same component
 * (`src/scene/Edit.tsx`), so what the user sees is what the file holds.
 */

import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { openBrowser, renderMedia, renderStill, selectComposition, type HeadlessBrowser } from "@remotion/renderer";

import { SCENE_ERROR_MARKER } from "../../clip-motion/src/errors.ts";
import { USER_INPUT } from "../../clip-export/src/inputs.ts";
import { compile, frameOf, framesOf, spansOf } from "./edit.ts";
import { fileIn, Refused, SCENE, sendFile } from "./files.ts";
import { previewKey, requireFfmpeg, writeFootage } from "./media.ts";
import type { SceneProps } from "./scene/types.ts";
import { UserError, type Project } from "./store.ts";
import { editedWords, FPS, toSource } from "./timeline.ts";

const run = promisify(execFile);

/** Everything the scene draws from. `src`s are names under the bundle's public folder. */
export function sceneOf(project: Project): SceneProps {
  return {
    ...frameOf(project), frames: framesOf(project), fit: project.fit,
    footage: `footage/${project.id}/${previewKey(project)}`,
    effects: project.effects.map((effect) => ({ ...effect, compiled: compile(effect.code) })),
    words: editedWords(project.words, spansOf(project)),
    media: project.media.map(({ file: _, ...item }) => ({ ...item, src: `media/${project.id}/${item.name}` })),
  };
}

/** The bundle and the files a render needs, on a port of its own for as long as the render lasts. */
async function serve(files: (path: string) => string | null): Promise<{ url: string; close: () => void }> {
  let port = 0;
  const server = createServer((request, response) => {
    const answer = async () => {
      if (request.headers.host !== `127.0.0.1:${port}` && request.headers.host !== `localhost:${port}`) throw new Refused(403, "No.");
      const path = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
      const file = (path.startsWith("/public/") ? files(path.slice(8)) : null) ?? fileIn(SCENE, path === "/" ? "index.html" : path);
      if (!file) throw new Refused(404, "Not here.");
      await sendFile(request, response, file);
    };
    answer().catch((error: unknown) => {
      if (response.headersSent) return void response.destroy();
      response.writeHead(error instanceof Refused ? error.status : 500).end();
    });
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}`, close: () => (server.closeAllConnections(), server.close()) };
}

const mediaIn = (project: Project) => (path: string) => {
  const name = path.startsWith(`media/${project.id}/`) ? path.slice(project.id.length + 7) : null;
  return (name && project.media.find((item) => item.name === name)?.file) || null;
};

/** Playwright's browser where there is one; else Remotion fetches its own, once. */
function browserPath(): string | null {
  if (process.env.FERRETO_CHROME?.trim()) return process.env.FERRETO_CHROME.trim();
  const folder = "/opt/pw-browsers";
  if (!existsSync(folder)) return null;
  // The second is where older versions kept it.
  const found = readdirSync(folder).sort().reverse().flatMap((name) => [join(folder, name, "chrome-headless-shell-linux64/chrome-headless-shell"), join(folder, name, "chrome-linux/headless_shell")]);
  return found.find((file) => existsSync(file)) ?? null;
}
const chromiumOptions = { gl: "angle" as const };

let browser: Promise<HeadlessBrowser> | null = null;
let idle: NodeJS.Timeout | undefined;
/** Kept for a minute: Claude looks several times in a row, and starting a browser takes longer than a picture. */
async function warmBrowser(): Promise<HeadlessBrowser> {
  clearTimeout(idle);
  browser ??= openBrowser("chrome", { browserExecutable: browserPath(), chromiumOptions, logLevel: "error" });
  return browser.catch((error: unknown) => ((browser = null), Promise.reject(error)));
}
export async function closeBrowser(): Promise<void> {
  const open = browser;
  browser = null;
  await open?.then((item) => item.close({ silent: true })).catch(() => undefined);
}
function rest(): void {
  clearTimeout(idle);
  idle = setTimeout(() => void closeBrowser(), 60_000);
  idle.unref();
}

/** The sentence inside Remotion's error when the code of an effect threw. */
function sceneMessage(error: unknown): string | null {
  const message = String((error as Error)?.message ?? error);
  const at = message.indexOf(SCENE_ERROR_MARKER);
  return at < 0 ? null : message.slice(at + SCENE_ERROR_MARKER.length).trim().split("\n")[0]!;
}

export type Look = { seconds: number; image: string };

/** Frames of the edit as the export would draw them, half size, as JPEG. */
export async function look(project: Project, seconds: number[]): Promise<Look[]> {
  await requireFfmpeg();
  const scene = sceneOf(project);
  const spans = spansOf(project);
  const frames = [...new Set(seconds.map((time) => Math.max(0, Math.min(scene.frames - 1, Math.round(time * FPS)))))].sort((a, b) => a - b);
  const work = mkdtempSync(join(tmpdir(), "ferreto-look-"));
  const files = await serve((path) => (path.startsWith("stills/") ? fileIn(work, path.slice(7)) : mediaIn(project)(path)));
  try {
    await Promise.all(
      frames.map((frame) => run("ffmpeg", ["-v", "error", "-y", "-nostdin", "-ss", String(Math.max(0, toSource(spans, frame) / FPS)), ...USER_INPUT, "-i", project.master.file, "-frames:v", "1", "-vf", "scale=-2:'min(720,ih)'", "-q:v", "3", join(work, `${frame}.jpg`)])),
    );
    const inputProps: SceneProps = { ...scene, stills: Object.fromEntries(frames.filter((frame) => existsSync(join(work, `${frame}.jpg`))).map((frame) => [frame, `/public/stills/${frame}.jpg`])) };
    const puppeteerInstance = await warmBrowser();
    const composition = await selectComposition({ serveUrl: files.url, id: "edit", inputProps, puppeteerInstance, logLevel: "error" });
    const out: Look[] = [];
    for (const frame of frames) {
      const file = join(work, `out-${frame}.jpg`);
      await renderStill({ composition, serveUrl: files.url, frame, inputProps, output: file, imageFormat: "jpeg", jpegQuality: 80, scale: 0.5, puppeteerInstance, timeoutInMilliseconds: 30_000, logLevel: "error" });
      out.push({ seconds: Math.round((frame / FPS) * 100) / 100, image: readFileSync(file).toString("base64") });
    }
    return out;
  } catch (error) {
    const said = sceneMessage(error);
    // A page that died takes its browser with it; code that failed does not.
    if (!said) await closeBrowser();
    throw said ? new UserError(said) : error;
  } finally {
    files.close();
    rmSync(work, { recursive: true, force: true });
    rest();
  }
}

/** The finished video. `short`: pixels on the short side. */
export async function renderVideo(project: Project, out: string, work: string, short: 720 | 1080, onProgress: (done: number) => void): Promise<{ width: number; height: number }> {
  const spans = spansOf(project);
  const scene = sceneOf(project);
  const scale = short / 1080;
  const size = { width: Math.round(scene.width * scale), height: Math.round(scene.height * scale) };
  if (!scene.effects.length && project.aspect === "original" && Math.min(project.master.width, project.master.height) >= short) {
    // Only cuts: ffmpeg does it many times faster than a browser.
    await writeFootage(project.master, spans, out, { short, quality: 18 }, onProgress);
    return size;
  }
  const footage = join(work, "footage.mp4");
  await writeFootage(project.master, spans, footage, { short, quality: 16 }, (done) => onProgress(done * 0.15));
  const files = await serve((path) => (path.startsWith("footage/") ? footage : mediaIn(project)(path)));
  try {
    const browserExecutable = browserPath();
    const composition = await selectComposition({ serveUrl: files.url, id: "edit", inputProps: scene, browserExecutable, chromiumOptions, logLevel: "error" });
    await renderMedia({
      composition, serveUrl: files.url, inputProps: scene, codec: "h264", crf: 18, pixelFormat: "yuv420p", outputLocation: out, scale,
      concurrency: Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2))), browserExecutable, chromiumOptions, timeoutInMilliseconds: 60_000, logLevel: "error",
      onProgress: ({ progress }) => onProgress(0.15 + progress * 0.85),
    });
    return size;
  } catch (error) {
    const said = sceneMessage(error);
    throw said ? new UserError(said) : error;
  } finally {
    files.close();
  }
}
