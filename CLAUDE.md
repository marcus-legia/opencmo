# CLAUDE.md

Guidance for Claude Code and other coding agents in this repository. Human contributors: see
[CONTRIBUTING.md](CONTRIBUTING.md); the rules are the same. `[[path]]` is a wiki link to a file, from the root of this
repo; `[[internal:path]]` is a file in the sibling repo `../opencmo-internal` (the owner's notes, in Vietnamese).
A code comment citing `CLAUDE.md "<section>"` (Known traps, Verify by looking, Strategy…) means the section of that name,
now in `docs/agents/`.

## Read first, every session

1. [[internal:docs/cmo/2026-11-20-viec-truoc-launch]]: **the work note**, what is open before the launch on
   2027-01-11, what the owner must decide, what is done. Tick an item there when you finish it; add new work to it.
2. [[internal:research/0_writing/Strategy_opencmo/12 Ket luan du an]]: the project's conclusions (customer, product,
   price, marketing). It wins when anything here disagrees.
3. [[internal:research/0_writing/Strategy_opencmo/13 Landing page content]]: **the source of every word on the
   landing page** (its newest version is at the top). Read it before changing landing copy. Keep the lines the owner
   chose; change only what the product changed since.
4. Whatever below touches your task: [[docs/agents/strategy]], [[docs/agents/product-rules]],
   [[docs/agents/engineering]], [[docs/agents/billing]], [[docs/agents/working-style]].

Write the owner's decisions into the work note (or the session's memory), not only into a plan: a decision buried in a
plan gets lost. **This repo is public:** strategy, costs, margins and how the radar finds people go in the internal
repo, never in a file, commit message or PR here.

## Project

**Ferreto** (renamed from OpenCMO on 2026-11-18) finds small agencies their next clients by email. It reads the
agency's website, looks every morning for local businesses that could use their work, checks an email address for each
one, and writes the first email, two follow-ups and a draft answer when someone writes back. The user reads each email
and presses Send; it leaves from their own Gmail.

- **Customer (owner, 2026-12-26):** small agencies in the US and the UK that sell websites, ads or SEO to local
  businesses (the landing page says one to five people). Code, SQL and older docs say "founder" for the user; new copy and prompts speak to an agency.
- **Email agent leads; Post comes with it.** Email (`/app/agents/email`: Drafts, Replies, People, Numbers, Radar, Settings) is
  first in the app and on the landing page. Five Post agents write for the agency's own X, Threads, LinkedIn, Facebook
  and Reddit. The video editor is off in production (`lib/editor-flag.ts`); its code stays.
- **Gone, do not bring back:** the Sales tab and its scan for people asking on social networks (`sales_scan`, reply
  ideas, DM drafts), the $69 plan, the trial.
- **Price:** credits, pay as you go, no subscription. An account that never paid is in demo mode: it reads what its one
  setup made and changes nothing ([[docs/agents/billing]]).
- Domains: one domain, **no subdomains** (owner, 2026-12-01): `ferreto.io`, app at `/app`, blog at `/blog` (`lib/site.ts` `blogUrl`,
  never a hard-coded `/blog`; `blog.ferreto.io` only 308s there), SEO pages as paths; `ferreto.app` redirects (308) to
  `ferreto.io`. `opencmo.io` is gone. Package, SQL and env names (`@opencmo/*`, `OPENCMO_*`) keep the old name;
  everything a user reads says Ferreto.
- One system: Next.js + Supabase + a Modal worker. No second runtime. Motion is one renderer (Remotion,
  `clip-motion`); the editor is one runtime (`clip-render`). No three.js or Lottie in the app or the editor.
- `docs/` holds only what stays current ([[docs/README]]); a wave's plan goes in its PR or the work note. The owner's
  own notes live in `../opencmo-internal`.

## Rules you must not break

Details and the reasons: [[docs/agents/product-rules]], [[docs/agents/strategy]], [[docs/agents/billing]].

- **Assist, never act.** Nothing goes out (email, follow-up, answer, post) unless the user sends or approves it, from
  their own account. No automatic liking, following, commenting, several accounts or fake engagement. The one exception
  is narrow per-platform autopilot for single posts (X, Threads, LinkedIn); do not widen it.
