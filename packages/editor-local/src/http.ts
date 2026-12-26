/**
 * The page's own address on this computer. Listens on 127.0.0.1 only. Any website can send requests to that address,
 * so every request needs the key Claude hands out with the link, and must name this host.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { unwatchFile, watchFile } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, join } from "node:path";

import { z } from "zod";

import { openVideo, removeEffect } from "./edit.ts";
import { cancelExport, listTasks, readTask, startExport, type Task } from "./exporter.ts";
import { fileIn, HERE, missing, Refused, SCENE, sendFile } from "./files.ts";
import { previewKey, previewOf } from "./media.ts";
import { sceneOf } from "./render.ts";
import { listProjects, projectFile, readProject, step, UserError, type Project } from "./store.ts";

const WEB = join(HERE, "web");
const PORT = 4870;
const MAX_JSON = 1 << 20;
const ID = "[0-9a-f-]{36}";

const taskView = (task: Task) => ({ id: task.id, status: task.status, progress: task.progress, error: task.error, file: task.file });
export type View = ReturnType<typeof view>;
/** All the page knows about a project. */
function view(project: Project) {
  const task = listTasks(project.id)[0];
  return {
    id: project.id, name: project.name, version: project.version, activity: project.activity, last: project.last, can_undo: project.can_undo, can_redo: project.can_redo,
    folder: project.master.file.slice(0, -basename(project.master.file).length), scene: sceneOf(project), export: task ? taskView(task) : null,
  };
}

async function api(method: string, path: string, body: () => Promise<unknown>): Promise<unknown> {
  if (method === "GET" && path === "/projects") return listProjects().map((project) => ({ id: project.id, name: project.name, updated_at: project.updated_at }));
  if (method === "POST" && path === "/projects") return { id: (await openVideo(z.object({ path: z.string().min(1).max(4096) }).parse(await body()).path, {})).project.id };
  const [, id, action] = new RegExp(`^/projects/(${ID})(?:/([a-z-]+))?$`).exec(path) ?? [];
  if (!id) throw missing("There is nothing here.");
  const project = readProject(id);
  if (method === "GET" && !action) return view(project);
  // Answers once the picture for this version can be played: after a cut that takes a moment.
  if (method === "GET" && action === "ready") return previewOf(project).then(() => ({ ok: true }));
  if (method !== "POST") throw missing("There is nothing here.");
  switch (action) {
    case "undo":
    case "redo":
      return view(step(id, action).project);
    case "remove-effect":
      return view(removeEffect(id, z.object({ effect_id: z.string().max(40) }).parse(await body()).effect_id));
    case "export":
      return taskView(await startExport(project));
    case "cancel-export":
      return taskView(cancelExport(id, z.object({ export_id: z.string() }).parse(await body()).export_id));
  }
  throw missing("There is nothing here.");
}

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

/** Only the frame that plays the video may evaluate code, and neither page can reach another address. */
const policy = (script: string, framed: string) => ({
  "content-security-policy": `default-src 'self'; script-src ${script}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors ${framed}; base-uri 'none'; form-action 'none'`,
  "referrer-policy": "no-referrer",
});

/** Tells an open page that something changed. Watching the file also covers another Claude window, which is another process. */
function events(request: IncomingMessage, response: ServerResponse, project: Project): void {
  const file = projectFile(project.id);
  response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive" });
  const changed = () => response.write("data: changed\n\n");
  changed();
  watchFile(file, { interval: 300 }, changed);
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

    if (path.startsWith("/api/")) {
      const watched = new RegExp(`^/api/projects/(${ID})/events$`).exec(path);
      if (watched) return events(request, response, readProject(watched[1]!));
      const made = new RegExp(`^/api/projects/(${ID})/exports/(${ID})$`).exec(path);
      if (made) {
        const task = readTask(made[1]!, made[2]!);
        if (task.status !== "done") throw missing("That export is not ready.");
        return sendFile(request, response, task.file, { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(task.file))}` });
      }
      return send(response, 200, await api(request.method ?? "GET", path.slice(4), () => readBody(request)));
    }
    const media = new RegExp(`^/public/(footage|media)/(${ID})/([a-z0-9-]{1,40})$`).exec(path);
    if (media) {
      const project = readProject(media[2]!);
      // The name of the picture changes with the cuts; an old one is a page that has not caught up yet.
      const file = media[1] === "media" ? project.media.find((item) => item.name === media[3])?.file : media[3] === previewKey(project) ? await previewOf(project) : null;
      if (!file) throw missing("That file is not in this project.");
      return sendFile(request, response, file);
    }
    if (path === "/player") return sendFile(request, response, join(WEB, "player.html"), policy("'self' 'unsafe-eval'", "'self'"));
    const asset = path.startsWith("/public/") ? fileIn(SCENE, path) : path.endsWith(".html") ? null : fileIn(WEB, path);
    if (asset) return sendFile(request, response, asset);
    if (path !== "/" && !new RegExp(`^/editor/${ID}$`).test(path)) throw missing("There is nothing here.");
    return sendFile(request, response, join(WEB, "index.html"), policy("'self'", "'none'"));
  };

  const server: Server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (response.headersSent) return void response.destroy();
      if (error instanceof Refused) return send(response, error.status, { detail: error.detail });
      if (error instanceof z.ZodError) return send(response, 422, { detail: error.issues[0]?.message ?? "Invalid input." });
      if (error instanceof UserError) return send(response, 422, { detail: error.message });
      console.error("[editor]", error);
      send(response, 500, { detail: "The editor could not do that." });
    });
  });
  // A second Claude window takes any free port.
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
