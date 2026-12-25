/**
 * The gate that keeps a model's own knowledge out of the content plan (owner, 2026-12-22). A model cannot be told to
 * forget, so code checks what it wrote: the quote must be in the text we read, and a line must be about its quote.
 *
 * It holds the source of every line. It cannot prove the line reads the quote fairly. Pure.
 */

const NUMBER_WORDS: Record<string, string> = { two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10", eleven: "11", twelve: "12" };

/** Lower case, straight quotes, no thousands commas, words and numbers only. */
const plain = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/'/g, "")
    .replace(/[^\p{L}\p{N}.]+|\.(?!\d)/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Fewer words than this match by chance. */
const MIN_QUOTE_WORDS = 4;

/** The quote is in the text, word for word. */
export function hasQuote(text: string, quote: string): boolean {
  const wanted = plain(quote);
  return wanted.split(" ").length >= MIN_QUOTE_WORDS && ` ${plain(text)} `.includes(` ${wanted} `);
}

const COMMON = new Set(
  "the and for are but not you your yours they them their this that these those with without from into onto over under have has had having was were will would can could should may might must been being does did doing done about before after again when while where what which who whom whose why how than then there here just only also very much many more most some any every each all both few own same other another because its his her our out off too yet still never always often one get gets got make makes made take takes keep keeps use uses used need needs want wants let lets people thing things way ways good bad best better first last new really dont doesnt didnt isnt arent wont cant".split(" "),
);
const stem = (word: string): string => word.replace(/(?:ing|ed|s)$/, "").replace(/e$/, "") || word;
const topics = (text: string): Set<string> => new Set(plain(text).split(" ").filter((w) => w.length > 2 && !/^\d/.test(w) && !COMMON.has(w) && !(w in NUMBER_WORDS)).map(stem));

/** Every number in the text, `three` as 3. */
export const numbersIn = (text: string): Set<string> => new Set(plain(text).split(" ").flatMap((w) => NUMBER_WORDS[w] ?? w.match(/\d+(?:\.\d+)?/g) ?? []));

/** Every number in the line is in the source. */
export function sameNumbers(line: string, source: string): boolean {
  const known = numbersIn(source);
  return [...numbersIn(line)].every((n) => known.has(n));
}

/** The line is about what the source says: two subjects in common, and no number the source does not have. */
export function grounded(line: string, source: string): boolean {
  if (!sameNumbers(line, source)) return false;
  const known = topics(source);
  return [...topics(line)].filter((w) => known.has(w)).length >= 2;
}

/** Fewer everyday English words than this and the text is not English: any post of a few sentences has more. */
const MIN_ENGLISH_WORDS = 3;

/**
 * The text speaks of what the line says, whatever numbers it adds: two subjects in common, or the line's only one. What
 * cannot be compared passes: a line with no subject, and a post in another language than English, where the founder's
 * plan asked for one and the line it teaches is still in English.
 */
export function sharesSubject(text: string, line: string): boolean {
  const english = new Set(plain(text).split(" ").filter((w) => COMMON.has(w))).size >= MIN_ENGLISH_WORDS;
  if (!english) return true;
  const wanted = topics(line);
  const said = topics(text);
  return [...wanted].filter((w) => said.has(w)).length >= Math.min(2, wanted.size);
}
