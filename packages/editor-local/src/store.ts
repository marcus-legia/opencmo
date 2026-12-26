/**
 * Projects on this computer: one folder per video under ~/.ferreto/editor. The user's video is only ever read, never
 * copied or changed.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Range, Word } from "./timeline.ts";

/** A sentence for the user or Claude, as opposed to a bug. */
export class UserError extends Error {}

export type Source = { file: string; width: number; height: number; duration: number; hasAudio: boolean; needsPreview: boolean };
export const ASPECTS = ["original", "16:9", "9:16", "1:1", "4:5"] as const;
export type Aspect = (typeof ASPECTS)[number];
export type Media = { name: string; type: "image" | "video" | "audio"; file: string; width?: number; height?: number; seconds?: number };
/** One piece of Remotion code on the video, in frames of the edit. */
export type Effect = { id: string; name: string; from: number; to: number; code: string; accent?: string; theme?: "blueprint" | "paper" };

/** What an edit changes, and what Undo brings back. */
export type Edit = { cuts: Range[]; effects: Effect[]; words: Word[]; aspect: Aspect; fit: "fill" | "fit"; media: Media[] };
export type Project = Edit & {
  id: string;
  name: string;
  version: number;
  updated_at: string;
  master: Source;
  /** What Claude is doing right now, for the open page. */
  activity: { text: string; at: string } | null;
  /** What the last change did, e.g. "Title". */
  last: string | null;
  can_undo: boolean;
  can_redo: boolean;
};
type Step = { label: string; edit: Edit };
type History = { past: Step[]; future: Step[] };

const ID = /^[0-9a-f-]{36}$/;
const MAX_STEPS = 50;

export const root = () => process.env.FERRETO_EDITOR_DIR?.trim() || join(homedir(), ".ferreto", "editor");

export function dirOf(id: string): string {
  // Ids reach here from the browser and from Claude: nothing else may name a folder.
  if (!ID.test(id)) throw new UserError("That project does not exist. Use list_projects.");
  return join(root(), id);
}
export const projectFile = (id: string) => join(dirOf(id), "project.json");
const historyFile = (id: string) => join(dirOf(id), "history.json");

/** Written beside and renamed over, so a crash never leaves half a file. */
export function writeJson(file: string, value: unknown): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  renameSync(temporary, file);
}

export function readProject(id: string): Project {
  const file = projectFile(id);
  if (!existsSync(file)) throw new UserError("That project does not exist. Use list_projects.");
  return JSON.parse(readFileSync(file, "utf8")) as Project;
}

export function listProjects(): Project[] {
  if (!existsSync(root())) return [];
  return readdirSync(root())
    .filter((id) => ID.test(id) && existsSync(projectFile(id)))
    .map(readProject)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function createProject(name: string, master: Source, frame: Pick<Edit, "aspect" | "fit">): Project {
  const id = randomUUID();
  for (const folder of ["media", "exports"]) mkdirSync(join(dirOf(id), folder), { recursive: true, mode: 0o700 });
  const project: Project = {
    id, name, version: 1, updated_at: new Date().toISOString(), master, ...frame,
    cuts: [], effects: [], words: [], media: [], activity: null, last: null, can_undo: false, can_redo: false,
  };
  writeJson(historyFile(id), { past: [], future: [] } satisfies History);
  writeJson(projectFile(id), project);
  return project;
}

/**
 * Two Claude windows are two processes on the same folder: a read and the write after it hold this lock, so one can
 * never drop the other's change. `work` is synchronous, so it is held for milliseconds; an older lock is a crash.
 */
function locked<T>(id: string, work: () => T): T {
  const lock = join(dirOf(id), "lock");
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
      if (age > 10_000) rmdirSync(lock);
      else if (attempt > 500) throw new UserError("This project is busy. Try again.");
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  try {
    return work();
  } finally {
    rmdirSync(lock);
  }
}

const editOf = ({ cuts, effects, words, aspect, fit, media }: Project): Edit => ({ cuts, effects, words, aspect, fit, media });
const readHistory = (id: string) => JSON.parse(readFileSync(historyFile(id), "utf8")) as History;

function save(current: Project, edit: Partial<Edit>, history: History, last: string | null): Project {
  const next: Project = {
    ...current, ...edit, version: current.version + 1, updated_at: new Date().toISOString(), activity: null, last,
    can_undo: history.past.length > 0, can_redo: history.future.length > 0,
  };
  writeJson(historyFile(current.id), history);
  writeJson(projectFile(current.id), next);
  return next;
}

/** One step of the edit, on top of whatever is stored now. `build` must not wait for anything. */
export function change(id: string, label: string, build: (current: Project) => Partial<Edit>): Project {
  return locked(id, () => {
    const current = readProject(id);
    const { past } = readHistory(id);
    return save(current, build(current), { past: [...past, { label, edit: editOf(current) }].slice(-MAX_STEPS), future: [] }, label);
  });
}

/** Steps back or forward, whoever made the change. */
export function step(id: string, direction: "undo" | "redo"): { project: Project; label: string } {
  return locked(id, () => {
    const current = readProject(id);
    const { past, future } = readHistory(id);
    const [from, to] = direction === "undo" ? [past, future] : [future, past];
    const target = from.at(-1);
    if (!target) throw new UserError(`There is nothing to ${direction}.`);
    from.pop();
    to.push({ label: target.label, edit: editOf(current) });
    return { project: save(current, target.edit, { past, future }, past.at(-1)?.label ?? null), label: target.label };
  });
}

/** Shown on the open page, not part of the edit. */
export function setActivity(id: string, text: string | null): void {
  locked(id, () => writeJson(projectFile(id), { ...readProject(id), activity: text ? { text, at: new Date().toISOString() } : null }));
}
