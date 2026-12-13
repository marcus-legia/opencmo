# Content pillars: the material a post is written from

Status: proposed, 2026-12-09; the two founder questions moved out of onboarding on 2026-12-11. Owner has not approved
it yet.
Scope: what onboarding produces for Post, where the founder adds what only they know, and how a draft reads both. Not
the hook library (built, uncommitted), not cold outreach.
**No database migration anywhere in this design:** every new field lives in a `jsonb` document body the founder already
owns.

## Why

Post quality is bad for a reason that is upstream of every prompt: **the writer has no material to write from.**

- `lib/cmo/jobs/draft-post.ts:111` — "Use only facts and numbers from the documents."
- `lib/cmo/jobs/draft-post.ts:117` — "Never claim first-hand experience, customers or results the documents do not give."
- The documents are drafted from the founder's own website (`lib/cmo/generate.ts`), so they hold product copy and
  nothing else.

Those two rules are right and must stay. Together with documents that only describe the product, they leave the writer
two moves: describe the product (salesy) or react to an X News story (the only external fact in the system). That is
exactly the split the owner measured over two weeks: news posts read fine, the rest read like ads.

Three more consequences of the same root:

1. **Pillars are a list of strings.** `PostPlanSchema.topics` is `list` (`lib/cmo/documents.ts:71`), generated "from the
   problems the website names". `pillarIdeas()` (`lib/cmo/jobs/plan-week.ts:101`) turns one such string straight into a
   post idea. A topic is a subject; a post needs a claim and something to back it.
2. **Every hook shape wants material the planner never produces.** The shapes in `lib/cmo/writer/hooks.ts` each name
   what they need (a number, a list, a before/after). Given only a subject, the writer degrades to the dullest shape.
3. **No education slot exists.** The generated weekly mix (`lib/cmo/generate.ts:146`) is news / conversation / product
   only, and it outranks the healthy mix in `lib/cmo/skills/content-calendar.md`, because the prompts put
   `<content_plan>` above the skill (`draft-post.ts:113`, `plan-week.ts:57`).

And the hole that is live right now: with the Reddit scan moving to cold outreach the Library is permanently empty, so
`mustRide` is true (`plan-week.ts:130`) and every post of the week is marked `news: "required"` (`plan-week.ts:195`).
X News has been 402 since the API credits ran out, so `newsStories(6)` returns `[]`, `pickFailed` is true, and the draft
refunds and skips (`draft-post.ts:343-364`). **Zero posts a day, every day, until the X key is topped up.**

## Goals

- Onboarding produces, for every founder, material a writer can state as fact without touching the product.
- A post can be written with no X News and no Library.
- The hook shapes get the inputs they ask for, so hook choice is driven by material and not by chance.
- Variety between posts comes from structure, not from a word-overlap heuristic.

## Non-goals

- Blog/anchor articles. The pillar carries a `formats` hint for them; writing them is later work.
- Changing cold outreach, the Sales scan, or the hook library itself.
- Any new document kind. Pillars live inside the existing `post_plan` document.

## Approaches considered

1. **Prompt-only: tell the writer to be less salesy and more educational.** Rejected — tried, and it cannot work. The
   writer is forbidden to state facts the documents do not contain, so "be educational" with no material leaves it
   nothing to be educational about.
2. **Let the writer research per post.** One web/social read inside every draft. Rejected — it pays for research on
   every post, the material is different each time (so posts cannot build on each other), and it puts an unreviewed
   external claim into a draft with the founder's name on it.
3. **Research once at onboarding into a founder-editable pillar document; every post draws on it.** Chosen. The founder
   reviews the material once, the writer spends nothing per post, and the same pillar can carry a month of posts.

## The pillar

Replaces `topics: string[]` as what the planner and writer read. Four to six per founder.

