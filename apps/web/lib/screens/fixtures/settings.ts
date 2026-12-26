import type { SettingsScreen } from "../settings";
import { ACCOUNTS, TZ } from "./shared";

/** `Settings.dc.html`. */
export const settingsFixture: SettingsScreen = {
  accounts: ACCOUNTS.filter((a) => a.platform !== "youtube"),
  cmo: { pausedAt: null },
  weeklyCreditBudget: 80,
  timezone: TZ,
  timezoneAuto: true,
  digestHour: 7,
  digestDays: "weekdays",
  emailLog: [
    { id: "log-2", kind: "digest", day: "2026-11-19", status: "sent", subject: "Priya Shah, Oakline Kitchens wrote back", line: "1 reply · 6 emails to read · 2 posts", at: "2026-11-19T01:00:00.000Z" },
    { id: "log-1", kind: "digest", day: "2026-11-18", status: "skipped", subject: null, line: "Nothing new: nobody to answer, no new email to read, no post due", at: "2026-11-18T01:00:00.000Z" },
  ],
  plan: { name: "Starter", credits: 312 },
  autopilot: { platforms: ["x"], hours: 12, note: null, paused: false },
};

export const settingsEmpty: SettingsScreen = {
  accounts: [],
  cmo: { pausedAt: null },
  weeklyCreditBudget: 0,
  timezone: "UTC",
  timezoneAuto: true,
  digestHour: null,
  digestDays: "weekdays",
  emailLog: [],
  plan: { name: "Free", credits: null },
  autopilot: { platforms: [], hours: 12, note: null, paused: false },
};
