import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { FOLLOW_UPS, SUBJECTS, TEMPLATES } from "../components/landing/guides/emails";
import { checkSubject } from "../components/landing/guides/subject-rules";
import { GUIDE_LIST } from "./guides";

/** What the search pages promise, checked: `tsx lib/guides.check.ts` (in `npm run check:blog`). */

const unique = (values: string[], what: string) => assert.equal(new Set(values).size, values.length, `two guides share a ${what}`);
unique(GUIDE_LIST.map((g) => g.path), "path");
unique(GUIDE_LIST.map((g) => g.title), "title");
unique(GUIDE_LIST.map((g) => g.description), "description");

for (const g of GUIDE_LIST) {
  // What Google shows of each, roughly.
  assert.ok(g.title.length <= 60, `${g.path}: the title is ${g.title.length} characters`);
  assert.ok(g.description.length >= 110 && g.description.length <= 160, `${g.path}: the description is ${g.description.length} characters`);
  for (const file of ["page.tsx", "opengraph-image.tsx"]) {
    assert.ok(fs.existsSync(path.join(import.meta.dirname, "../app", g.path, file)), `${g.path} has no ${file}`);
  }
}

const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
const LINK = /https?:|www\./i;
const templates = TEMPLATES.flatMap((t) => t.items);
assert.equal(templates.length, 9, "the templates page says nine");
for (const t of templates) {
  for (const [kind, mail] of Object.entries({ blank: t.blank, filled: t.filled })) {
    const at = `${t.id}, ${kind}`;
    assert.ok(words(mail.body) <= 100, `${at}: ${words(mail.body)} words, and the page says under 100`);
    assert.equal(mail.body.match(/\?/g)?.length, 1, `${at}: the page says one question`);
    assert.ok(mail.body.endsWith("?"), `${at}: ends on its question`);
    assert.doesNotMatch(mail.body, LINK, `${at}: the page says no link`);
  }
  assert.doesNotMatch(t.filled.subject + t.filled.body, /[[\]]/, `${t.id}: a blank is left in the filled version`);
  assert.match(t.blank.body, /\[/, `${t.id}: the blank version has no blanks`);
  assert.deepEqual(checkSubject(t.filled.subject).filter((r) => !r.ok), [], `${t.id}: its subject fails our own checker`);
}

assert.equal(FOLLOW_UPS.length, 6, "the follow-up page says six");
for (const f of FOLLOW_UPS) assert.ok(words(f.body) <= 60, `${f.id}: ${words(f.body)} words, and the page says under 60`);

const lines = SUBJECTS.flatMap((s) => s.lines);
assert.equal(lines.length, 24, "the subject page says 24");
unique(lines, "subject line");
for (const line of lines) assert.deepEqual(checkSubject(line).filter((r) => !r.ok), [], `"${line}" fails our own checker`);
assert.ok(checkSubject("Re: QUICK QUESTION!!! 🚀 free offer inside").filter((r) => !r.ok).length >= 4);

console.log(`guides: ${GUIDE_LIST.length} pages, ${templates.length} templates, ${lines.length} subject lines`);