```ts
const PillarSchema = z.object({
  name: z.string(),        // the reader's subject, not the product: "Cold email that does not land in spam"
  promise: z.string(),     // what the reader can do after reading: "Know why nobody answers your email"
  standing: z.string(),    // why this founder may say it: "We send founder outreach daily and track reply rate"
  proof: z.enum(["measured", "observed", "reasoned"]),
  evidence: z.array(z.string()).min(2).max(6),  // concrete claims the writer MAY state as fact
  formats: z.array(z.string()),                 // hook shapes that fit this material
  product: z.boolean().optional(),              // the one product pillar, capped at ~1 post in 10
});
```

`evidence` is the point of the whole design: it is the material the hook shapes ask for and the writer currently does
not have. `proof` bounds how it may be phrased — `measured` allows a number, `observed` allows "we see", `reasoned`
allows only an argument, never a claim of result.

Note that `pillarIdeas()` (`plan-week.ts:101`) already uses the word "pillar" for a bare topic string. It is renamed
when this lands, so one word does not mean two things.

`PostPlanSchema` gains `pillars: z.array(PillarSchema).optional()` and keeps `topics`, so documents written before this
change still parse. `marketing_documents.body` is `jsonb`: **no migration for the document.** The form renders with the
existing `type: "group"` field (`lib/cmo/documents.ts:112`, same machinery as Competitors), so the founder can edit and
delete pillars with no new UI.

## Where pillars come from

Three inputs, because the website alone cannot produce evidence.

| Input | What it gives | When | Cost |
|---|---|---|---|
| The website (already read) | what they sell, to whom, the problems they name | onboarding | free, already in `readSite` |
| One research run on the domain | evidence with a URL behind it | onboarding | one job, pattern of `competitor-research.ts` |
| Two questions to the founder | `standing` and the `measured` evidence | **in the app, any time** (below) | free |

What the research is, as built: three searches on the founder's subjects, the strongest threads into one model call,
and every line it returns must carry the URL of a thread we read or it is dropped. The lines never move a pillar's
`proof`: they are what other people said, not a result the founder measured. It is best effort throughout — a failed
search or model call leaves the pillars exactly as the website gave them, because onboarding must not fail over
research. On ferreto.io it added, among others,
"A founder who launched a product on Reddit reported both 1,500 sign-ups and 300k page-views" and "160 products were
posted the same day and only 8 were featured" — the kind of concrete material the website could never give.

Onboarding generates pillars from the first two, so a founder has a usable plan before answering anything. The two
questions are not part of onboarding (owner, 2026-12-11): they live in the app and upgrade the pillars whenever the
founder gets to them. Onboarding goes from one model call to three. That is the right place to spend: every planner and
writer run downstream reads the result.

The research run follows `lib/cmo/jobs/competitor-research.ts`: every claim it returns must point to a URL among the
pages it read, and a claim without one is dropped. No invented evidence, same rule as today.

### The two questions: in the app, not in onboarding

Owner, 2026-12-11: these are not onboarding questions. They belong to the walk-around setup the founder can reach any
time, and an unanswered pair must nag.

**Where they live.** `components/today/PlanView.tsx` — Post > Plan, "the one place that decides what Ferreto writes"
(its own header comment). Two fields join the content plan and the news days:

- "What do you know about your field that your customers usually get wrong?" (long, 400 chars)
- "Is there a number you have measured yourself?" (long, 200 chars)

They save into `post_plan.body` (`founder_knows`, `founder_number`) through the PUT the page already uses
(`/cmo/documents/post_plan`, `PlanView.tsx:91`). **This removes the migration this design previously needed:** no new
key on the `cmo_onboarding_answers` allowlist, no RPC change, no pgTAP test — the founder is editing a document they
already own.

**Why that page covers both cases.** The setup tour's Post step is literally `<PlanView embedded />`
(`components/screens/setup/SetupTour.tsx:44`), and the tour already saves an unsaved change on the way out
(`PlanView.tsx:103-105`). So one component gives a founder the questions during the tour *and* the same page to come
back to later. Nothing new to build for the tour.

