/**
 * Exports and looks, drawn by `@opencmo/clip-export` in a process of its own: a render takes minutes and up to 2 GB,
 * and must not stop because Claude was closed. The task file is the only thing both sides share.
 */

import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import type { ClipDocument } from "@opencmo/clip-doc";
import type { LookResult } from "../../clip-export/src/look.ts";

import { requireFfmpeg } from "./media.ts";
import { renderInputs } from "./project.ts";
import { dirOf, UserError, writeJson, type Project } from "./store.ts";

const run = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER = join(HERE, "worker.mjs");
export const FONTS = join(HERE, "fonts");

export type Task = {
  id: string;
  project_id: string;
  status: "running" | "done" | "failed" | "cancelled";
  progress: number | null;
  error: string | null;
  /** The finished video, or where it will be. */
  file: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  created_at: string;
  finished_at: string | null;
  pid: number | null;
};

const taskFile = (projectId: string, id: string) => {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new UserError("That export does not exist.");
  return join(dirOf(projectId), "exports", `${id}.json`);
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
};

export function readTask(projectId: string, id: string): Task {
  const file = taskFile(projectId, id);
  if (!existsSync(file)) throw new UserError("That export does not exist.");
  const task = JSON.parse(readFileSync(file, "utf8")) as Task;
  // The computer slept or restarted in the middle: say so instead of "running" forever.
  if (task.status === "running" && task.pid !== null && !alive(task.pid)) {
    // It may have finished between the read and the check.
    const again = JSON.parse(readFileSync(file, "utf8")) as Task;
    return again.status === "running" ? { ...again, status: "failed", error: "The export stopped before it finished. Start it again." } : again;
  }
  return task;
}

export const listTasks = (projectId: string): Task[] =>
  readdirSync(join(dirOf(projectId), "exports"))
    .filter((name) => /^[0-9a-f-]{36}\.json$/.test(name))
    .map((name) => readTask(projectId, name.slice(0, -5)))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

/** A name nobody uses yet: an export never replaces a file. */
function freePath(wanted: string): string {
  const stem = wanted.slice(0, -extname(wanted).length);
  for (let index = 1; ; index++) {
    const file = index === 1 ? wanted : `${stem}-${index}.mp4`;
    if (!existsSync(file)) return file;
  }
}

/** Where the export goes: beside the user's video unless they named a place. */
export function outputPath(project: Project, asked: string | undefined, suffix = "edited"): string {
  const source = project.master.file;
  if (!asked) return freePath(join(dirname(source), `${basename(source, extname(source))}-${suffix}.mp4`));
  const file = resolve(dirname(source), asked.trim().replace(/^~(?=$|[\\/])/, homedir()));
  if (extname(file).toLowerCase() !== ".mp4") throw new UserError("The export is an MP4: give a path that ends in .mp4.");
  if (!existsSync(dirname(file))) throw new UserError(`There is no folder ${dirname(file)}.`);
  if (existsSync(file)) throw new UserError(`${file} already exists. Choose another name.`);
  return file;
}

export async function startExport(project: Project, document: ClipDocument, options: { out?: string; resolution?: 720 | 1080; suffix?: string } = {}): Promise<Task> {
  await requireFfmpeg();
  const { media, transcripts } = renderInputs(project, document);
  const file = outputPath(project, options.out, options.suffix);
  const id = randomUUID();
  const work = join(dirOf(project.id), "exports", id);
  mkdirSync(work, { recursive: true });
  const task: Task = {
    id, project_id: project.id, status: "running", progress: null, error: null, file, width: null, height: null, duration: null,
    created_at: new Date().toISOString(), finished_at: null, pid: null,
  };
  writeJson(taskFile(project.id, id), task);
  const job = {
    document, media, fonts: FONTS, resolution: options.resolution ?? 1080, out: join(dirname(file), `.${basename(file, ".mp4")}-${id.slice(0, 8)}.partial.mp4`),
    transcripts: transcripts.map(({ src, transcript }, index) => {
      const path = join(work, `transcript-${index}.json`);
      writeFileSync(path, JSON.stringify(transcript));
      return { src, file: path };
    }),
  };
  writeJson(join(work, "job.json"), job);
  const child = spawn(process.execPath, [WORKER, "export", taskFile(project.id, id), work], { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", (error) => writeJson(taskFile(project.id, id), { ...task, status: "failed", error: error.message }));
  child.unref();
  return task;
}

export function cancelExport(projectId: string, id: string): Task {
  const task = readTask(projectId, id);
  if (task.status !== "running") return task;
  if (task.pid !== null) {
    try {
      // The render's own ffmpeg processes are in its group. Windows has no groups.
      process.kill(process.platform === "win32" ? task.pid : -task.pid, "SIGTERM");
    } catch {
      // It finished on its own just now.
    }
  }
  const cancelled: Task = { ...task, status: "cancelled", finished_at: new Date().toISOString() };
  writeJson(taskFile(projectId, id), cancelled);
  const job = join(dirOf(projectId), "exports", id, "job.json");
  if (existsSync(job)) rmSync((JSON.parse(readFileSync(job, "utf8")) as { out: string }).out, { force: true });
  return cancelled;
}

/** Frames of the project exactly as the export draws them, or colour numbers, or frames of one file (`lookJob`). */
export async function look(project: Project, request: Record<string, unknown>): Promise<Exclude<LookResult, { error: string }>> {
  await requireFfmpeg();
  const work = mkdtempSync(join(tmpdir(), "ferreto-look-"));
  try {
    const { media, transcripts } = renderInputs(project, project.document);
    const files = transcripts.map(({ src, transcript }, index) => {
      const file = join(work, `transcript-${index}.json`);
      writeFileSync(file, JSON.stringify(transcript));
      return { src, file };
    });
    const job = join(work, "look.json");
    writeFileSync(job, JSON.stringify({ document: project.document, media, transcripts: files, fonts: FONTS, ...request }));
    const { stdout } = await run(process.execPath, [WORKER, "look", job], { maxBuffer: 64 << 20 });
    const result = JSON.parse(stdout) as LookResult;
    if ("error" in result) throw new UserError(result.error);
    return result;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
