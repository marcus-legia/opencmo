"use client";

import { useEffect, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/ui";

import { DIGEST_DAYS, digestScheduleLabel, type DigestDays } from "@/lib/cmo/digest";
import type { EmailLogEntry } from "@/lib/screens/settings";

import { ErrorNote, Panel } from "../parts";

import { inputClassName } from "@/components/shadcn/input";

type Notify = { emailDigest: boolean; push: boolean; vapidPublicKey: string | null };
type PushState = "unsupported" | "needs_home_screen" | "denied" | "off" | "on" | "busy";

/** The VAPID key as the bytes `pushManager.subscribe` wants. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (base64url.length % 4)) % 4));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

/** iPhone and iPad only deliver push to a site added to the Home Screen and opened from there (iOS 16.4+). */
function needsHomeScreen(): boolean {
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return registration ? registration.pushManager.getSubscription() : null;
}

const KIND: Record<EmailLogEntry["kind"], string> = { digest: "Morning email", weekly: "Weekly report", push: "Push", expiring: "Expiring card" };
const DAYS_LABEL: Record<DigestDays, string> = { weekdays: "Weekdays", daily: "Every day", monday: "Mondays", off: "Off" };
const HOURS = [6, 7, 8, 9, 10, 12, 18];

/** "3 people · 1 follow-up · 2 posts", or why the morning was skipped. */
function summaryLine(entry: EmailLogEntry): string | null {
  const s = entry.summary;
  if (!s) return null;
  if (s.note) return s.note;
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
  return [n(s.people, "person asking", "people asking"), n(s.followUps, "follow-up", "follow-ups"), n(s.posts, "post", "posts")].join(" · ");
}

function when(iso: string, zone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString("en-GB");
  }
}

type Props = {
  digestDays: DigestDays;
  digestHour: number | null;
  emailLog: EmailLogEntry[];
  timezone: string;
  /** False on sample data: the schedule changes on this page only. */
  live: boolean;
};

/**
 * Notifications (wave 2 C3): when the morning email comes, push on this device, and the log of what was sent or skipped
 * in the last 14 days. Both only tell the founder what waits; the card is decided in the app. Push is per browser, so the
 * button speaks of "this device".
 */