**The reminder.** Unanswered means `post_plan.body.founder_knows` is empty. `ShellV2` already owns a toast with an
action button (`ShellV2.tsx:122`, `:243`, `:329`), so the nudge is:

- message: "Ferreto writes better once it knows what you know. Two questions."
- action: "Set it up" -> `/app/plan`
- shown at most once a day, never while the founder is on `/app/plan`, and never during the setup tour. The last-shown
  day goes in `localStorage`; it is a nudge, not state worth a table.
- it stops for good once `founder_knows` is answered. Skipping is not an answer, so a founder who ignores it sees it
  again tomorrow.

**Until they are answered.** Pillars still exist, from site + research, but **no pillar may carry `measured` proof** and
the writer may not state a result. The toast is the honest version of that: the posts are weaker until the founder puts
something of their own in.

## How the plan and the draft read pillars

**Content plan generated from the pillars.** `firstContentPlan` (`lib/cmo/generate.ts`) stops hard-coding
news / conversation / product and writes the mix from the pillars that exist, with an education slot per pillar. It
stops contradicting `content-calendar.md`. The versioned-snapshot trick in `keepFounderContentPlan`
(`lib/cmo/onboard.ts:93`) gets one more entry so a founder who never edited the old plan gets the new one.

**A pillar is a third kind of source.** Decision 7 ("every post rests on something real") becomes: a Library
conversation, an X News story, **or a pillar with its evidence**.

Built, 2026-12-11, with one change from this design: the pick is stored on the draft as its own `body.pillar`
(`{ id, name, evidence }`), not as a member of a `PostSource` union. `body.sources` feeds `storedSources` ->
`lib/screens/load.ts:1151` -> the card's "Based on N conversations", which links each source by `opportunityId` in the
Library. A pillar has no conversation to link and is not one, so a union would have made that count and that wording
wrong everywhere they are read. `cmo_save_draft` passes any other body key straight through
(`supabase/schema/current.sql`), so this is still migration-free.

Fallback order in `draft-post.ts`: news -> library -> pillar -> skip. The refund-and-skip path at `:343-364` is then
reached only when a founder has no pillars at all, which onboarding will not produce. **The live zero-posts-a-day hole
closes.**

Changed on production, 2026-12-13 (owner): for a founder who has pillars the order is **news -> pillar -> Library**,
and the Library is what they fall back to only when no pillar fits. The order above left the pillars unused in
practice. The X News snapshot had stored nothing for days, so every post marked `required` fell through to the
Library's closest theme — and that Library held one six-day-old scan. A week of posts came out written from the same
two Reddit threads, each under a first line taken from the pillar its calendar item was planned from: a hook and a
body about different things. A pillar is material the founder chose and reviewed; the closest theme is whatever the
last scan happened to find, so the pillar goes first. Two places in `draft-post.ts`: `closestTheme` is not matched at
all when `readPillars` returns any (the planner already marks which slots are conversation posts and gives them their
sources), and the newsless fallback runs after the pillar step instead of before it. A founder with no pillars is
unchanged.

**Repurpose means pillar -> anchor -> N posts.** Today `repurpose-post.ts` translates one post for another platform.
Redefined: one pillar yields one anchor piece and N posts, each taking an **unused** piece of evidence with a different
hook shape. Example, from one pillar of five evidence items:

| Evidence | Shape | Hook |
|---|---|---|
| 90% are lost at the subject line | one-number | "90% of your emails die at the subject line, not in the body." |
| naming your company first costs replies | before-after | "We cut the company name from line one. Replies moved." |
| 200 right names beat 5,000 bought ones | list | "Where the first 200 right names came from:" |
| they answer when you read their work | pointer | "What I do before writing the first email:" |
| send time matters less than the list | contrarian | "Send time is not your problem. This is." |

Variety is then structural — an unused evidence item and a different shape — instead of the word-overlap check in
`closestTheme` (`draft-post.ts:60`) that currently lets one theme produce near-duplicates. `repurpose-post.ts` and
`draft-thread.ts` also start carrying `HOOK_LIBRARY` and running `hookIssues`, which today only the single-post path
does.

