# The Ferreto brand

One look for the landing page, the blog, the app, the emails and the share cards. The drawings and every picture made
from them come from `apps/web/scripts/build-brand.mts`: change a drawing, run it, look at every file, commit.

```bash
cd apps/web && npx tsx scripts/build-brand.mts   # BRAND_CHROMIUM=<path> when Playwright has no browser of its own
```

## The logo

| | Where |
|---|---|
| **The ferret at its laptop**, moving (`public/logo.svg`), then the name | The top of the landing page, the blog, the legal pages and sign-in (`LogoMark`); the emails (`public/email/logo.gif`) |
| **The ferret's face** on ink (`public/icon.svg`), alone or then the name | Small or signed in: the app's top bar, setup (`Brand`), favicon, home-screen icons, notifications, share cards, profile pictures |

The name is "Ferreto" in Inter ExtraBold, tracked -0.03em. As a picture with the name: `assets/brand/lockup.svg`, and
`lockup-on-dark.svg`. On orange, what is orange in the ferret turns to paper (`ON_BRAND` in the script). Do not draw a
letter F in a box, and do not bring back the white robot of OpenCMO.

## Colour and type

| | Light | For |
|---|---|---|
| Paper | `#f3f3ee`, a grid of `#cfcfc2` dots | The public pages; plain behind long reading |
| Ink | `#2b2723` | Text, the ground of the face |
| Orange | `#ef4a1a`; `#d63d11` behind white text | The logo, the main button of the public pages, the Email agent's work in the app |
| Blue | `#2557d6` | Keywords in a headline, links, every other button of the app and the emails |
| Fur | `#d8b088` | The ferret only |

Inter everywhere: 800 for a page's headline, 700 for section titles, 600 for labels and buttons. No spaced capitals.
Rounded corners, pill buttons. Tokens: `styles/landing-home.css` (home), `styles/landing.css` (`.site`: the other public
pages), `styles/ui-system.css` (`.k`: the app), `lib/notify/layout.ts` (emails).

## Share cards

`ogCard({ kicker, title, footer, keyword })` in `lib/og/card.tsx` draws every page's card. `keyword` is the part of the
title in blue. A title under 80 characters keeps its size in a phone's feed.

## The emails

The logo plays for 4.8 seconds and rests on its first frame: longer movement beside text needs a way to stop it (WCAG
2.2.2). The first frame is the whole logo, for clients that show only that one, and Apple Mail shows the still picture
to a reader who asked for less motion. It is only in the emails Ferreto sends a founder, never in the cold emails a
founder sends.

The picture beside the sender's name is not in the email, and each provider has its own way:

| Provider | What it needs | Moves? |
|---|---|---|
| Gmail, through the Google Account of the exact From address | `assets/brand/sender.gif` or `sender.png` as that account's photo | Seen moving in some views; Google does not promise it |
| Gmail, BIMI | DMARC at `p=quarantine` or `reject`, a mark certificate (over $1,000 a year; without a registered trademark, a year of public use of the logo), then a `default._bimi` TXT record to `public/brand/bimi.svg` and the certificate | No |
| Apple Mail, Branded Mail | DMARC at `p=quarantine` or `reject`, the domain and the business verified in Apple Business Connect, `sender.png` (1024 px). Free | No |

Profile pictures and covers for X and LinkedIn: `assets/brand/social/`.
