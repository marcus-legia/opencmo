/**
 * What Claude and the editor tab do to a project: open a video, apply edits, add media and words. The operations are
 * the web app's own (`runTool`, `applyOps`), on files instead of the database.
 */

import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";

import { addAsset, recordFor, type AssetRecord } from "@opencmo/clip-assets";
import { validate, type AssetInput, type ClipDocument } from "@opencmo/clip-doc";
import { mediaSources, readTranscriptText, type Transcript as RenderTranscript } from "@opencmo/clip-render";
import {
  applyOps, diffDocuments, keptRanges, MASTER_SRC, normalize, readCaptionState, remapTranscript, stamp, walk, writeCaptionState,
  type OpContext, type Transcript,
} from "@opencmo/editor-core";

import { runCheck, runTool, TOOL_SPECS, isWriteTool, type ToolOutcome, type ToolSpec } from "@/lib/agent/tools";
import type { AgentWorkspace, Applied } from "@/lib/agent/workspace";
import { generateProject } from "@/lib/editor/generate-project";
import type { RevisionSettings } from "@/lib/settings-schema";

import { describeFile, readSource, userFile } from "./media.ts";
import {
  addRevision, Conflict, createProject, hashOf, listProjects, listRevisions, patchProject, readProject, saveProject, saveTranscript,
  transcriptPath, UserError, type Author, type Project,
} from "./store.ts";

/** A write rebuilt this many times because the user kept editing under it gives up. */
const ATTEMPTS = 4;

// ------------------------------------------------------------------ files behind a document

export function fileOf(project: Project, src: AssetInput): string | null {
  if (src === MASTER_SRC) return project.master.file;
  if (typeof src !== "string") return null;
  const record = recordFor(project.manifest, src) as AssetRecord | undefined;
  return (record && (project.files[record.cloud?.mediaId ?? record.id]?.file ?? null)) || null;
}

export function readTranscript(project: Project, src: string): Transcript {
  const own = transcriptPath(project.id, src);
  if (own) return JSON.parse(readFileSync(own, "utf8")) as Transcript;
  const file = fileOf(project, src);
  if (!file) throw new UserError(`The captions file ${src} is missing.`);
  const record = recordFor(project.manifest, src) as AssetRecord;
  return normalize(readTranscriptText(readFileSync(file, "utf8"), record.mimeType) as Transcript);
}

export function contextOf(project: Project): OpContext {
  const cache = new Map<string, Transcript | null>();
  const read = (src: string) => {
    if (!cache.has(src)) {
      try {
        cache.set(src, readTranscript(project, src));
      } catch {
        cache.set(src, null);
      }
    }
    return cache.get(src) ?? null;
  };
  return {
    master: { width: project.master.width, height: project.master.height },
    readTranscript: async (path) => readTranscript(project, path),
    saveTranscript: async (transcript) => `assets/transcripts/${saveTranscript(project.id, transcript)}.json`,
    media: {
      duration: (src) => {
        if (src === MASTER_SRC) return project.master.duration;
        const record = typeof src === "string" ? recordFor(project.manifest, src) : undefined;
        return typeof record?.duration === "number" ? record.duration : null;
      },
      transcript: (src) => read(src) as RenderTranscript | null,
      transcriptFailed: (src) => read(src) === null,
    },
  };
}

/** Every file a render of `document` reads, by the `src` the document uses. */
export function renderInputs(project: Project, document: ClipDocument) {
  const media: { src: AssetInput; file: string }[] = [];
  const transcripts: { src: string; transcript: Transcript }[] = [];
  for (const { kind, src } of mediaSources(document)) {
    if (kind === "transcript") {
      if (typeof src === "string") transcripts.push({ src, transcript: readTranscript(project, src) });
      continue;
    }
    const file = fileOf(project, src);
    if (!file) throw new UserError(`The file for ${typeof src === "string" ? src : "a generated element"} is not on this computer. Remove that element or add the file again.`);
    media.push({ src, file });
  }
  return { media, transcripts };
}

// ------------------------------------------------------------------ opening

export type OpenOptions = { aspect?: "9:16" | "1:1" | "16:9"; layout?: "fit" | "fill"; name?: string; fresh?: boolean };

export async function openVideo(path: string, options: OpenOptions): Promise<{ project: Project; existing: boolean }> {
  const file = userFile(path);
  // Asking for the same video again means "go on", not "start over".
  const known = options.fresh || options.aspect || options.layout ? undefined : listProjects().find((item) => item.master.file === file);
  if (known) return { project: known, existing: true };
  const master = await readSource(file);
  const ratio = master.width / master.height;
  const aspect = options.aspect ?? (ratio > 1.2 ? "16:9" : ratio < 0.8 ? "9:16" : "1:1");
  const settings: RevisionSettings = {
    source_start: 0, source_end: master.duration, aspect, layout: options.layout ?? "fill", focus_x: 0.5, captions: true, headline: "", text_edits: [],
  };
  const document = generateProject({ settings, source: { width: master.width, height: master.height, duration: master.duration, offset: 0 }, hasTranscript: true });
  // Named now rather than when the tab opens: ids that appear later would look like an edit by the user.
  stamp(document);
  showCaptions(document, false);
  return { project: createProject(options.name?.trim() || basename(file, extname(file)), master, validate(document)), existing: false };
}

// ------------------------------------------------------------------ editing

/**
 * The captions layer is there from the start because it carries the cuts; until it has words it stays hidden, or the
 * timeline and `check` would report empty captions the user never asked for.
 */
