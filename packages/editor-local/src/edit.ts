/** What Claude and the page do to a project. Each function is one step of Undo. */

import { randomUUID } from "node:crypto";
import { basename, extname } from "node:path";

import { compileScene } from "../../clip-motion/src/code/compile.ts";
import { MotionCodeFailure } from "../../clip-motion/src/errors.ts";
import { ASSET_NAME } from "../../clip-motion/src/job.ts";
import { readMedia, readSource, userFile } from "./media.ts";
import { change, createProject, listProjects, UserError, type Aspect, type Effect, type Project } from "./store.ts";
import { FPS, keptSpans, lengthOf, tidy, toEdited, toFrame, toSource, type Range, type Word } from "./timeline.ts";

export const spansOf = (project: Pick<Project, "master" | "cuts">) => keptSpans(project.master.duration, project.cuts);
export const framesOf = (project: Pick<Project, "master" | "cuts">) => lengthOf(spansOf(project));

const RATIOS: Record<Exclude<Aspect, "original">, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 };

/** The frame the code draws in: 1080 pixels on the short side, whatever the original is. */
export function frameOf(project: Pick<Project, "master" | "aspect">): { width: number; height: number } {
  const ratio = project.aspect === "original" ? project.master.width / project.master.height : RATIOS[project.aspect];
  const even = (value: number) => Math.round(value / 2) * 2;
  return ratio >= 1 ? { width: even(1080 * ratio), height: 1080 } : { width: 1080, height: even(1080 / ratio) };
}

export type OpenOptions = { aspect?: Aspect; fit?: "fill" | "fit"; name?: string; fresh?: boolean };

export async function openVideo(path: string, options: OpenOptions): Promise<{ project: Project; existing: boolean }> {
  const file = userFile(path);
  // Asking for the same video again means "go on", not "start over".
  const known = options.fresh ? undefined : listProjects().find((item) => item.master.file === file);
  if (known) return { project: known, existing: true };
  const master = await readSource(file);
  return { project: createProject(options.name?.trim() || basename(file, extname(file)), master, { aspect: options.aspect ?? "original", fit: options.fit ?? "fill" }), existing: false };
}

export const setFrame = (id: string, aspect: Aspect, fit: "fill" | "fit" | undefined) =>
  change(id, `Frame ${aspect}`, (current) => ({ aspect, fit: fit ?? current.fit }));

/** Cuts parts of the original. Effects stay on the moment they were made for; one whose moment is gone goes with it. */
export function cut(id: string, ranges: Range[], replace: boolean): { project: Project; dropped: string[] } {
  let dropped: string[] = [];
  const project = change(id, "Cuts", (current) => {
    const cuts = tidy([...(replace ? [] : current.cuts), ...ranges], current.master.duration);
    const before = spansOf(current);
    const after = keptSpans(current.master.duration, cuts);
    if (!lengthOf(after)) throw new UserError("That would cut the whole video.");
    const effects = current.effects.map((effect) => ({ ...effect, from: toEdited(after, toSource(before, effect.from)), to: toEdited(after, toSource(before, effect.to - 1)) + 1 }));
    dropped = effects.filter((effect) => effect.to - effect.from < 2).map((effect) => effect.name);
    return { cuts, effects: effects.filter((effect) => effect.to - effect.from >= 2) };
  });
  return { project, dropped };
}

export const setWords = (id: string, words: Word[]) => change(id, "Transcript", () => ({ words }));

export async function addMedia(id: string, path: string, name: string | undefined): Promise<Project["media"][number]> {
  const file = userFile(path);
  const wanted = (name ?? basename(file, extname(file))).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 28) || "file";
  if (!ASSET_NAME.test(wanted)) throw new UserError("Give the file a short name of letters and digits.");
  const media = await readMedia(file, wanted);
  change(id, `Add ${wanted}`, (current) => {
    // The code finds a file by its name: the same file again replaces itself, another one gets a number.
    while (current.media.some((item) => item.name === media.name && item.file !== file)) media.name = `${wanted}-${Number(/-(\d+)$/.exec(media.name)?.[1] ?? 1) + 1}`;
    return { media: [...current.media.filter((item) => item.name !== media.name), media] };
  });
  return media;
}

export type EffectInput = { effect_id?: string; name?: string; start?: number; end?: number; code?: string; accent?: string; theme?: Effect["theme"] };

/** Compiled and checked before it is stored, so what is on the page always runs. */
export function compile(code: string): string {
  try {
    return compileScene(code);
  } catch (error) {
    if (error instanceof MotionCodeFailure) throw new UserError(`The code was refused. ${error.message}`);
    throw error;
  }
}

export function planEffect(current: Project, input: EffectInput): Effect {
  const old = input.effect_id ? current.effects.find((effect) => effect.id === input.effect_id) : undefined;
  if (input.effect_id && !old) throw new UserError(`There is no effect ${input.effect_id}. get_project lists them.`);
  const code = input.code?.trim() ?? old?.code;
  const name = input.name?.trim() || old?.name;
  if (!code || !name) throw new UserError("A new effect needs a name and code.");
  const total = framesOf(current);
  const from = input.start === undefined ? (old?.from ?? 0) : toFrame(input.start);
  const to = Math.min(total, input.end === undefined ? (old ? old.to + (from - old.from) : total) : toFrame(input.end));
  if (from >= total) throw new UserError(`The edit is ${(total / FPS).toFixed(1)} seconds long: this starts after its end.`);
  if (to - from < 2) throw new UserError("The effect must end after it starts.");
  compile(code);
  return { id: old?.id ?? randomUUID().slice(0, 8), name, from, to, code, accent: input.accent ?? old?.accent, theme: input.theme ?? old?.theme };
}

/** Order is depth: a changed effect keeps its place, a new one goes on top. */
export const saveEffect = (id: string, effect: Effect) =>
  change(id, effect.name, (current) => ({ effects: current.effects.some((item) => item.id === effect.id) ? current.effects.map((item) => (item.id === effect.id ? effect : item)) : [...current.effects, effect] }));

export const removeEffect = (id: string, effectId: string) =>
  change(id, "Remove effect", (current) => {
    if (!current.effects.some((effect) => effect.id === effectId)) throw new UserError(`There is no effect ${effectId}.`);
    return { effects: current.effects.filter((effect) => effect.id !== effectId) };
  });
