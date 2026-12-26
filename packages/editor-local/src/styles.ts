/**
 * Ready-made looks. Each file in `styles/` is one look for a whole video: a few pieces (title, captions, points, name…),
 * each with the words it needs and its code. A piece becomes an ordinary effect: its code is shown, and can be changed.
 */

import { MOTION_TEMPLATES } from "../../clip-motion/templates/index.ts";
import CLEAN from "./styles/clean.md";
import COLLAGE from "./styles/collage.md";
import DEVELOPER from "./styles/developer.md";
import DOCUMENTARY from "./styles/documentary.md";
import EDITORIAL from "./styles/editorial.md";
import NUMBERS from "./styles/numbers.md";
import PODCAST from "./styles/podcast.md";
import PRODUCT from "./styles/product.md";
import PUNCH from "./styles/punch.md";
import QUESTION from "./styles/question.md";
import SHARED from "./styles/shared.md";
import { UserError } from "./store.ts";

type Values = Record<string, unknown>;
/** `example` shows the fields a piece takes; a key that ends in "?" may be left out. */
export type Piece = { name: string; about: string; example: Values; code: string; seconds: number | null; shape?: "wide" | "tall" };
export type Style = { id: string; name: string; accent: string; look: string; for: string; pieces: Piece[] };

/** These cover the whole video unless told otherwise. */
const WHOLE = ["captions", "frame"];

function parse(id: string, source: string): Style {
  const [, head = "", body = ""] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source) ?? [];
  const field = (name: string) => new RegExp(`^${name}: "?(.*?)"?$`, "m").exec(head)?.[1] ?? "";
  const pieces = body.split(/^### /m).slice(1).map((part): Piece => {
    const [, name = "", about = "", example = "{}", code = ""] = /^(\S+)\n([\s\S]*?)\n```json\n([\s\S]*?)\n```\n```tsx\n([\s\S]*?)\n```/.exec(part) ?? [];
    return { name, about: about.trim(), example: JSON.parse(example) as Values, code, seconds: WHOLE.includes(name) ? null : 4 };
  });
  return { id, name: field("name"), accent: field("accent"), look: field("look"), for: field("for"), pieces };
}

/** Finished full-screen scenes from `packages/clip-motion/templates`. */
const SCENES: Style = {
  id: "scenes",
  name: "Full-screen scenes",
  accent: "",
  look: "Six finished scenes that cover the video for a few seconds: a logo intro, a brand reveal, a word snap, a product tour, a phone carousel, an analytics card.",
  for: "An intro, an outro or a cutaway, next to any style",
  pieces: MOTION_TEMPLATES.map((template) => ({
    name: template.id, about: `${template.description}${template.id === "product-tour" ? " Give a screenshot: without one the dashboard in it is only a drawing." : ""}`, seconds: template.seconds, shape: template.format === "9:16" ? "tall" : "wide", code: template.code,
    example: Object.fromEntries(template.slots.map((slot) => {
      const value: unknown = slot.default === "null" ? null : slot.default?.startsWith("[") ? JSON.parse(slot.default.replaceAll("'", '"')) : slot.default;
      return [slot.kind === "color" || value === null || value === "" ? `${slot.name}?` : slot.name, value];
    })),
  })),
};

export const STYLES: Style[] = [
  ...Object.entries({ clean: CLEAN, punch: PUNCH, editorial: EDITORIAL, product: PRODUCT, documentary: DOCUMENTARY, collage: COLLAGE, podcast: PODCAST, developer: DEVELOPER, numbers: NUMBERS, question: QUESTION }).map(([id, source]) => parse(id, source)),
  SCENES,
];

const HELPERS = [...SHARED.matchAll(/```tsx\n([\s\S]*?)\n```/g)].map((match) => ({ name: /^const (\w+)/m.exec(match[1]!)![1]!, code: match[1]! }));