function showCaptions(document: ClipDocument, shown: boolean): void {
  walk(document, ({ entity }) => {
    if (entity.kind !== "captions" || entity.source !== undefined || (entity.marks as { voiceover?: unknown } | undefined)?.voiceover) return;
    if (shown) delete entity.hidden;
    else entity.hidden = true;
  });
}

/** The web Assistant's workspace on a copy in memory: several operations run on it, then one save. */
class Draft implements AgentWorkspace {
  document: ClipDocument;
  constructor(readonly project: Project) {
    this.document = project.document;
  }
  read = async () => ({ version: this.project.version, document: this.document, manifest: this.project.manifest });
  opContext = async () => contextOf(this.project);
  apply = async (ops: unknown[]): Promise<Applied> => {
    const before = this.document;
    const applied = await applyOps(before, ops, contextOf(this.project));
    this.document = applied.document;
    return { changed: hashOf(before) !== hashOf(this.document), version: this.project.version, results: applied.results, before, after: this.document };
  };
}

/** Operations that need the web app's paid services or its stored captures. */
const CLOUD_ONLY = new Set(["add_proof", "apply_style", "generate_media", "add_generated", "add_voiceover", "add_explainer"]);
export const OPERATIONS: ToolSpec[] = TOOL_SPECS.filter((tool) => isWriteTool(tool.name) && !CLOUD_ONLY.has(tool.name));
const OPERATION_NAMES = new Set(OPERATIONS.map((tool) => tool.name));

export const read = (project: Project, tool: string, input: unknown): Promise<ToolOutcome> => runTool(tool, input, { workspace: new Draft(project) });
export const check = (project: Project) => runCheck(new Draft(project));

/** Rebuilds the change on the newest version when the user saved in between, so neither side loses work. */
async function change<T>(id: string, by: Author, label: string, build: (project: Project) => Promise<{ document: ClipDocument; value: T }>): Promise<{ project: Project; before: ClipDocument; value: T }> {
  for (let attempt = 1; ; attempt++) {
    const current = readProject(id);
    const { document, value } = await build(current);
    if (hashOf(document) === hashOf(current.document)) return { project: current, before: current.document, value };
    try {
      const project = saveProject(id, current.version, by, { document });
      addRevision(id, { kind: by === "claude" ? "agent" : "manual", label, document: current.document, after_hash: hashOf(project.document) });
      return { project, before: current.document, value };
    } catch (error) {
      if (!(error instanceof Conflict) || attempt === ATTEMPTS) throw error;
    }
  }
}

export type Operation = { op: string } & Record<string, unknown>;

/** All of `operations`, or none: a half-applied edit is harder to understand than a refused one. */
export async function edit(id: string, operations: Operation[], label: string) {
  const { project, before, value } = await change(id, "claude", label, async (current) => {
    const draft = new Draft(current);
    const done: string[] = [];
    for (const [index, { op, ...input }] of operations.entries()) {
      const refuse = (why: string) => new UserError(`Operation ${index + 1} (${op}) was refused, so nothing was changed. ${why}`);
      if (!OPERATION_NAMES.has(op)) throw refuse("There is no such operation here. Call list_operations.");
      const outcome = await runTool(op, input, { workspace: draft });
      if (!outcome.ok) throw refuse(outcome.content);
      done.push(outcome.summary);
    }
    return { document: draft.document, value: done };
  });
  return { version: project.version, done: value, delta: diffDocuments(before, project.document), check: await check(project) };
}

/** Takes back Claude's newest edit, only while the project is still exactly as that edit left it. */
export function undo(id: string): { version: number; undone: string } {
  const project = readProject(id);
  const now = hashOf(project.document);
  const revision = listRevisions(id).find((item) => item.kind === "agent" && item.after_hash === now);
  if (!revision) throw new UserError("There is no edit of yours to undo: the user has changed the project since, or nothing was edited. They can use Undo or Version history in the editor.");
  const saved = saveProject(id, project.version, "claude", { document: revision.document });
  return { version: saved.version, undone: revision.label ?? "Edit" };
}

/** Gives the video its words. Cuts made before stay: the captions are laid out again on what is left. */
export async function setTranscript(id: string, transcript: Transcript) {
  const { project } = await change(id, "claude", "Add transcript", async (current) => {
    const state = readCaptionState(current.document);
    if (!state?.window) throw new UserError("This project has no video with a captions layer to put words on.");
    const save = (words: Transcript) => `assets/transcripts/${saveTranscript(id, words)}.json`;
    const cutTranscript = state.removed.length ? save(remapTranscript(transcript, keptRanges(state.window, state.removed))) : undefined;
    const document = writeCaptionState(current.document, { base: save(transcript), removed: state.removed, cutTranscript });
    // Only the first words show the layer: captions the user turned off later stay off.
    if (state.base && !readTranscript(current, state.base).length) showCaptions(document, true);
    return { document, value: null };
  });
  return project;
}

// ------------------------------------------------------------------ library

/** Adds a file by reference: it stays where the user keeps it. */
export async function addMedia(id: string, path: string): Promise<AssetRecord> {
  const file = userFile(path);
  const mediaId = randomUUID();
  const { record, needsPreview } = await describeFile(file, mediaId);
  patchProject(id, (current) => ({ files: { ...current.files, [mediaId]: { file, needsPreview } } }));
  for (let attempt = 1; ; attempt++) {
    const current = readProject(id);
    const added = addAsset(current.manifest, record);
    try {
      saveProject(id, current.version, "claude", { manifest: added.manifest });
      return added.record as AssetRecord;
    } catch (error) {
      if (!(error instanceof Conflict) || attempt === ATTEMPTS) throw error;
    }
  }
}
