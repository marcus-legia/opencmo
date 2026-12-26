# The emails Ferreto sends a founder

Not the cold emails a founder sends (those leave from their own Gmail, `lib/outreach`). Every one uses the layout in
`apps/web/lib/notify/layout.ts` (the logo: [[docs/brand]]) and has a sample in `lib/notify/samples.ts`, which the checks read. To look at them all:

```bash
cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx scripts/email-previews.mts /tmp/emails
```

| Email | When | Where | Can be stopped |
|---|---|---|---|
| Welcome | First sign-in, once | `welcome.ts`, from `app/auth/callback` | One email |
| Morning email | At `digest_hour` on `digest_days` (default weekdays, 08:00 local), only when someone wrote back, a "not now" is due, a first email was written since the last one, or a post is due that day | `lib/cmo/digest.ts`, `send.ts` | Settings, or the link in it |
| Weekly report | Monday, in place of the morning email | `lib/cmo/weekly-report.ts` | With the morning email |
| Someone wrote back | At once from the webhook, else the next hour | `reply-alert.ts` | The Email agent's settings, or the link in it |
| Credits low, credits out | Once per top-up: under 3 days at the last week's pace; under the price of one post | `credits.ts` | No |
| Automatic top-up went through, or did not | The hour after | `credits.ts` | No |
| Gmail or a posting account lost its connection | 10 minutes to an hour after | `account-notices.ts` | No |
| Account about to be deleted | 30 and 7 days before (an account that never paid, 12 months after sign-up) | `account-notices.ts` | No |
| Trial ends | A day before; only for a trial started before credits replaced the plan | `trial-reminder.ts` | No |
| Anthropic is out of credit | To us, at most once a day (UTC), when a call on the shared key is refused for it | `ai-credit.ts`, from `lib/cmo/jobs/llm.ts` and `lib/agent/loop.ts` | |
| Early access asked for | To us, from the landing page's form | `early-access.ts` | |

Receipts come from Creem, not from us.

## Rules

- An email only opens things behind login. No link in it decides, sends or approves: mail scanners open links.
- A stop link stops only the email it is in. An email about money or the account carries none, and no
  `List-Unsubscribe` header either.
- One button. Orange for the Email agent's work, blue for the rest.
- Never say how Ferreto finds people.
- Each send is claimed in SQL first and given back when it fails, so it goes once and is tried again the next hour.
  The `Idempotency-Key` covers a try that timed out after it went.

## Sending for real

`RESEND_API_KEY` and `OPENCMO_EMAIL_LIVE=1` on Vercel, both needed; `OPENCMO_EMAIL_FROM` is the sender. Modal calls
`/api/cron/cmo-digest` (:02) and `/api/cron/cmo` (:05) every hour. The digest route answers with how many founders were
due and how many got one, which Modal logs as `Digest: {...}`.
