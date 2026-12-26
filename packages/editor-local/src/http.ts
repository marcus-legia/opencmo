/**
 * The editor's own address on this computer: the web app's editor page, and the few `/api/v1` routes it calls, answered
 * from the project folder. Listens on 127.0.0.1 only. Any website can send requests to that address, so every request
 * needs the key Claude hands out with the link, and must name this host.
 */

import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync, unwatchFile, watchFile } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, extname, join, normalize as normalizePath, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

import { normalizeManifest, type Manifest } from "@opencmo/clip-assets";
import { DocumentInvalidError, type ClipDocument } from "@opencmo/clip-doc";
import { applyOps, isolateSelection, IsolateError, OpError, readFrame, type Transcript } from "@opencmo/editor-core";
import { z } from "zod";

import { cancelExport, FONTS, listTasks, readTask, startExport, type Task } from "./exporter.ts";
import { mimeOf, previewOf } from "./media.ts";
import { contextOf, openVideo } from "./project.ts";
import {
  addRevision, Conflict, dirOf, hashOf, listProjects, listRevisions, patchProject, projectFile, readProject, saveProject, saveTranscript,
  transcriptFile, UserError, type Project,
} from "./store.ts";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "web");
const PORT = 4870;
const MAX_JSON = 32 << 20;
/** Frames by platform, as the web app exports them (`apps/web/lib/editor/export.ts`). */
const FRAMES = { "9:16": [1080, 1920], "4:5": [1080, 1350], "1:1": [1080, 1080], "16:9": [1920, 1080] } as const;

class Refused extends Error {
  constructor(readonly status: number, readonly detail: unknown) {
    super(typeof detail === "string" ? detail : "Refused");
  }
}
const missing = (what: string) => new Refused(404, what);

const id = z.string().regex(/^[0-9a-f-]{36}$/);
const words = z.array(z.object({ text: z.string(), words: z.array(z.object({ id: z.string().optional(), text: z.string(), start: z.number(), end: z.number() }).loose()) }).loose());

type Call = { method: string; path: string; query: URLSearchParams; body: () => Promise<unknown> };

const shape = (project: Project) => ({
  version: project.version,
  document: project.document,
  document_hash: hashOf(project.document),
  manifest: project.manifest,
  media: {
    project_id: project.id,
    master: { url: `/media/${project.id}/master`, width: project.master.width, height: project.master.height, duration: project.master.duration, offset: 0 },
    transcript: `/api/v1/editor/transcript?clip_id=${project.id}`,
  },
});

/** What the editor polls. The task's file path stays on this side: the page only needs its download link. */
const taskShape = (task: Task) => ({ ...task, kind: "render_document", clip_id: task.project_id, bytes: null, url: null, file: undefined, pid: undefined });

/** The copy an export is made from: another frame, or only a selection, without touching the user's project. */
async function variantOf(project: Project, frame: keyof typeof FRAMES | undefined, selection: { start: number; end: number; only?: string[] } | undefined): Promise<ClipDocument> {
  const ops: unknown[] = [];
  const now = readFrame(project.document);
  if (frame && !(now?.width === FRAMES[frame][0] && now.height === FRAMES[frame][1])) ops.push({ op: "set_frame", width: FRAMES[frame][0], height: FRAMES[frame][1] });
  if (selection) ops.push({ op: "set_workarea", start: selection.start, end: selection.end });
  if (!ops.length) return project.document;
  const { document } = await applyOps(project.document, ops, contextOf(project));
  return selection?.only ? isolateSelection(document, selection.only) : document;
}

