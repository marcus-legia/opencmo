/**
 * Every email Ferreto sends, on made-up people, for the checks (`layout.check.ts`) and to look at
 * (`scripts/email-previews.mts`). A new email is added here, so it is checked and seen like the others.
 */

import { buildDigest, digestScheduleLabel, type DigestInput } from "../cmo/digest";
import { buildWeekly, type WeeklyInput } from "../cmo/weekly-report";
import { readTodo } from "../outreach/todo";

import { accountNoticeMail } from "./account-notices";
import { creditMail } from "./credits";
import { outOfCreditMail } from "./ai-credit";
import { accessRequest } from "./early-access";
import { buildReplyAlert } from "./reply-alert";
import { trialReminder } from "./trial-reminder";
import { welcomeEmail } from "./welcome";

const APP = "https://ferreto.io";
const STOP = `${APP}/unsubscribe?token=sample`;
const NOW = new Date("2027-01-12T13:00:00Z");

const TODO = readTodo({
  replies: 1,
  back: 1,
  followUps: 2,
  ready: 6,
  fresh: 6,
  people: [
    { id: "1", name: "Oakline Kitchens", person: "Priya Shah", kind: "reply", replyId: "r1", text: "Yes, this is on my list. Can you send two examples and tell me what a page like that costs?" },
    { id: "2", name: "Summit HVAC", person: "Dan Ortiz", kind: "back", replyId: null, text: "" },
  ],
  drafts: [
    { name: "Harbor Family Dental", subject: "Your Round Rock clinic page" },
    { name: "Cedar & Sons Roofing", subject: "Eleven questions before a quote" },
    { name: "Juniper Physio", subject: "Who will I see at Juniper?" },
  ],
});

const POSTS = [
  { id: "p1", title: "A dentist asked why nobody books online. Their button said “Submit”.", platform: "LinkedIn" },
  { id: "p2", title: "Three things we check on a local business’s site before we write to them", platform: "X" },
];

const morning: DigestInput = {
  appUrl: APP,
  dateLabel: "Tuesday 12 Jan",
  timezone: "America/Chicago",
  now: NOW,
  posts: { waiting: 2, firstId: "p1", nextAt: "2027-01-12T20:00:00Z", autopilot: false, platform: null, list: POSTS },
  outreach: TODO,
  schedule: digestScheduleLabel("weekdays", 8),
  unsubscribeUrl: STOP,
  waiting: [],
  wentOut: [],
  stuck: [],
};

const weekly: WeeklyInput = {
  appUrl: APP,
  dateLabel: "Monday 18 Jan",
  week: { sent: 42, replied: 5, won: 1, earned: [{ currency: "USD", cents: 420_000 }] },
  review: [{ label: "Best post", text: "“Their button said Submit” · LinkedIn · 2.4× your usual" }],
  posts: [
    { title: "A dentist asked why nobody books online. Their button said “Submit”.", where: "LinkedIn" },
    { title: "Three things we check on a local business’s site before we write to them", where: "X" },
  ],
  outreach: { ...TODO, back: 0, followUps: 0, people: TODO.people.slice(0, 1) },
  schedule: digestScheduleLabel("weekdays", 8),
  unsubscribeUrl: STOP,
};

type Mail = { subject: string; text: string; html: string };

export const EMAIL_SAMPLES: Record<string, Mail> = {
  "01-welcome": welcomeEmail({ appUrl: APP }),
  "02-morning": buildDigest(morning),
  "03-morning-emails-only": buildDigest({ ...morning, outreach: { ...TODO, replies: 0, back: 0, followUps: 0, people: [] }, posts: { waiting: 0, firstId: null, nextAt: null, autopilot: false, platform: null } }),
  "04-morning-posts-only": buildDigest({ ...morning, outreach: undefined }),
  "05-weekly": buildWeekly(weekly),
  "06-reply": buildReplyAlert(
    { name: "Oakline Kitchens", personName: "Priya Shah", from: "priya@oakline.example", body: "Hi Sam,\n\nYes, this is on my list. Can you send two examples and tell me what a page like that costs?\n\nPriya" },
    APP,
    `${STOP}&list=replies`,
  ),
  "07-credits-low": creditMail({ kind: "low", days: 2 }, APP),
  "08-credits-out": creditMail({ kind: "out" }, APP),
  "09-topup-charged": creditMail({ kind: "charged", dollars: 20 }, APP),
  "10-topup-failed": creditMail({ kind: "failed", dollars: 20 }, APP),
  "11-gmail-lost": accountNoticeMail({ kind: "mailbox_lost", address: "sam@reyesweb.example" }, APP),
  "12-posting-account-lost": accountNoticeMail({ kind: "account_lost", platform: "LinkedIn", handle: "Reyes Web Studio" }, APP),
  "13-account-deletion": accountNoticeMail({ kind: "deletion", at: new Date("2028-01-11T00:00:00Z") }, APP),
  "14-early-access-to-us": accessRequest("sam@reyesweb.example", "reyesweb.example"),
  "15-trial-ends": trialReminder({ endsAt: new Date("2027-01-14T00:00:00Z"), priceCents: 6900, interval: "month", appUrl: APP }),
  "16-ai-credit-to-us": outOfCreditMail(),
};
