/**
 * Writer's `draft()` (`writer.md` §4): write → code checks → one fix round with what they found → code checks again. It
 * must pass or the run fails with the reasons, so nothing broken reaches a card. Posts have their own path
 * (`post-writer.ts`).
 *
 * The model call is the job's `think` (Ferreto's model, or the fake in CI), so a writer kind runs the same way in
 * every job that orders it.
 */

import type { z } from "zod";

import type { AgentId } from "../agents/registry";
import { checkRules, normalizeNumber } from "../jobs/context";
import { promptVersion } from "../jobs/edit-taxonomy";
import { LlmError } from "../jobs/llm-error";
import type { ThinkOptions } from "../jobs/think";
import type { CheckRules } from "../jobs/check-post";
import { captionText, checkCaption, checkYoutube, cleanHashtags } from "./checks";
import { writerData } from "./context";
import { CAPTION_SYSTEM, YOUTUBE_SYSTEM } from "./prompts";
import {
  CaptionDraftSchema,
  YoutubeDraftSchema,
  type ProfileFor,
  type VideoSource,
  type Writer,
  type WriterBrief,
  type WriterContext,
  type WriterKind,
  type WriterOutput,
  type WriterProfile,
} from "./types";

export type WriterThink = <S extends z.ZodType>(opts: ThinkOptions<S>) => Promise<z.infer<S>>;

export type WriterDeps = {
  think: WriterThink;
  /** The registry agent that writes this kind for this profile. */
  agentFor: (kind: WriterKind, profile: WriterProfile | null) => AgentId;
  /**
   * False when a fix round must not run: the fake writes fixed text. A failed check then fails the run with its
   * reasons.
   */
  canFix: boolean;
  onUsage?: ThinkOptions<z.ZodType>["onUsage"];
  /** Added to every call's label, so one run writing for several edits keeps each call apart in the logs. */
  labelSuffix?: string;
};

const FAILURE = "We could not write this. Try again in a minute.";

/** The prompt version per kind, recorded with what it wrote (`gen.prompt_version`). */
export function writerPromptVersion(kind: WriterKind): string {
  const system = { caption: CAPTION_SYSTEM, youtube: YOUTUBE_SYSTEM }[kind];
  return promptVersion(system);
}

/** Numbers the founder's documents hold, plus those said in the video a caption is written for. */
export function rulesFor(context: WriterContext, video?: VideoSource): CheckRules {
  const rules: CheckRules = { ...checkRules(context.documents), ...(context.allowSlop ? { allowSlop: context.allowSlop } : {}) };
  for (const raw of video?.transcript.match(/\d[\d,.]*/g) ?? []) rules.known.add(normalizeNumber(raw));
  return rules;
}

function videoBlock(video: VideoSource): string {
  const hook = video.hook ? `\nfirst line said: ${video.hook}` : "";
  const draft = video.scriptCaption ? `\n<script_caption>${video.scriptCaption}</script_caption>` : "";
  return `<video kind="${video.kind}" seconds="${Math.round(video.seconds)}">\ntitle: ${video.title}${hook}\ntranscript: ${video.transcript || "(no speech)"}${draft}\n</video>`;
}

function briefBlock(kind: WriterKind, brief: WriterBrief): string {
  switch (kind) {
    case "caption":
      return `${videoBlock((brief as WriterBrief<"caption">).video)}\n\nWrite the caption for this platform.`;
    case "youtube":
      return `${videoBlock((brief as WriterBrief<"youtube">).video)}\n\nWrite the title and description.`;
  }
}

/** CI stand-ins: plain text with no stock pattern, from the brief alone. */
function fakeOutput(kind: WriterKind, profile: WriterProfile | null, brief: WriterBrief, product: string, context: WriterContext): unknown {
  switch (kind) {
    case "caption": {
      const video = (brief as WriterBrief<"caption">).video;
      const tags = ["buildinpublic", "founder", "saas", "startup", "indiehacker"].slice(0, profile?.hashtags ?? 0);
      return { text: `${video.hook || video.title}\n\nWatch to the end to see how ${product} does it.`, hashtags: tags, rationale: "Leads with the video's own first line." };
    }
    case "youtube": {
      const video = (brief as WriterBrief<"youtube">).video;
      return {
        title: video.title.slice(0, 90),
        description: `${video.hook || video.title}\nA walk through ${product}, recorded by the founder.\n\nThis video shows ${video.title.toLowerCase()}.`,
        hashtags: ["buildinpublic"].slice(0, profile?.hashtags ?? 0),
        rationale: "Says what the video shows in the words people search with.",
      };
    }
  }
}

