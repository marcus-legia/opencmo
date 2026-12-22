/**
 * The model that writes a post, behind one small interface, so it can be swapped without touching the job
 * (owner, 2026-12-22: "engineer làm sao thay đổi dễ nhất").
 *
 * To add a model: write a `PostWriter`, list it in `POST_WRITER_MODELS`, set `POST_WRITER=<id>` on the server. The
 * job, the checks, the first lines and the card stay as they are. A writer may ignore the long prompt and read only
 * `spark` (a model trained on one-line briefs), answer in plain text, or return several texts: `writePost` keeps the
 * first that passes the code checks. Whatever it cannot do, Claude does: a format it says no to, an outage, or a
 * batch where nothing passes. So a new model can only add posts, never lose one.
 */

import { z } from "zod";

import type { AgentId } from "../agents/registry";
import type { ThinkOptions } from "../jobs/think";

export type PostBrief = {
  /** The registry agent, which decides Claude's model and key. */
  agent: AgentId;
  /** The platform's name, for logs. */
  label: string;
  /** What the post says, in 8 to 18 words: the whole brief for a small model. */
  spark: string;
  /** The format's id (`POST_FORMATS`), null when the post has none. */
  format: string | null;
  system: string;
  /** Everything a large model reads: platform, rules, voice, documents, material, format and spark. */
  prompt: string;
  /** CI stand-in for the text. */
  fake?: () => string;
};

export type Think = <S extends z.ZodType>(opts: ThinkOptions<S>) => Promise<z.infer<S>>;
export type Written = { texts: string[]; rationale?: string; model: string | null };

export interface PostWriter {
  id: string;
  /** False for a format this model was never trained on; Claude writes that one. */
  canWrite(brief: PostBrief): boolean;
  /** `fix` is the rewrite round: the text it wrote and what was wrong with it. */
  write(brief: PostBrief, think: Think, fix?: { text: string; problems: string[] }): Promise<Written>;
}

export const PostTextSchema = z.object({
  text: z.string().describe("The full post, ready to publish as is"),
  rationale: z.string().describe("One sentence: why this post now, citing the strategy or calendar item"),
});

const fixNote = (fix: { text: string; problems: string[] }) =>
  `\n\nThis draft had problems. Write it again, fixing each one and keeping what worked.\n\n<draft>${fix.text}</draft>\n<problems>${fix.problems.join(" ")}</problems>`;

export const claudeWriter: PostWriter = {
  id: "claude",
  canWrite: () => true,
  async write(brief, think, fix) {
    let model: string | null = null;
    const fake = brief.fake;
    const answer = await think({
      title: `Write a ${brief.label} post: "${brief.spark.slice(0, 120)}"`,
      agent: brief.agent,
      system: brief.system,
      prompt: `${brief.prompt}${fix ? fixNote(fix) : ""}`,
      schema: PostTextSchema,
      ...(fake ? { fake: () => ({ text: fake(), rationale: "From today's item in your calendar." }) } : {}),
      onUsage: (usage) => {
        model = usage.model;
      },
      label: fix ? "fix_post" : "draft_post",
      failure: "We could not write this post. Try again in a minute.",
    });
    return { texts: [answer.text], rationale: answer.rationale, model };
  },
};

/** Every model that can write posts, by the name `POST_WRITER` takes. */
export const POST_WRITER_MODELS: Readonly<Record<string, PostWriter>> = { claude: claudeWriter };

/** The writer the server is set to; Claude when unset or unknown. */
export function chosenWriter(env: NodeJS.ProcessEnv = process.env): PostWriter {
  const name = env.POST_WRITER?.trim() || "claude";
  const writer = Object.hasOwn(POST_WRITER_MODELS, name) ? POST_WRITER_MODELS[name] : undefined;
  if (!writer) console.error(`[cmo] POST_WRITER="${name}" is not a writer we have; Claude writes instead`);
  return writer ?? claudeWriter;
}

export type PostWriting = {
  think: Think;
  /** What stops a post: the platform's limit, invented facts, product rules. */
  check: (text: string) => string[];
  /** What a rewrite should improve but never refuses the post. */
  advise?: (text: string) => string[];
  writer?: PostWriter;
  /** False where a rewrite would return the same text (the CI stand-in). */
  canFix?: boolean;
};

export type WrittenPost = { text: string; rationale: string; model: string | null; writer: string; problems: string[] };

/** One finished post. `problems` is empty when it may be used; otherwise the caller refunds. */
export async function writePost(brief: PostBrief, opts: PostWriting): Promise<WrittenPost> {
  const writer = opts.writer ?? chosenWriter();
  if (writer.id !== claudeWriter.id && writer.canWrite(brief)) {
    try {
      const { texts, rationale, model } = await writer.write(brief, opts.think);
      const text = texts.map((t) => t.trim()).find((t) => t && !opts.check(t).length);
      if (text) return { text, rationale: rationale ?? "", model, writer: writer.id, problems: [] };
      console.warn(`[cmo] ${writer.id}: none of ${texts.length} texts passed; Claude writes instead`);
    } catch (error) {
      console.error(`[cmo] ${writer.id} could not write; Claude writes instead`, error instanceof Error ? error.message : error);
    }
  }

  const read = async (fix?: { text: string; problems: string[] }): Promise<WrittenPost> => {
    const { texts, rationale, model } = await claudeWriter.write(brief, opts.think, fix);
    const text = (texts[0] ?? "").trim();
    return { text, rationale: rationale ?? "", model, writer: claudeWriter.id, problems: text ? opts.check(text) : ["The post is empty."] };
  };
  const first = await read();
  const wrong = [...first.problems, ...(opts.advise?.(first.text) ?? [])];
  if (!wrong.length || opts.canFix === false) return first;
  const again = await read({ text: first.text, problems: wrong });
  // A rewrite asked for only by advice must not lose a post that was already good to go.
  return again.problems.length && !first.problems.length ? first : { ...again, rationale: again.rationale || first.rationale };
}