export function NotifyPanel({ digestDays, digestHour, emailLog, timezone, live }: Props) {
  const [settings, setSettings] = useState<Notify | null>(null);
  const [push, setPush] = useState<PushState>("busy");
  const [error, setError] = useState<string | null>(null);
  // `digest_hour` null was the old way to turn it off: it reads as Off here, and a new schedule brings back 08:00.
  const [days, setDays] = useState<DigestDays>(digestHour === null ? "off" : digestDays);
  const [hour, setHour] = useState<number>(digestHour ?? 8);
  const [saved, setSaved] = useState<{ days: DigestDays; hour: number }>({ days: digestHour === null ? "off" : digestDays, hour: digestHour ?? 8 });
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<Notify>("/notify")
      .then(async (value) => {
        if (!alive) return;
        setSettings(value);
        // The emails' own switch (`notify_settings.email_digest`) off means no email whatever the schedule says.
        if (!value.emailDigest) {
          setDays("off");
          setSaved((was) => ({ ...was, days: "off" }));
        }
        if (!value.vapidPublicKey || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
          setPush(needsHomeScreenSafe() ? "needs_home_screen" : "unsupported");
          return;
        }
        if (Notification.permission === "denied") return setPush("denied");
        setPush((await currentSubscription()) ? "on" : "off");
      })
      .catch((err: unknown) => alive && setError(err instanceof ApiError ? err.message : "Could not load your notification settings."));
    return () => {
      alive = false;
    };
  }, []);

  const dirty = days !== saved.days || (days !== "off" && hour !== saved.hour);

  async function saveSchedule() {
    setSaving(true);
    setError(null);
    setNote(null);
    try {
      if (live) {
        await api("/cmo/settings", jsonBody(days === "off" ? { digestDays: "off" } : { digestDays: days, digestHour: hour }, "PUT"));
        // Turning a schedule on also turns the emails back on if they were stopped.
        if (days !== "off" && settings && !settings.emailDigest) {
          setSettings({ ...settings, ...(await api<Pick<Notify, "emailDigest" | "push">>("/notify", jsonBody({ emailDigest: true, push: settings.push }, "PUT"))) });
        }
      }
      setSaved({ days, hour });
      setNote(days === "off" ? "Saved. No morning email; everything still waits for you here." : `Saved. It comes ${digestScheduleLabel(days, hour)} (${timezone}).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function turnPushOn() {
    if (!settings?.vapidPublicKey) return;
    setError(null);
    setPush("busy");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return setPush(permission === "denied" ? "denied" : "off");
      const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const subscription =
        (await registration.pushManager.getSubscription()) ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(settings.vapidPublicKey) }));
      await api("/notify/push", jsonBody(subscription.toJSON(), "POST"));
      if (!settings.push) setSettings({ ...settings, ...(await api<Pick<Notify, "emailDigest" | "push">>("/notify", jsonBody({ emailDigest: settings.emailDigest, push: true }, "PUT"))) });
      setPush("on");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "This browser did not turn push on. Try again, or use email.");
      setPush((await currentSubscription().catch(() => null)) ? "on" : "off");
    }
  }

  async function turnPushOff() {
    setError(null);
    setPush("busy");
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        await api("/notify/push", jsonBody({ endpoint: subscription.endpoint }, "DELETE"));
        await subscription.unsubscribe();
      }
      setPush("off");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not turn push off. Try again.");
      setPush("on");
    }
  }

  return (
    <Panel id="settings-notify" title="Notifications">
      {/* The morning email's footer links here ("Change when it comes"). */}
      <span id="notifications" aria-hidden="true" />
      <div className="px-[18px] py-4 flex flex-col gap-4">
        {settings ? (
          <>
            <form
              className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground"
              data-testid="digest-schedule"
              onSubmit={(event) => {
                event.preventDefault();
                void saveSchedule();
              }}
            >
              <span>Morning email</span>
              <span className="flex flex-wrap items-center gap-2.5 text-foreground" style={{ flexWrap: "wrap" }}>
                <label className="text-[13px]" htmlFor="digest-days">
                  When
                </label>
                <select
                  id="digest-days"
                  className={inputClassName}
                  value={days}
                  onChange={(e) => {
                    setDays(e.target.value as DigestDays);
                    setNote(null);
                  }}
                >
                  {DIGEST_DAYS.map((d) => (
                    <option key={d} value={d}>
                      {DAYS_LABEL[d]}
                    </option>
                  ))}
                </select>
                {days !== "off" ? (
                  <>
                    <label className="text-[13px]" htmlFor="digest-hour">
                      at
                    </label>
                    <select id="digest-hour" className={inputClassName} value={hour} onChange={(e) => (setHour(Number(e.target.value)), setNote(null))}>
                      {[...new Set([...HOURS, hour])]
                        .sort((x, y) => x - y)
                        .map((h) => (
                          <option key={h} value={h}>
                            {String(h).padStart(2, "0")}:00
                          </option>
                        ))}
                    </select>
                  </>
                ) : null}
                <Button compact variant="secondary" type="submit" disabled={!dirty || saving}>
                  {saving ? "Saving…" : "Save"}
                </Button>
              </span>
              {note ? (
                <span role="status" className="text-[13px] text-success">
                  {note}
                </span>
              ) : null}
            </form>
            <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" data-testid="push-setting">
              <span>Push on this device</span>
              {push === "on" ? (
                <span className="flex flex-wrap items-center gap-2.5 text-foreground">
                  <span className="text-[13px]">On: a push when new cards wait, and before an autopilot post goes out.</span>
                  <Button compact variant="secondary" onClick={() => void turnPushOff()}>
                    Turn off
                  </Button>
                </span>
              ) : push === "off" ? (
                <span className="flex flex-wrap items-center gap-2.5 text-foreground">
                  <span className="text-[13px]">Your browser asks you first.</span>
                  <Button compact variant="secondary" onClick={() => void turnPushOn()}>
                    Turn on
                  </Button>
                </span>
              ) : push === "busy" ? (
                <span className="text-[13px] text-muted-foreground">Checking…</span>
              ) : push === "denied" ? (
                <span className="text-[13px]">This browser blocks notifications from Ferreto. Allow them in the browser&apos;s site settings, then come back.</span>
              ) : push === "needs_home_screen" ? (
                <span className="text-[13px]">
                  On iPhone and iPad, add Ferreto to your Home Screen first (Share, then Add to Home Screen), open it from there, and turn push on in Settings. Email works everywhere.
                </span>
              ) : (
                <span className="text-[13px]">This browser cannot get push from Ferreto. Email works everywhere.</span>
              )}
            </div>
          </>
        ) : !error ? (
          <span className="text-[13px] text-muted-foreground">Loading…</span>
        ) : null}
        {error && <ErrorNote>{error}</ErrorNote>}
        <div className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" data-testid="email-log">
          <span>Sent and skipped, last 14 days</span>
          {emailLog.length === 0 ? (
            <span className="text-[13px] text-muted-foreground">Nothing yet.</span>
          ) : (
            // A list, not a table: at phone width four columns squeeze the subject into one word a line.
            <ul className="m-0 flex list-none flex-col border-t p-0 [&>li]:flex [&>li]:min-w-0 [&>li]:flex-col [&>li]:gap-0.5 [&>li]:border-b [&>li]:py-2.5 [&>li]:[overflow-wrap:anywhere]">
              {emailLog.map((entry) => {
                const line = summaryLine(entry);
                return (
                  <li key={entry.id} data-status={entry.status}>
                    <span className="flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
                      <span className="font-mono tabular-nums">{when(entry.at, timezone)}</span>
                      <span>{KIND[entry.kind]}</span>
                      <span className="ml-auto [li[data-status=sent]_&]:text-success">{entry.status === "sent" ? "Sent" : "Skipped"}</span>
                    </span>
                    <span>{entry.subject ?? <span className="text-muted-foreground">No email</span>}</span>
                    {line ? <span className="text-[12px] text-muted-foreground">{line}</span> : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </Panel>
  );
}

function needsHomeScreenSafe(): boolean {
  try {
    return needsHomeScreen();
  } catch {
    return false;
  }
}