/** One JSON route per line of the editor's client; anything of the paid web app answers 404 and its panel hides. */
async function api({ method, path, query, body }: Call): Promise<unknown> {
  const route = `${method} ${path}`;
  const clip = () => readProject(query.get("clip_id") ?? "");
  switch (route) {
    case "GET /editor/project":
    case "GET /editor/document":
      return shape(clip());
    case "PUT /editor/document": {
      const input = z.object({ clip_id: id, expected_version: z.number().int(), document: z.unknown(), manifest: z.unknown().optional() }).parse(await body());
      const manifest: { manifest?: Manifest } = input.manifest === undefined ? {} : { manifest: normalizeManifest(input.manifest) };
      const saved = saveProject(input.clip_id, input.expected_version, "editor", { document: input.document as ClipDocument, ...manifest });
      return { version: saved.version, document_hash: hashOf(saved.document) };
    }
    case "GET /editor/transcript":
      return JSON.parse(readFileSync(transcriptFile(clip().id, query.get("hash") ?? undefined), "utf8"));
    case "POST /editor/transcript": {
      const input = z.object({ clip_id: id, transcript: words }).parse(await body());
      return { hash: saveTranscript(readProject(input.clip_id).id, input.transcript as unknown as Transcript) };
    }
    case "GET /editor/clips":
      // `blank`: the picker then shows one name per project, with Rename, and no link to a web project page.
      return { items: listProjects().map((item) => ({ clip_id: item.id, project_id: item.id, project: item.name, label: item.name, kind: "blank", edited_at: item.updated_at })) };
    case "POST /editor/rename": {
      const input = z.object({ clip_id: id, name: z.string().trim().min(1).max(120) }).parse(await body());
      patchProject(input.clip_id, () => ({ name: input.name }));
      return { ok: true };
    }
    case "POST /local/open": {
      const input = z.object({ path: z.string().min(1).max(4096) }).parse(await body());
      return { id: (await openVideo(input.path, {})).project.id };
    }
    case "POST /editor/ops": {
      const input = z.object({ clip_id: id, expected_version: z.number().int(), ops: z.array(z.unknown()).max(200), checkpoint: z.object({ kind: z.literal("manual"), label: z.string().max(200) }).nullish() }).parse(await body());
      const project = readProject(input.clip_id);
      if (project.version !== input.expected_version) throw new Conflict(project);
      const { document } = await applyOps(project.document, input.ops, contextOf(project));
      if (input.checkpoint) addRevision(project.id, { ...input.checkpoint, document: project.document });
      return { project: shape(hashOf(document) === hashOf(project.document) ? project : saveProject(project.id, project.version, "editor", { document })) };
    }
    case "GET /editor/revisions": {
      const revisions = listRevisions(clip().id);
      const wanted = query.get("id");
      if (!wanted) return { original: true, revisions: revisions.map(({ document: _, after_hash: __, ...row }) => row) };
      const found = revisions.find((item) => item.id === wanted);
      if (!found) throw missing("That version no longer exists.");
      return { document: found.document };
    }
    case "POST /editor/project/reset": {
      const input = z.object({ clip_id: id, expected_version: z.number().int() }).parse(await body());
      return shape(saveProject(input.clip_id, input.expected_version, "editor", { document: readProject(input.clip_id).original }));
    }
    case "POST /editor/revision": {
      const input = z
        .object({
          clip_id: id, document_hash: z.string(), frame: z.enum(["9:16", "4:5", "1:1", "16:9"]).optional(),
          selection: z.object({ start: z.number().min(0), end: z.number().min(0), only: z.array(z.string()).optional() }).optional(),
        })
        .parse(await body());
      const project = readProject(input.clip_id);
      if (hashOf(project.document) !== input.document_hash) throw new Refused(409, "This project changed while it was being exported. Try again.");
      const document = await variantOf(project, input.frame, input.selection);
      const label = [input.frame, input.selection ? "selection" : null].filter(Boolean).join(", ") || null;
      return { id: addRevision(project.id, { kind: "export", label, document }).id };
    }
    case "GET /editor/features":
      return { captions: false, translate: false };
    case "GET /generations/models":
      return { models: [] };
    case "GET /brand-kits":
      return [];
    case "POST /uploads": {
      const input = z.object({ name: z.string().max(500), project_id: id }).parse(await body());
      const extension = extname(input.name).toLowerCase();
      if (!/^\.[a-z0-9]{1,5}$/.test(extension)) throw new Refused(422, "This file has no type the editor knows.");
      return { bucket: readProject(input.project_id).id, objectName: `${randomUUID()}${extension}` };
    }
  }

  const [, first, second, third, fourth] = path.split("/");
  if (first === "clips" && third === "exports" && method === "POST") {
    const input = z.object({ revision_id: id }).loose().parse(await body());
    const project = readProject(second!);
    const revision = listRevisions(project.id).find((item) => item.id === input.revision_id);
    if (!revision) throw missing("That version no longer exists.");
    const task = await startExport(project, revision.document, { suffix: revision.label ? `edited-${revision.label.replace(/[^\w]+/g, "x")}` : "edited" });
    return { task_id: task.id, status: task.status };
  }
  if (first === "tasks" && second) {
    const project = projectOfTask(second);
    if (method === "GET" && !third) return taskShape(readTask(project, second));
    if (method === "POST" && third === "cancel") return taskShape(cancelExport(project, second));
  }
  if (first === "projects" && second) {
    const project = readProject(second);
    if (!third && method === "GET") return { clips: [] };
    if (third === "media" && !fourth && method === "GET") return Object.keys(project.files).map((key) => ({ id: key, url: `/media/${project.id}/${key}` }));
    if (third === "media" && !fourth && method === "POST") {
      const { objectName } = z.object({ objectName: z.string().regex(/^[0-9a-f-]{36}\.[a-z0-9]{1,5}$/) }).loose().parse(await body());
      const file = join(dirOf(project.id), "media", objectName);
      if (!existsSync(file)) throw missing("The upload did not finish.");
      const key = objectName.slice(0, 36);
      patchProject(project.id, (current) => ({ files: { ...current.files, [key]: { file, needsPreview: false } } }));
      return { id: key };
    }
    // The page forgets the file; its bytes stay, since an older version of the project may still use them.
    if (third === "media" && fourth && method === "DELETE") return { ok: true };
  }
  throw missing("This part of Ferreto is not in the local editor.");
}