- **Cold email stays lawful and honest.** No first email or follow-up without the sender's signature and postal
  address; someone who says no is never written to again; a drafted answer never invents a price, time, number or link.
- **How the radar finds people is secret.** An email, the app, the landing page or this repo's docs never say it.
- **Copy:** software, not a service ("drafts you approve and send"). No "AI CMO", "in your voice", "marketing team",
  model names as features, or "coming soon". Every claim must be true of the code. Landing words are built on keywords
  pulled from DataForSEO, never on what the model already knows (owner, 2026-12-26). Every word a person reads goes
  through `NO_AI_SLOP`.
- **Video is the user's own:** upload only, no link import, no clipping tool.
- **Creem is the only payment provider.** Prices live in `billing_catalog` and `work_prices`, never in code or copy.
  Image and video prompts go through Creem's Moderation API. Check a feature or a claim against Creem's prohibited and
  restricted lists before building it ([[docs/agents/billing]]).
- **Charge before running:** the price is known before the work starts, credits are held, and work that fails is given
  back.
- **One model provider: Claude** (Sonnet to write, Opus to plan content and write first lines, Haiku for small tasks).

## Engineering essentials

Details: [[docs/agents/engineering]].

- **UI is shadcn/ui (owner, 2026-12-20).** Every app page (everything but the landing page) is built from shadcn/ui
  components in `apps/web/components/shadcn` (`components.json`; `cn` in `lib/utils.ts`), styled with Tailwind
  utilities. Add a missing component from shadcn's source, not a hand-made one. Its colours map to the app's `.k`
  tokens in `app/globals.css`, so never add a hex. Keep the social platform logos (`components/today/platform-logos`)
  as they are. The old stylesheets sit in the `legacy` cascade layer (`styles/root-legacy.css`,
  `styles/app-legacy.css`), under Tailwind's utilities: write no new `.ui-*`, `.v2-*` or other page class, and drop a
  sheet from that list once no page uses it. `components/ui` (Button, Panel, Field, Toggle, Tabs…) is built on the
  shadcn components; for an element that must stay a `<Link>`, `<summary>` or native `<select>`, use the recipes in
  `components/shadcn/classes.ts` (`buttonVariants`, `surface`, `chip`, `segment`…). Page layout still in the legacy
  sheets moves to Tailwind page by page.
- Every write goes through an ownership-checking RPC; money only through `credit_hold` / `credit_settle` /
  `credit_refund` / `credit_held`. Validate in three layers (zod, RPC, worker). Files never pass through Next.js.
- A migration needs a pgTAP test in `supabase/tests/`; then regenerate `supabase/schema/current.sql` with
  `scripts/dump-schema.sh`. A new table grants nothing to `anon`/`authenticated` beyond what the app reads.
- Peak RAM per job < 2 GB. Never load video frames into Python, no MoviePy, `-ss` before `-i`, user media read with an
  explicit format.
- Green tests do not prove a video works: extract a frame from the full-size file and look at it.

```bash
npm run dev                          # Docker → local Supabase → Next.js + worker (127.0.0.1:3000)
npm run db:reset && npm run db:test  # migrations + pgTAP
npm run typecheck && npm run build
cd apps/web && npm run check:contracts && npm run check:blog && npm run test:e2e
```

## Language

Everything in this repo is **English**: code, comments, docs, commits, PRs and all user-facing text, including SQL
`raise exception` messages, `jobs.error` and route-handler errors (they reach the user verbatim). Translate an older
Vietnamese comment when you touch its block. Comments explain why, not what. Exception: research reports in
`docs/research/` are in Vietnamese ([[docs/research/README]]).

## Working style

Details: [[docs/agents/working-style]].

- Don't expand scope; note out-of-scope ideas in the PR, an issue or the work note.
- **One commit, one push per task (owner, 2026-12-01).** Every push can start a paid Vercel build, so finish and check
  the work locally, then commit it once, push once and open the PR. Gather review and CI fixes into one push too. In
  English. Deploys, merges, production migrations and force-pushes wait for the owner.
- Parallel sessions share one branch and one PR, with file ownership decided before they start.
- You are also the owner's product advisor: recommend, with the cost and what it replaces; disagree when the evidence
  says so.
