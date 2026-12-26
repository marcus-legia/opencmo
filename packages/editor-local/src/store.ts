/**
 * Projects on this computer: one folder per video under ~/.ferreto/editor. The user's video is only ever read, never
 * copied or changed. Plays the part `editor_projects`, `editor_revisions` and `editor_transcripts` play on the web.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Manifest } from "@opencmo/clip-assets";
import { canonicalJson, validate, type ClipDocument } from "@opencmo/clip-doc";
import type { Transcript } from "@opencmo/editor-core";

/** A sentence for the user or Claude, as opposed to a bug. */
export class UserError extends Error {}
export class Conflict extends Error {
  constructor(readonly current: Project) {
    super("This clip was changed somewhere else.");
  }
}

export type Author = "claude" | "editor";
export type Source = { file: string; width: number; height: number; duration: number; hasAudio: boolean; needsPreview: boolean };
export type Project = {
  id: string;
  name: string;
  version: number;
  saved_by: Author;
  updated_at: string;
  document: ClipDocument;
  original: ClipDocument;
  manifest: Manifest;
  master: Source;
  /** Library files by media id: where the bytes are on this computer. */
  files: Record<string, { file: string; needsPreview: boolean }>;
};
export type Revision = { id: string; number: number; kind: "agent" | "manual" | "export"; label: string | null; created_at: string; document: ClipDocument;
  /** Claude's edits: fingerprint of the document right after, so Undo can tell the user has not edited since. */
  after_hash?: string;
};

export const TRANSCRIPT = "assets/transcript.json";
const EDITED = /^assets\/transcripts\/([0-9a-f]{64})\.json$/;
const ID = /^[0-9a-f-]{36}$/;
const MAX_REVISIONS = 100;

export const root = () => process.env.FERRETO_EDITOR_DIR?.trim() || join(homedir(), ".ferreto", "editor");
export const hashOf = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex");

export function dirOf(id: string): string {
  // Ids reach here from the browser and from Claude: nothing else may name a folder.
  if (!ID.test(id)) throw new UserError("That project does not exist. Use list_projects.");
  return join(root(), id);
}
export const projectFile = (id: string) => join(dirOf(id), "project.json");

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

export function createProject(name: string, master: Source, document: ClipDocument): Project {
  const id = randomUUID();
  for (const folder of ["transcripts", "revisions", "media", "exports"]) mkdirSync(join(dirOf(id), folder), { recursive: true, mode: 0o700 });
  const project: Project = {
    id, name, version: 1, saved_by: "claude", updated_at: new Date().toISOString(), document, original: document,
    manifest: { version: 1, folders: [], assets: [] }, master, files: {},
  };
  // Empty until the video is transcribed: the captions layer that reads it is also what carries the cuts.
  writeJson(join(dirOf(id), "transcript.json"), []);
  writeJson(projectFile(id), project);
  return project;
}

/**
 * Two Claude windows are two processes on the same folder: a read and the write after it hold this lock, so one can
 * never drop the other's version. `work` is synchronous, so it is held for milliseconds; an older lock is a crash.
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

export type Change = { document?: ClipDocument; manifest?: Manifest; files?: Project["files"]; name?: string };

/** Saves on top of `expected`, or throws Conflict with what is stored now. */
export function saveProject(id: string, expected: number, by: Author, change: Change): Project {
  const document = change.document ? { document: validate(change.document) } : {};
  return locked(id, () => {
    const current = readProject(id);
    if (current.version !== expected) throw new Conflict(current);
    const next: Project = { ...current, ...change, ...document, version: current.version + 1, saved_by: by, updated_at: new Date().toISOString() };
    writeJson(projectFile(id), next);
    return next;
  });
}

/** Names and file locations are not part of what the editor tab holds, so they do not bump the version it saves against. */
export function patchProject(id: string, patch: (current: Project) => Pick<Change, "files" | "name">): Project {
  return locked(id, () => {
    const current = readProject(id);
    const next = { ...current, ...patch(current) };
    writeJson(projectFile(id), next);
    return next;
  });
}

// ------------------------------------------------------------------ transcripts

export const transcriptFile = (id: string, hash?: string) => {
  if (hash !== undefined && !/^[0-9a-f]{64}$/.test(hash)) throw new UserError("That transcript does not exist.");
  return hash ? join(dirOf(id), "transcripts", `${hash}.json`) : join(dirOf(id), "transcript.json");
};

/** The file behind a captions `src`: the video's own transcript or an edited copy; null for a library file. */
export function transcriptPath(id: string, src: string): string | null {
  if (src === TRANSCRIPT) return transcriptFile(id);
  const hash = EDITED.exec(src)?.[1];
  return hash ? transcriptFile(id, hash) : null;
}

export function saveTranscript(id: string, transcript: Transcript): string {
  const hash = createHash("sha256").update(JSON.stringify(transcript)).digest("hex");
  const file = transcriptFile(id, hash);
  if (!existsSync(file)) writeJson(file, transcript);
  return hash;
}

// ------------------------------------------------------------------ revisions

export function listRevisions(id: string): Revision[] {
  const folder = join(dirOf(id), "revisions");
  return readdirSync(folder)
    .filter((name) => /^\d{6}\.json$/.test(name))
    .sort()
    .reverse()
    .slice(0, MAX_REVISIONS)
    .map((name) => JSON.parse(readFileSync(join(folder, name), "utf8")) as Revision);
}

export function addRevision(id: string, revision: Pick<Revision, "kind" | "label" | "document" | "after_hash">): Revision {
  return locked(id, () => {
    const number = (listRevisions(id)[0]?.number ?? 0) + 1;
    const row: Revision = { id: randomUUID(), number, created_at: new Date().toISOString(), ...revision };
    writeJson(join(dirOf(id), "revisions", `${String(number).padStart(6, "0")}.json`), row);
    return row;
  });
}