function projectOfTask(task: string): string {
  const found = listProjects().find((project) => listTasks(project.id).some((item) => item.id === task));
  if (!found) throw missing("That export does not exist.");
  return found.id;
}

// ------------------------------------------------------------------ transport

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_JSON) throw new Refused(413, "That is too large.");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Refused(400, "Invalid JSON.");
  }
}

const send = (response: ServerResponse, status: number, value: unknown) => {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
};

/** A file with byte ranges, which is how a browser seeks inside a video. */
async function sendFile(request: IncomingMessage, response: ServerResponse, file: string, headers: Record<string, string> = {}): Promise<void> {
  const size = existsSync(file) && statSync(file).isFile() ? statSync(file).size : -1;
  if (size < 0) throw missing("That file is no longer on this computer.");
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
  let start = 0;
  let end = size - 1;
  if (range && (range[1] || range[2])) {
    start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    if (range[1] && range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) {
      response.writeHead(416, { "content-range": `bytes */${size}` });
      response.end();
      return;
    }
  }
  const partial = Boolean(range && (range[1] || range[2]));
  response.writeHead(partial ? 206 : 200, {
    "content-type": mimeOf(file), "accept-ranges": "bytes", "content-length": String(Math.max(0, end - start + 1)), "cache-control": "no-cache",
    ...(partial ? { "content-range": `bytes ${start}-${end}/${size}` } : {}), ...headers,
  });
  if (request.method === "HEAD" || size === 0) return void response.end();
  // A browser drops the connection on every seek: not an error.
  await pipeline(createReadStream(file, { start, end }), response).catch(() => undefined);
}

