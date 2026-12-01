/**
 * How AI-like a set of texts reads, offline: the share the no-ai-slop gate refuses (by pattern) and the stylometry the
 * Inkling methodology measured (line breaks, length, lowercase starts, sentence-length burstiness). Run it on drafts
 * before and after a prompt change, next to a set of AI replies and a set of human posts, and compare the numbers.
 *
 *     cd apps/web && npx tsx scripts/slop-measure.mts <file.json> [more.json…]
 *
 * A file is a JSON array of strings, an array of objects with `text`, or the blockedforaireply.com accounts export
 * (`accounts[].evidence[].their_reply`, text before the JSON allowed). Leading @mentions are dropped; texts in Chinese,
 * Japanese or Korean are skipped. Nothing is sent anywhere.
 */
import { readFileSync } from "node:fs";

import { slopPatterns } from "../lib/cmo/slop";

function textsOf(path: string): string[] {
  const raw = readFileSync(path, "utf8");
  const data: unknown = JSON.parse(raw.slice(Math.min(...["[", "{"].map((c) => raw.indexOf(c)).filter((i) => i >= 0))));
  const pick = (v: unknown): string[] => {
    if (typeof v === "string") return [v];
    if (Array.isArray(v)) return v.flatMap(pick);
    if (v && typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (typeof o.text === "string") return [o.text];
      if (typeof o.their_reply === "string") return [o.their_reply];
      if (Array.isArray(o.accounts)) return o.accounts.flatMap((a) => pick((a as { evidence?: unknown }).evidence ?? []));
    }
    return [];
  };
  return pick(data)
    .map((t) => t.replace(/^(?:@\w+\s+)+/, "").trim())
    .filter((t) => /[a-z]/i.test(t) && !/[぀-ヿ一-鿿가-힯]/.test(t));
}

const pct = (n: number, of: number) => `${of ? ((100 * n) / of).toFixed(1) : "0.0"}%`;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
};

/** Coefficient of variation of sentence lengths in words: people vary more than models (Inkling: 4.51 vs 3.79 std). */
function burstiness(text: string): number | null {
  const lengths = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.split(/\s+/).filter(Boolean).length).filter((n) => n > 0);
  if (lengths.length < 3) return null;
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const sd = Math.sqrt(lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length);
  return sd / mean;
}

for (const path of process.argv.slice(2)) {
  const texts = textsOf(path);
  const n = texts.length;
  const byPattern = new Map<string, number>();
  let flagged = 0;
  for (const t of texts) {
    const found = slopPatterns(t);
    if (found.length) flagged++;
    for (const p of found) byPattern.set(p, (byPattern.get(p) ?? 0) + 1);
  }
  const bursts = texts.map(burstiness).filter((b): b is number => b !== null);
  console.log(`\n${path}: ${n} texts`);
  console.log(`  refused by the gate     ${pct(flagged, n)}`);
  for (const [p, c] of [...byPattern].sort((a, b) => b[1] - a[1])) console.log(`    ${p.padEnd(20)} ${pct(c, n)}`);
  console.log(`  has a line break        ${pct(texts.filter((t) => t.includes("\n")).length, n)}`);
  console.log(`  median length (chars)   ${median(texts.map((t) => t.length))}`);
  console.log(`  starts lowercase        ${pct(texts.filter((t) => /^[a-z]/.test(t)).length, n)}`);
  console.log(`  ends with a question    ${pct(texts.filter((t) => /\?\s*$/.test(t)).length, n)}`);
  console.log(`  burstiness (median CV)  ${bursts.length ? median(bursts).toFixed(2) : "n/a"} (${bursts.length} texts with 3+ sentences)`);
}