## Salesy guards

Built 2026-12-12, after reading four real drafts. Two of the three guards below were already in; the first was not,
and a draft proved why it had to be: the prompt said not to name the product and a version opened "I make Ferreto
because sales and marketing kept eating the hours…". A rule only a prompt holds is not held.


- `angle: "cta"` is allowed only on the product pillar. `draft-post.ts:371` already suppresses it under
  `rules.noProduct`; the same gate widens to "not the product pillar", and the 1-in-5 share (`plan-week.ts:45`) falls to
  roughly 1 in 10.
- A post on a non-product pillar may not name the product at all. **Done**: the draft sets `noProduct` on the rules
  when its pillar is not the product pillar, so `checkPostFor` refuses the version by the product names the documents
  give — the same gate a brief saying "no pitch" has always used.
- Evidence that only rewords another pillar's line is dropped when the pillars are written and when the research
  merges into them (`tooAlike`, vocabulary overlap). **Done**: one onboarding really did put "Buyers who would pay are
  often talking about their problem, not about your product" in one pillar and "Buyers talk about their problem, not
  your product" in another, and two posts from them were two versions of one post.
- The generic theme fill (`plan-week.ts:174`) is deleted: with pillars there is always real material to plan from.

## What reading real drafts found

Three bugs that no unit test would have shown, all from reading four drafts and the document behind them on
2026-12-12:

1. A draft opened "I make Ferreto because…" on a pillar that is not the product pillar. The prompt forbade it. A rule
   only a prompt holds is not held: the check now refuses the version (Salesy guards, above).
2. Two drafts used pillar evidence with **no pillar recorded against them**. The pillars live in the Post plan, so
   `documentsBlock` handed the writer every evidence line whatever pillar it had been given — outside the proof cap,
   and with nothing written down, so the next post could say the same thing. `withoutOwnBlocks` keeps them out:
   evidence reaches the writer only through the pillar it was picked with.
3. Saving Post > Plan put the **old pillars back**. The page loaded the document, the research rewrote it, and the
   save wrote the whole stale body back. The page now re-reads the document and sets only the four fields it owns.

## The first line (2026-12-12)

The owner read four drafts and said the hooks made him want to scroll past. He was right, and the cause was three
things at once:

1. **Evidence is the ceiling.** A hook can only be as specific as the line it is built from, and evidence written
   from a website is paraphrased marketing copy. The one good hook in the batch came from the research run — a real
   Hacker News thread. Fixed by demanding something a reader can picture in every evidence line, and by handing the
   writer the most concrete line first.
2. **Three separate rules asked for "plain".** The pillar rule, the content plan's hook line and the no-ai-slop
   guidance together turned "plain" into "generic". The first two now ask for the most specific thing the post has.
3. **The hook library only banned.** `hookIssues` refuses a question, a save-beg, shouting; nothing asked for a good
   line, so a bland one passed everything. `vagueHook` is the positive signal: a first line must carry a number, a
   name, a quote, something to go and do, a moment, or a short denial. Measured on this repo's own fourteen hooks
   (all pass) and on the four bad drafts (five of eight flagged). Advice, not a gate.

Then the owner asked for a 50-formula article to be folded in, and for the hook to be written after the post.
`writer/formulas.ts` holds the fifty, rewritten in our own words with our own examples (the article's are written for
financial advisers, and a writer handed examples copies them), each carrying the material it needs so a formula is a
request, not a blank. `jobs/choose-hook.ts` writes four candidate openings once the post is finished and lets **code**
pick: most specific wins, shortest breaks a tie, and a candidate is dropped if it is banned, borrowed, over twenty
words, repeats the line below it, or fails the post's own checks once swapped in. Nothing beats the line already
there, nothing changes. Where the article and this repo's measurements disagree — it likes question openings, the
1,369-post sample puts them last — the measurement wins.

