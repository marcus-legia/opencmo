# Product direction (owner decisions)

What the product is and who it is for, as far as code and copy need it. The reasons, the market, costs and open
questions are in the internal repo, because this one is public:
`opencmo-internal/research/0_writing/Strategy_opencmo/12 Ket luan du an.md` wins when this page disagrees; landing copy
comes from `13 Landing page content.md`; open work is in `opencmo-internal/docs/cmo/2026-11-20-viec-truoc-launch.md`.
Launch: 2027-01-11.

## The Email agent leads, for small agencies (2026-12-26)

Rank work by one question: does a new agency send good emails and get answers?

- **Customer:** small agencies in the US and the UK that sell websites, ads or SEO to local businesses.
  Setup must still read any business correctly: the product is not written for software companies.
- **The core loop:** read the agency's website → the radar finds businesses that fit → check the email address → say
  what they do and why them → write the email → the user sends it from their own Gmail → two follow-ups when they stay
  quiet → a drafted answer when they write back → Not now (comes back on its date) or Won (what the customer is worth)
  → Numbers.
- **Post comes with it.** Five agents (X, Threads, LinkedIn, Facebook, Reddit) write for the agency's own accounts from
  its content plan. After approval X, Threads, LinkedIn and Facebook go out through the connected account; a Reddit
  post is copied and pasted by the user.
- **Video is off in production** (2026-11-22). The code stays.
- **Price and demo mode:** [[docs/agents/billing]].
- **Category:** software (SaaS) to Creem. On the page: an email finder for agencies that writes the email too.
- **Never:** sending anything by itself, several accounts, selling lists of people, scraping Product Hunt, bulk email
  infrastructure, UGC or AI avatars, autopilot for emails or replies.
- **Removed:** the Sales tab and its social scan (2026-12-18: Reddit is read only for a community's rules and top
  posts), TikTok, Instagram, slideshows and video scripts, posts built on X News, the subscription and the trial.

## The app

- **Layout:** Feed · Email · Analytics on the top bar; the Post agents open from the Feed (`/app/agents/<channel>`),
  the business, "What to write", Research, Settings and Billing from the menus (`components/today/TopBar.tsx`).
- **What the Email agent does is shown from real jobs only**: working, or resting and when it runs next. Never an
  invented step, and never how it finds people.
- **Domains:** one domain, no subdomains (owner, 2026-12-01): everything is a path of `ferreto.io`, so every page builds
  the same domain's ranking and one session cookie covers it all. The app at `/app`; the blog at `/blog` (`lib/site.ts`
  `blogUrl`; `blog.ferreto.io` only 308s there); SEO pages are paths too; the editor at `/app/studio`.
