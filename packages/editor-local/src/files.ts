/** Files over HTTP on this computer, shared by the page's server and the one a render reads from. */

import { createReadStream, existsSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, extname, join, normalize, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { mimeOf } from "./media.ts";

export const HERE = dirname(fileURLToPath(import.meta.url));
/** The Remotion bundle: its page, the fonts and the icons, made by `scripts/build.mjs`. */
export const SCENE = join(HERE, "scene");

export class Refused extends Error {
  constructor(readonly status: number, readonly detail: string) {
    super(detail);
  }
}
export const missing = (what: string) => new Refused(404, what);

const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".wasm": "application/wasm" };

/** A file with byte ranges, which is how a browser seeks inside a video. */
export async function sendFile(request: IncomingMessage, response: ServerResponse, file: string, headers: Record<string, string> = {}): Promise<void> {
  const size = existsSync(file) && statSync(file).isFile() ? statSync(file).size : -1;
  if (size < 0) throw missing("That file is no longer on this computer.");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
  const partial = Boolean(range && (range[1] || range[2]));
  let start = 0;
  let end = size - 1;
  if (range && partial) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) {
      response.writeHead(416, { "content-range": `bytes */${size}` });
      return void response.end();
    }
  }
  response.writeHead(partial ? 206 : 200, {
    "content-type": TYPES[extname(file)] ?? mimeOf(file), "accept-ranges": "bytes", "content-length": String(Math.max(0, end - start + 1)), "cache-control": "no-cache", "x-content-type-options": "nosniff",
    ...(partial ? { "content-range": `bytes ${start}-${end}/${size}` } : {}), ...headers,
  });
  if (request.method === "HEAD" || size === 0) return void response.end();
  // A browser drops the connection on every seek: not an error.
  await pipeline(createReadStream(file, { start, end }), response).catch(() => undefined);
}

/** `path` under `root`, or null when it is not there or tries to leave. */
export function fileIn(root: string, path: string): string | null {
  const file = normalize(join(root, path));
  return file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile() ? file : null;
}
