/**
 * The free cold email checker (`/cold-email-checker`): what code can say about a cold email without guessing. Every
 * finding is something the reader can see in their own text; there is no score, because no rule here predicts replies.
 * Pure: it runs in the reader's browser and nothing is sent anywhere.
 */
import { slopPatterns } from "../cmo/slop";

export type Finding = { id: string; level: "fix" | "look" | "ok"; title: string; detail: string };

/** Hunter's best band is 20 to 39 words; the often quoted Boomerang study says 50 to 125. */
export const WORDS_MIN = 20;
export const WORDS_MAX = 125;
export const SUBJECT_WORDS_MAX = 8;

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

const PLACEHOLDER = /\{\{?[^{}\n]{1,40}\}\}?|\[(?:your |their |first |last |company|name|title|role|website|pain|product)[^\]\n]{0,30}\]|<(?:first|last|company|name)[^>\n]{0,20}>|%[A-Z_]{3,20}%/i;
const LINK = /https?:\/\/[^\s<>()]+|\bwww\.[^\s<>()]+/gi;
const STOCK = /\b(?:i )?hope (?:this|you|all|your)\b[^.!?\n]{0,40}\b(?:well|finds you|great week)\b|\bjust (?:checking in|following up|circling back|wanted to reach out)\b|\bi(?:['’]m| am) reaching out (?:because|to)\b|\bmy name is\b|\bquick question\b|\btouch(?:ing)? base\b|\bpick your brain\b/i;
const WAY_OUT = /\bunsubscribe\b|\bopt[- ]?out\b|\b(?:won['’]t|will not|not) (?:write|email|contact|message|bother|follow up)\b|\bstop (?:writing|emailing)\b|\breply (?:with )?["“']?(?:no|stop)\b|\b(?:tell me|say so|let me know)\b[^.!?\n]{0,30}\b(?:not|no|wrong|stop)\b|\bif (?:this|it)(?:['’]s| is)(?:n['’]t| not)\b/i;
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

export function checkColdEmail({ subject, body }: { subject: string; body: string }): Finding[] {
  const s = subject.trim();
  const b = body.trim();
  if (!b) return [];
  const out: Finding[] = [];
  const add = (id: string, level: Finding["level"], title: string, detail: string) => out.push({ id, level, title, detail });
  const words = wordCount(b);

  const blank = PLACEHOLDER.exec(`${s}\n${b}`)?.[0];
  if (blank) add("placeholder", "fix", "A placeholder is still in the text", `Fill in ${blank} before you send. One of these undoes the whole email.`);

  if (words > WORDS_MAX) add("length", "fix", `${words} words is long for a first email`, `Bring it under ${WORDS_MAX}. Cut what you'd tell them on a call.`);
  else if (words < WORDS_MIN) add("length", "look", `${words} ${words === 1 ? "word is" : "words is"} very short`, "Check that it says why you picked them and what you want.");
  else add("length", "ok", `${words} words`, "Short enough to read on a phone without scrolling much.");

  if (!s) add("subject", "fix", "No subject line", "Name the thing the email is about, in a few plain words.");
  else if (/^\s*(?:re|fwd?)\s*:/i.test(s)) add("subject", "fix", "The subject pretends to be a reply", "If you never spoke, drop the \u201cRe:\u201d. US law bans misleading subject lines in commercial email.");
  else if (wordCount(s) > SUBJECT_WORDS_MAX) add("subject", "look", `The subject is ${wordCount(s)} words`, "Phones cut long subjects. Put the words that matter first.");
  else if (/[A-Z]{4,}.*[A-Z]{4,}|!{2,}|!\s*$/.test(s)) add("subject", "look", "The subject shouts", "Capitals and exclamation marks make it look like a promotion.");
  else add("subject", "ok", "The subject is short and plain", "It should also be true: the email has to be about what it says.");

  const stock = STOCK.exec(b)?.[0];
  if (stock) add("stock", "fix", "A line everyone sends", `\u201c${stock.trim()}\u201d says nothing about them. Open with the reason you wrote to this person.`);

  const links = count(b, LINK);
  if (links > 1) add("links", "look", `${links} links`, "Keep one, or none in a first email. Several links look like a newsletter.");

  const asks = count(b, /\?/g);
  if (asks === 0) add("ask", "look", "No question in it", "Say what you'd like them to do, as one question they can answer in a line.");
  else if (asks > 2) add("ask", "look", `${asks} questions`, "Pick one. People put off an email that asks for several things.");
  else add("ask", "ok", asks === 1 ? "One clear question" : "Two questions", "Check it can be answered without opening a calendar.");

  const me = count(b, /\b(?:i|i['’]m|i['’]ve|my|me|we|we['’]re|we['’]ve|our|us)\b/gi);
  const you = count(b, /\b(?:you|you['’]re|you['’]ve|your|yours)\b/gi);
  if (me >= 4 && me > you * 2) add("about", "look", `You: ${me} times. Them: ${you}.`, "Turn one line about your product into a line about their situation.");

  if (slopPatterns(`${s}\n${b}`).includes("hype")) add("hype", "look", "A hype word", "Swap words like \u201cseamless\u201d or \u201cgame-changing\u201d for a number or a plain fact.");

  if (!WAY_OUT.test(b)) add("out", "look", "No way to say no", "Add a line that lets them decline. Commercial email in the US also needs an opt-out and your postal address.");
  else add("out", "ok", "They can say no", "Keep to it: when someone says stop, take them off the list.");

  const rank = { fix: 0, look: 1, ok: 2 } as const;
  return out.sort((a, z) => rank[a.level] - rank[z.level]);
}