type Spec = { schema: z.ZodType; system: string; label: string; title: string };

function spec(kind: WriterKind, profile: WriterProfile | null): Spec {
  switch (kind) {
    case "caption":
      return { schema: CaptionDraftSchema, system: CAPTION_SYSTEM, label: `write_caption_${profile?.id}`, title: `Write the ${profile?.id} caption for a video` };
    case "youtube":
      return { schema: YoutubeDraftSchema, system: YOUTUBE_SYSTEM, label: "write_youtube", title: "Write the YouTube title and description for a video" };
  }
}

/** Code problems of one output. */
function problemsOf(kind: WriterKind, profile: WriterProfile | null, output: unknown, rules: CheckRules): string[] {
  switch (kind) {
    case "caption":
      return checkCaption(output as z.infer<typeof CaptionDraftSchema>, profile!, rules);
    case "youtube":
      return checkYoutube(output as z.infer<typeof YoutubeDraftSchema>, profile!, rules);
  }
}

function fixPrompt(output: unknown, problems: string[]): string {
  return `This draft had problems. Write it again, fixing each problem and keeping what worked.\n\n<draft>${JSON.stringify(output)}</draft>\n<problems>${problems.join(" ")}</problems>`;
}

function finish<K extends WriterKind>(kind: K, profile: WriterProfile | null, output: unknown, rules: CheckRules): WriterOutput<K> {
  const found = problemsOf(kind, profile, output, rules);
  if (found.length) throw new LlmError(`The draft failed our checks. ${found.join(" ")}`.slice(0, 480));
  switch (kind) {
    case "caption": {
      const caption = output as z.infer<typeof CaptionDraftSchema>;
      return { text: caption.text.trim(), hashtags: cleanHashtags(caption.hashtags), rationale: caption.rationale } as WriterOutput<K>;
    }
    case "youtube": {
      const youtube = output as z.infer<typeof YoutubeDraftSchema>;
      return { title: youtube.title.trim(), description: youtube.description.trim(), hashtags: cleanHashtags(youtube.hashtags), rationale: youtube.rationale } as WriterOutput<K>;
    }
    default:
      throw new Error(`No writer for ${kind}.`);
  }
}

/** A caption as published (text + hashtags), for cards that show one string. */
export { captionText };

export function createWriter(deps: WriterDeps): Writer {
  return {
    async draft<K extends WriterKind>(kind: K, profile: ProfileFor<K>, brief: WriterBrief<K>, context: WriterContext): Promise<WriterOutput<K>> {
      const wanted = kind;
      if (profile?.kind !== wanted) throw new Error(`A ${kind} needs a ${wanted} profile, got ${profile ? profile.kind : "none"}.`);
      const p = profile as WriterProfile | null;
      const rules = rulesFor(context, (brief as WriterBrief<"caption">).video);
      const product = typeof context.documents.product?.name === "string" && context.documents.product.name ? context.documents.product.name : "our product";
      const { schema, system, label, title } = spec(kind, p);
      const data = writerData(context, p, briefBlock(kind, brief));
      const agent = deps.agentFor(kind, p);
      const ask = (prompt: string, round: string) =>
        deps.think({ agent, system, prompt, schema, label: `${label}${deps.labelSuffix ?? ""}${round}`, title, failure: FAILURE, fake: () => fakeOutput(kind, p, brief, product, context), ...(deps.onUsage ? { onUsage: deps.onUsage } : {}) });

      let output: unknown = await ask(data, "");
      const problems = problemsOf(kind, p, output, rules);
      if (deps.canFix && problems.length) output = await ask(`${data}\n\n${fixPrompt(output, problems)}`, "_fix");
      return finish(kind, p, output, rules);
    },
  };
}