Reading those drafts also turned up the **proof hedge**: all three versions ended "This is my reasoning, not a
measured result." The proof level is meant to shape the claim, and the model wrote it out as a disclaimer instead.
`hedgeIssue` refuses it outright.

Measured across the two batches: nothing-to-picture went from 4/5 to 1/5, average specificity from 0.2 to 1.8 of 3.

## Order of work

1. **Done, 2026-12-11.** Pillar schema + `post_plan` field + pillar source kind + fallback order. Closes the live
   hole; works off whatever pillars exist, even weak generated ones. `lib/cmo/jobs/pillar-sources.ts` (+ its check),
   `documents.ts`, `draft-post.ts`, `plan-week.ts`. Two things came with it that the design had put later, because
   leaving them out would have been incoherent: a non-product pillar forces `angle: "share"` (a closing CTA would
   contradict the pillar's own "do not name the product" rule inside one prompt), and an empty Library no longer sets
   `mustRide`, so the planner stops marking every post `required` when the founder has pillars to write from.
2. **Done, 2026-12-11.** Pillars written at onboarding (`generate.ts`), the content plan generated from them, and the
   research run (`lib/cmo/pillar-research.ts`, its own onboarding step, Hacker News through the Algolia search Sales
   already uses). Two bugs it turned up, both only visible against the real model and the real form:
   `maxTokens: 24000` made every onboarding 502 (the Anthropic SDK refuses a non-streaming call that long), and
   `clampDocument` silently dropped the pillar's `product` boolean because the document form has no boolean field —
   so the product pillar was never marked. `product` is now the plain word `"product"` in a declared text field,
   guarded like `proof`, and `pillar-sources.check.ts` fails if any `PillarSchema` key is missing from the form.
   The shape matters: the first fix made it a one-value enum array (`["product"]`) and the very next real onboarding
   came back with **no pillars at all** — the model answers a plain string field, and balks at that one. Keep pillar
   fields boring.
3. The two questions in Post > Plan and the reminder toast in `ShellV2`. No migration.
4. **Done, 2026-12-12.** The week is planned from the pillars — `pillarIdeas` gives one idea per evidence line,
   pillar by pillar, so two slots in a row are two different subjects, and a conversation post takes every third
   filled slot while Sales is still finding people (the mix the content plan describes). Drafts in review now count
   as used evidence, so two posts written in one week cannot teach the same line. The hook library reaches the other
   two output paths: the thread writer gets it with the copy guard as a gate and the banned formulas as advice its
   fix round acts on, and the rewrite gets it with the copy guard only, because a rewrite has no fix round and a
   failed check costs the founder their credit.

   Two things deliberately left out. The **anchor piece** is the non-goal this design already names: a pillar's posts
   do not need a long piece to exist, and writing one is its own feature. **Reserving the exact evidence line per
   slot** would need a migration: `cmo_plan_week` builds an item's body from a fixed set of keys, so a `pillar` key
   on a planned item means changing that RPC, a pgTAP test and a schema dump. Naming the pillar inside the idea costs
   nothing and gets the same result, because `pickPillar` matches on it and `freshEvidence` does the rest.
5. Salesy guards and the eval fixtures: the six `w2` fixtures each get pillars, and one fixture gets none, to hold the
   skip path honest.

## Done when

- A founder with no Library and X News returning 402 still gets a week of posts.
- `npm run cmo:eval -- --provider fake` passes; a real `w2` run on the new fixtures produces no post that names the
  product outside its product pillar.
- Two posts from the same pillar in one week never share an evidence item.
- A founder who has not answered the two questions gets pillars with no `measured` claim anywhere, and sees the
  reminder at most once a day until they answer.

## Left to the builder

- Exact wording of the two questions and of the reminder toast (the owner should write these; they are
  founder-facing).
- Whether the anchor piece is a blog post in `apps/web/content/blog` or lives only in the document for now.
- How many posts one pillar may carry before the research run is repeated.