/** Only what this code calls, and what that calls in turn, in the order of the file. */
function helpersFor(code: string): string[] {
  const used = new Set<string>();
  const visit = (text: string) => {
    for (const helper of HELPERS) {
      if (used.has(helper.name) || !new RegExp(`\\b${helper.name}\\(`).test(text)) continue;
      used.add(helper.name);
      visit(helper.code);
    }
  };
  visit(code);
  return HELPERS.filter((helper) => used.has(helper.name)).map((helper) => helper.code);
}

/** A value as someone would write it by hand. */
function literal(value: unknown, indent = ""): string {
  if (Array.isArray(value)) return `[${value.map((item) => literal(item, indent)).join(", ")}]`;
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  const entries = Object.entries(value).map(([key, item]) => `${/^[a-z_]\w*$/i.test(key) ? key : JSON.stringify(key)}: ${literal(item, `${indent}  `)}`);
  const line = `{ ${entries.join(", ")} }`;
  return entries.length === 0 ? "{}" : line.length < 70 ? line : `{\n${entries.map((entry) => `${indent}  ${entry},\n`).join("")}${indent}}`;
}

export function styleOf(id: string): Style {
  const style = STYLES.find((item) => item.id === id);
  if (!style) throw new UserError(`There is no style "${id}". There are: ${STYLES.map((item) => item.id).join(", ")}.`);
  return style;
}

const kindOf = (value: unknown) => (Array.isArray(value) ? "list" : value === null ? "text" : typeof value === "object" ? "object" : typeof value === "string" ? "text" : typeof value);

/** The code of one piece with the user's words in it. */
export function fillPiece(style: Style, name: string, text: Values, options: { accent?: string; portrait: boolean; hasWords: boolean }): { piece: Piece; code: string } {
  const piece = style.pieces.find((item) => item.name === name);
  if (!piece) throw new UserError(`${style.name} has no piece "${name}". It has: ${style.pieces.map((item) => item.name).join(", ")}.`);
  if (piece.shape && (piece.shape === "tall") !== options.portrait) throw new UserError(`"${name}" is made for ${piece.shape === "tall" ? "vertical" : "wide"} videos. Pick another scene, or change the frame first.`);
  if (name === "captions" && !options.hasWords) throw new UserError("Captions need the words that are said: use transcribe or add_transcript first.");
  const fields = Object.entries(piece.example).map(([key, example]) => ({ key: key.replace("?", ""), optional: key.endsWith("?"), example }));
  const example = `It takes: ${JSON.stringify(piece.example)}. A name that ends in "?" may be left out.`;
  for (const [key, value] of Object.entries(text)) {
    const field = fields.find((item) => item.key === key);
    if (!field) throw new UserError(`"${name}" has no "${key}". ${example}`);
    if (value !== null && kindOf(value) !== kindOf(field.example)) throw new UserError(`"${key}" must be a ${kindOf(field.example)}. ${example}`);
  }
  // Never the example's own words: they would end up in the user's video.
  const missing = fields.filter((field) => !field.optional && (text[field.key] === undefined || text[field.key] === null || (Array.isArray(text[field.key]) && !(text[field.key] as unknown[]).length)));
  if (missing.length) throw new UserError(`"${name}" still needs ${missing.map((field) => `"${field.key}"`).join(", ")}. ${example}`);

  if (style === SCENES) {
    const values = Object.fromEntries(fields.map((field) => [field.key, text[field.key] ?? field.example]));
    if (options.accent && "accent" in values && !text.accent) values.accent = options.accent;
    return { piece, code: piece.code.replace(/const SLOTS = \{[\s\S]*?\n\};/, () => `const SLOTS = ${literal(values)};`) };
  }
  const uses = (word: string) => new RegExp(`\\b${word}\\b`).test(piece.code);
  const head = [...(uses("accent") ? [`const accent = "${options.accent ?? style.accent}";`] : []), ...(fields.length ? [`const text = ${literal(text)};`] : [])].join("\n");
  return { piece, code: [head, ...helpersFor(piece.code), piece.code].filter(Boolean).join("\n\n") };
}
