/** `npx tsx lib/tools/tools.check.ts` (in `check:contracts`): the two free tools' rules, and the search pages' list. */
import assert from "node:assert/strict";

import platforms from "../../../../packages/contracts/platforms.json";
import { FEATURE_LINKS } from "../../components/features/list";
import { checkColdEmail } from "./cold-email";
import { foldLinkedIn, LINKEDIN_FOLD, measurePost } from "./post-length";

const fit = (text: string, id: string) => measurePost(text).find((f) => f.id === id)!;
const levels = (subject: string, body: string) => Object.fromEntries(checkColdEmail({ subject, body }).map((f) => [f.id, f.level]));

// Counter: X weighs links and emoji, Threads does not; an over-long post is cut with every word kept.
assert.equal(fit("https://example.com/a/very/long/path/that/goes/on ok", "x").used, 26);
assert.equal(fit("hi 👋", "x").used, 5);
assert.equal(fit("hi 👋", "threads").used, 4);
assert.equal(fit("a".repeat(280), "x").over, 0);
assert.equal(fit("a".repeat(281), "x").over, 1);
const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
const parts = fit(long, "threads").parts!;
assert.ok(parts.length > 1 && parts.every((p) => p.length <= 500));
assert.equal(parts.join(" "), long);
assert.equal(fit(long, "linkedin").parts, null);
assert.equal(measurePost("   ")[0]!.used, 0);
assert.equal(LINKEDIN_FOLD, platforms.profiles.find((p) => p.id === "linkedin")!.visibleBeforeMore);

assert.equal(foldLinkedIn("a ".repeat(70)), null);
const fold = foldLinkedIn(long)!;
assert.ok(fold.shown.length <= LINKEDIN_FOLD);
assert.equal(`${fold.shown} ${fold.hidden}`, long);
assert.equal(foldLinkedIn("a".repeat(150))!.shown.length, LINKEDIN_FOLD);

// Email checker.
assert.deepEqual(checkColdEmail({ subject: "x", body: "  " }), []);
const good = "Hi Dana,\n\nYou posted that onboarding takes your team three weeks. We cut that to four days for two payroll tools your size, by reading the old settings file.\n\nWorth a look at how it would run on yours? If it's not a problem right now, tell me and I won't write again.";
assert.ok(Object.values(levels("Your three-week onboarding", good)).every((l) => l === "ok"), JSON.stringify(levels("Your three-week onboarding", good)));
const bad = levels("Re: our chat", "Hi {{first_name}}, I hope this email finds you well. We are a seamless platform and we help teams. Our tool is what we sell. https://a.com https://b.com");
assert.deepEqual([bad.placeholder, bad.subject, bad.stock, bad.links, bad.ask, bad.about, bad.hype, bad.out], ["fix", "fix", "fix", "look", "look", "look", "look", "look"]);
assert.equal(levels("Hi", "word ".repeat(130)).length, "fix");
assert.equal(levels("", good).subject, "fix");

// Search pages: one address each, safe as a root path.
const slugs = FEATURE_LINKS.map((f) => f.slug);
assert.equal(new Set(slugs).size, slugs.length);
for (const slug of slugs) assert.match(slug, /^[a-z]+(?:-[a-z]+)+$/);

console.log("tools: ok");
