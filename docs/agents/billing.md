# Billing

Owner decisions of 2026-11-04 and after. Creem's own docs are in `docs/creem-llm.txt`.

- **Creem is the only payment provider (merchant of record).** Polar was removed on 2026-11-05: code, tables and env. Do
  not bring it back.
- **Payment model: credits, pay as you go (owner, 2026-12-23).** No subscription, no plan, no trial. One-time top-ups of $10, $20, $50 and $100; 1 credit is $1 and does not expire. No Creem meters, credit
  wallets or Auto-refill: our credit ledger is the only balance, and Creem only collects money and reports that it was
  paid. Subscriptions sold before the change still work.
- **1 credit is 1000 units in the database.** Every column, RPC and `capabilities.json` holds units; only
  `lib/billing/credits.ts` turns them into what a person reads.
- **What each piece of work costs is `work_prices`** (data). `price_list()` is what Billing and the landing page show:
  the Email agent as a day's total, never a price per person or per email. Never write "$10 a month" or "pay only for
  what you use": connected accounts are charged by the day.
- **The answer Ferreto drafts when someone writes back is free** (`outreach_reply`, proposed 2026-12-26): one model call,
  only for people already paid for as found, at most 40 a day.
- **What came back is shown beside what it took.** Won asks what the customer is worth (`outreach_people.won_cents`, may be
  left out). Numbers, the Feed and the won card show the sum per currency beside `outreach_spent`: the radar, the
  connected Gmail and the agent's own runs, read from the ledger. Never estimate either side and never convert a currency.
- **Demo mode (owner, 2026-12-22).** An account that never topped up keeps what its one setup made, reads all of it, and
  changes nothing. `withApi` refuses its writes with a 402 (`demo: "allowed"` only to get in, pay and leave) and the
  RPCs a browser can call check `cmo_require_paid`. In the app a press opens Add credits; what only changes the view
  carries `data-demo="ok"`. After the first top-up an account never returns to the demo, at any balance; only a full
  refund closes it.
- **Automatic top-ups (owner, 2026-12-26: with a monthly budget) are the founder's choice, off by default.** Creem keeps the card ("Card-on-file
  charges") and we ask it to charge: under the founder's line, one a day, never past their monthly limit
  (`auto_topups_claim`, hourly cron). Our row id is the Idempotency-Key; credits still come only from
  `checkout.completed`; a refused card turns it off. Paying with another card replaces the saved one.
  Never charged: after a refund or a dispute (it turns off), an account being deleted, a card whose customer has another
  email, or while the last charge's credits have not arrived. `auto_topup_begin` checks all of it again right before each
  request; keep that call the only way to a charge. Hidden until Creem
  turns it on for the store and "Auto top-ups" is on for each product; then set `billing_catalog.saves_card_since`.
- **Emails about credits** (low, out, automatic top-up done or refused: `lib/notify/credits.ts`) go even when the morning
  email is off, once each until the next top-up.
- **Connected accounts are paid from a reserve.** Three days of each are kept aside, so a scheduled post still goes out.
  At zero, new work stops and what was approved still goes out; accounts nobody pays for are disconnected
  (`account_fees_run`, in the cleanup cron).
- **An account that never paid is deleted 12 months after sign-up** (`purge_unpaid_accounts`; owner, 2026-12-26). The demo
  bar shows the date in the last 30 days (`useDeletionDate`); no email goes out.
- **Unused credits are refunded within 7 days** of a top-up.
- **A hold is the most a piece of work costs.** The radar may find more people than it held for; the extra ones are free
  (`outreach_radar_finish`), and a person is charged once (`outreach_people.billed_task`). Moving credits already held uses
  `credit_settle`, never `credit_hold`, which asks for them again above the reserve.
- **Prices are tested in production.**
  - Price and credits per product live in the billing catalogue (data), not in code or copy.
  - Pages read displayed prices from the catalogue. Never hardcode a price on the landing page or in docs.
  - `node scripts/creem-catalog.mjs` creates the four top-ups in Creem and puts them on sale. It never deletes a product
    id someone paid for.
- **Credits are granted once per payment.** Top-ups grant on `checkout.completed`, keyed by order. A refund or dispute takes back the credits of that payment:
  what the balance has at once, and what running work gives back later when it commits (`credit_short_take`). Credits really used
  stay used, and credits added after the refund are never taken for it.
- **Every image or video generation prompt goes through the Creem Moderation API**, and only through it (no check of
  our own on prompts, D8). This is a Creem requirement for AI generation products: without it the account can be
  suspended.
- **Creem approved the live store** (owner, 2026-12-02). An approved store can still be put in review or suspended if
  it sells, or looks like it sells, something on the lists below, so keep checking new features and site copy against them.
- **Creem's account review decides what we may sell** (`docs/creem-llm.txt`, "Account Reviews" and "AI Wrapper
  Compliance"; read 2026-11-16). A **Rejected** store is final, with no re-review; only "Changes requested" can be
  fixed and resubmitted. So check a feature or a landing claim against these lists before building or writing it:
  - **Prohibited:** "Online traffic and engagement services" (why we never auto-like, follow, comment, reply or run
    several accounts), "Third-party content downloaders", "Face-swap, deepfake, and face-manipulation tools".
  - **Restricted** (needs a previous processor's history, chargeback rate and "an established and proven track record"):
    "Services of any kind, including … marketing", and "Generative AI products … text-to-image and text-to-video". A new
    store has no track record, so the landing page sells the software (drafts, approvals, scheduling, the editor), not
    a done-for-you service, and AI image/video generation is never the headline feature.
  - **Review checklist:** the product is live, no fake reviews or inflated user counts, pricing visible, Terms and
    Privacy reachable, the support email on the site matches the one in Creem, AI generation has the Moderation API
    and an Acceptable Use Policy. Creem may make a test purchase with a 100% discount code, so sign-up → pay → use
    must work for real; the site must be reachable during review (no Cloudflare bot challenge, password or
    maintenance page).
  - Creem reviews **our** product, not our customers' niches: a customer in health or finance is a content-moderation
    question, not a Creem one.
  - Creem has a built-in **Affiliate Program**; use it before adding an outside affiliate tool.
