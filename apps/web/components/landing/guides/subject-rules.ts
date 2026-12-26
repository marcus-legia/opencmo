/**
 * The subject line checker's rules. Pure, so the page's own 24 examples are held to them too. Each rule has a source on
 * the page (`app/cold-email-subject-lines/page.tsx`); nothing here predicts an open rate, because nobody can.
 */
export type Verdict = { id: string; ok: boolean; say: string };

/** From the shortest range that did best on opens (Belkins, 2 to 4) to the longest that did best on replies (Hunter, 5 to 6). */
export const WORDS = { min: 2, max: 6 } as const;

const PRESSURE = /\b(?:now|asap|urgent|hurry|act fast|last chance|limited time|today only|don['’]t miss)\b/i;
const SALES = /\b(?:free (?:quote|audit|offer|trial)|offer inside|guaranteed?|boost|skyrocket|explode|double your|increase your|grow your|more leads|best price|cheap|discount|\d+% off|roi|synergy|solutions?)\b/i;
const STOCK = /\b(?:quick question|quick chat|touching base|following up|checking in|partnership opportunity|hello|introduction)\b/i;

export function checkSubject(raw: string): Verdict[] {
  const text = raw.trim();
  const count = text.split(/\s+/).filter(Boolean).length;
  const fakeReply = /^\s*(?:re|fwd?)\s*:/i.test(text);
  const shouting = (text.match(/\b[A-Z]{4,}\b/g) ?? []).length > 0 || /!{1,}/.test(text);
  const picture = /\p{Extended_Pictographic}/u.test(text);
  const pressure = text.match(PRESSURE)?.[0] ?? text.match(SALES)?.[0];
  const stock = text.match(STOCK)?.[0];
  return [
    {
      id: "length",
      ok: count >= WORDS.min && count <= WORDS.max,
      say: count < WORDS.min ? "One word. Say what the email is about." : count > WORDS.max ? `${count} words. Cut it to ${WORDS.max} or fewer.` : `${count} words, a good length.`,
    },
    { id: "reply", ok: !fakeReply, say: fakeReply ? "It pretends to be a reply. Gmail tells senders not to do this." : "It doesn't pretend to be a reply." },
    { id: "calm", ok: !shouting && !picture, say: shouting || picture ? "Take out the capitals, exclamation marks and emoji." : "No capitals, exclamation marks or emoji." },
    { id: "pressure", ok: !pressure, say: pressure ? `“${pressure}” reads like an ad.` : "Nothing that reads like an ad." },
    { id: "stock", ok: !stock, say: stock ? `“${stock}” could be sent to anyone. Name something of theirs.` : "Not a stock phrase." },
  ];
}