const PAGE_HEADERS = {
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
const TYPES: Record<string, string> = { ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf", ".svg": "image/svg+xml", ".png": "image/png" };

const inside = (root: string, path: string): string | null => {
  const file = normalizePath(join(root, path));
  return file.startsWith(root + sep) ? file : null;
};

/** Tells an open tab when Claude saved. Watching the file also covers another Claude window, which is another process. */
function events(request: IncomingMessage, response: ServerResponse, projectId: string): void {
  const file = projectFile(readProject(projectId).id);
  let version = readProject(projectId).version;
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  response.write(`data: ${JSON.stringify({ version })}\n\n`);
  const changed = () => {
    try {
      const project = readProject(projectId);
      if (project.version === version) return;
      version = project.version;
      if (project.saved_by === "claude") response.write(`data: ${JSON.stringify({ version })}\n\n`);
    } catch {
      // The folder was deleted under the tab; its next save says so.
    }
  };
  watchFile(file, { interval: 400 }, changed);
  const beat = setInterval(() => response.write(": \n\n"), 25_000);
  request.on("close", () => {
    clearInterval(beat);
    unwatchFile(file, changed);
  });
}

export type EditorServer = { url: (projectId?: string) => string; close: () => void };

export async function startServer(): Promise<EditorServer> {
  const key = randomBytes(24).toString("base64url");
  let port = 0;
  const cookie = () => `ferreto_editor_${port}`;
  const same = (given: string | null | undefined) => typeof given === "string" && given.length === key.length && timingSafeEqual(Buffer.from(given), Buffer.from(key));

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    // A page on another site can point its own domain at 127.0.0.1; its requests still carry that domain here.
    if (request.headers.host !== `127.0.0.1:${port}`) throw new Refused(403, "Open the link Claude gave you.");
    if (request.headers.origin && request.headers.origin !== `http://127.0.0.1:${port}`) throw new Refused(403, "Open the link Claude gave you.");
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const path = decodeURIComponent(url.pathname);
    if (url.searchParams.has("key")) {
      if (!same(url.searchParams.get("key"))) throw new Refused(403, "This link is from an earlier session. Ask Claude to open the editor again.");
      response.writeHead(302, { location: url.pathname, "set-cookie": `${cookie()}=${key}; HttpOnly; SameSite=Lax; Path=/`, "referrer-policy": "no-referrer" });
      return void response.end();
    }
    const held = (request.headers.cookie ?? "").split(/;\s*/).find((item) => item.startsWith(`${cookie()}=`))?.slice(cookie().length + 1);
    if (!same(held)) throw new Refused(403, "Ask Claude to open the editor again.");

    if (path.startsWith("/api/v1/")) {
      const route = path.slice("/api/v1".length);
      if (route === "/local/events") return events(request, response, url.searchParams.get("clip_id") ?? "");
      const file = /^\/tasks\/([0-9a-f-]{36})\/file$/.exec(route);
      if (file) {
        const task = readTask(projectOfTask(file[1]!), file[1]!);
        if (task.status !== "done") throw missing("That export is not ready.");
        return sendFile(request, response, task.file, { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(task.file))}` });
      }
      const upload = /^\/local\/uploads\/([0-9a-f-]{36})\/([0-9a-f-]{36}\.[a-z0-9]{1,5})$/.exec(route);
      if (upload && request.method === "PUT") {
        await pipeline(request, createWriteStream(join(dirOf(readProject(upload[1]!).id), "media", upload[2]!), { flags: "wx", mode: 0o600 }));
        return send(response, 200, { ok: true });
      }
      return send(response, 200, await api({ method: request.method ?? "GET", path: route, query: url.searchParams, body: () => readBody(request) }));
    }
    const media = /^\/media\/([0-9a-f-]{36})\/(master|[0-9a-f-]{36})$/.exec(path);
    if (media) {
      const project = readProject(media[1]!);
      const item = media[2] === "master" ? project.master : project.files[media[2]!];
      if (!item) throw missing("That file is not in this project.");
      return sendFile(request, response, item.needsPreview ? await previewOf(project.id, media[2]!, item.file) : item.file);
    }
    const font = path.startsWith("/fonts/") ? inside(FONTS, path.slice(7)) : null;
    const asset = font && existsSync(font) ? font : inside(WEB, path);
    if (asset && existsSync(asset) && statSync(asset).isFile() && asset !== join(WEB, "index.html")) {
      return sendFile(request, response, asset, { "content-type": TYPES[extname(asset)] ?? "application/octet-stream", "x-content-type-options": "nosniff" });
    }
    if (path !== "/" && !/^\/editor\/[0-9a-f-]{36}$/.test(path)) throw missing("There is nothing here.");
    return sendFile(request, response, join(WEB, "index.html"), { "content-type": TYPES[".html"]!, ...PAGE_HEADERS });
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (response.headersSent) return void response.destroy();
      if (error instanceof Conflict) return send(response, 409, { detail: { message: error.message, current: shape(error.current) } });
      if (error instanceof Refused) return send(response, error.status, { detail: error.detail });
      if (error instanceof z.ZodError) return send(response, 422, { detail: error.issues[0]?.message ?? "Invalid input." });
      if (error instanceof UserError) return send(response, 404, { detail: error.message });
      if (error instanceof OpError || error instanceof IsolateError || error instanceof DocumentInvalidError) return send(response, 422, { detail: error.message });
      console.error("[editor]", error);
      send(response, 500, { detail: "The local editor could not do that." });
    });
  });
  // The usual port keeps the panel sizes a browser remembers per address; a second Claude window takes any free one.
  const listen = (wanted: number) =>
    new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(wanted, "127.0.0.1", () => (server.off("error", reject), resolve()));
    });
  await listen(PORT).catch(() => listen(0));
  port = (server.address() as { port: number }).port;
  server.unref();
  return { url: (projectId) => `http://127.0.0.1:${port}/${projectId ? `editor/${projectId}` : ""}?key=${key}`, close: () => (server.closeAllConnections(), server.close()) };
}
