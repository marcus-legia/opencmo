"use client";

import { UNITS_PER_CREDIT } from "@/lib/billing/credits";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import type { AccountSummary } from "@/components/clipping/web/AccountUsage";
import { ApiKeys } from "@/components/clipping/web/ApiKeys";
import { ConnectedApps } from "@/components/clipping/web/ConnectedApps";
import { ThemeSwitch } from "@/components/theme";
import { Button } from "@/components/ui";
import { formatBytes } from "@/lib/upload";
import { AUTOPILOT_HOURS, AUTOPILOT_PLATFORMS, BUDGET_MAX, BUDGET_MIN, type Autopilot, type SettingsScreen as Data } from "@/lib/screens/settings";

import { publishAutopilot, useAutopilotChanges } from "@/components/today/autopilot";
import { PageHeader as UiPageHeader } from "@/components/today/PageHeader";

import { PauseButton } from "../brain/PauseButton";
import { ErrorNote, Panel, SkeletonBlocks } from "../parts";
import { isSample, useScreen } from "../useScreen";
import { PlatformBadge } from "@/components/today/platform-logos";

import { ACCOUNTS_PANEL_ID, AccountsPanel } from "./AccountsPanel";
import { DeleteAccount } from "./DeleteAccount";
import { NotifyPanel } from "./NotifyPanel";
import { TrackingPanel } from "./TrackingPanel";


import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { SCREEN_HOST } from "@/components/today/frame";

function zones(current: string): string[] {
  // Every zone the browser knows; the RPC checks the name against Postgres' list on save.
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return all.includes(current) ? all : [current, ...all];
}

function offset(zone: string): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part ? ` (${part.value.replace("GMT", "UTC")})` : "";
  } catch {
    return "";
  }
}

/** The choice that follows the device, as the select's value; no IANA zone has this name. */
const AUTO = "auto";

function deviceZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

export function SettingsScreen({ mcpEndpoint, paid, editor = false }: { mcpEndpoint: string | null; paid: boolean; editor?: boolean }) {
  const [state] = useScreen("settings");

  return (
    <div className={SCREEN_HOST} data-testid="v2-settings">
      <UiPageHeader title="Settings" status={state.status === "ready" && isSample(state.live) ? "Sample data" : undefined} />
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4 [&_#timezone]:min-w-[min(320px,100%)]">
          {state.status === "loading" && <SkeletonBlocks />}
          {state.status === "error" && <ErrorNote>{state.message}</ErrorNote>}
          {state.status === "ready" && <SettingsBody data={state.data} live={state.live} />}
          <section aria-labelledby="appearance-title" className="flex min-w-0 flex-col rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="settings-appearance">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 border-b px-[18px] py-3.5">
              <h2 id="appearance-title" className="m-0 flex flex-wrap items-center gap-2.5 text-[15px] leading-normal font-semibold text-foreground">
                Appearance
              </h2>
            </div>
            <div className="px-[18px] py-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 [&>.text-\[13px\]]:min-w-0 [&>.text-\[13px\]]:flex-[1_1_240px]">
              <ThemeSwitch className="w-max flex-none" />
            </div>
          </section>
          {/* Today's account, API keys and connected apps: kept whole so nothing the old page did is lost. */}
          <AccountPanel paid={paid} editor={editor} />
          {/* The MCP server's tools are all the editor's (packages/mcp-server): with the editor off in production, a key
              would connect to nothing the founder can use (E2E 2026-11-22). */}
          {editor ? (
            <div id="api-keys" className="grid scroll-mt-6 grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] gap-4">
              <ApiKeys endpoint={mcpEndpoint} paid={paid} />
              <ConnectedApps paid={paid} />
            </div>
          ) : null}
        </div>
    </div>
  );
}

const AUTOPILOT_LABEL: Record<(typeof AUTOPILOT_PLATFORMS)[number], string> = { x: "X", threads: "Threads", linkedin: "LinkedIn" };

/**
 * Autopilot (owner, 2026-11-12): posts on a connected account go out without Approve, after a review window. Saved on
 * every change, on its own route, so a slip of the hand on the budget field never turns it on.
 */
function AutopilotField({ initial, accounts, live }: { initial: Autopilot; accounts: Data["accounts"]; live: boolean }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = (id: string) => accounts.some((a) => a.platform === id && a.status === "connected");
  // The top bar's switch changes the same setting while this block is on screen.
  useAutopilotChanges(useCallback((next: Autopilot) => setValue(next), []));

  async function send(request: Pick<Autopilot, "platforms" | "hours"> | { paused: boolean }) {
    setBusy(true);
    setError(null);
    try {
      // Sample settings change only on this page.
      const next = live
        ? await api<Autopilot>("/cmo/autopilot", jsonBody(request, "paused" in request ? "PATCH" : "PUT"))
        : { ...value, ...request, note: null };
      setValue(next);
      publishAutopilot(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your settings.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground m-0 border-0 p-0 [&_legend]:pb-1.5" data-testid="settings-autopilot">
      <legend>Post without asking me</legend>
      {value.paused && value.platforms.length > 0 ? (
        <span role="status" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
          <span className="text-[13px]">Autopilot is off from the top bar. Your choices are kept; every post waits for your Approve.</span>
          <Button variant="secondary" disabled={busy} onClick={() => void send({ paused: false })}>
            Turn on
          </Button>
        </span>
      ) : null}
      {/* One row per platform: its logo, what happens, a switch (owner, 2026-11-29: the boxes were ugly). */}
      <ul className="mx-0 mt-1 mb-0 list-none rounded-[10px] border bg-card p-0">
        {AUTOPILOT_PLATFORMS.map((id) => {
          const on = value.platforms.includes(id);
          const ready = connected(id);
          return (
            <li key={id} className="flex items-center gap-3 px-3 py-2.5 [&+&]:border-t" data-on={on || undefined}>
              <PlatformBadge platform={id} size={24} />
              <span className="flex min-w-0 flex-auto flex-col gap-px [&_a]:text-primary-text">
                <b>{AUTOPILOT_LABEL[id]}</b>
                {ready ? null : (
                  <span className="text-[12px] text-muted-foreground">
                    <a href={`#${ACCOUNTS_PANEL_ID}`}>Connect it first</a>
                  </span>
                )}
              </span>
              <button
                type="button"
                className="relative h-6 w-10 flex-none cursor-pointer rounded-full border-0 bg-input p-0 after:absolute after:top-[3px] after:left-[3px] after:size-[18px] after:rounded-full after:bg-white after:shadow-[0_1px_2px_rgba(0,0,0,0.2)] after:transition-[left] after:duration-150 after:content-[''] aria-checked:bg-primary aria-checked:after:left-[19px] disabled:cursor-default disabled:opacity-50"
                role="switch"
                aria-checked={on}
                aria-label={`Post on ${AUTOPILOT_LABEL[id]} without asking me`}
                disabled={busy || (!ready && !on)}
                onClick={() => void send({ platforms: on ? value.platforms.filter((p) => p !== id) : [...value.platforms, id], hours: value.hours })}
              />
            </li>
          );
        })}
      </ul>
      <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="autopilot-hours">
        Time to change a post first
        <select
          id="autopilot-hours"
          className={inputClassName}
          value={value.hours}
          disabled={busy}
          onChange={(e) => void send({ platforms: value.platforms, hours: Number(e.target.value) as Autopilot["hours"] })}
        >
          {AUTOPILOT_HOURS.map((hours) => (
            <option key={hours} value={hours}>
              {hours} hours
            </option>
          ))}
        </select>
      </label>
      {value.note ? <span className="text-[12px] text-destructive" role="status">{value.note}</span> : null}
      {error && <ErrorNote>{error}</ErrorNote>}
      <span className="text-[12px] text-muted-foreground">
        Single posts only. Replies, threads and anything you briefed in the chat always wait for you. Skip three in a row and it turns itself off.
      </span>
    </fieldset>
  );
}

function SettingsBody({ data, live }: { data: Data; live: Record<keyof Data, boolean> }) {
  const [budget, setBudget] = useState(String(data.weeklyCreditBudget / UNITS_PER_CREDIT));
  const [zoneChoice, setZoneChoice] = useState(data.timezoneAuto ? AUTO : data.timezone);
  const [savedChoice, setSavedChoice] = useState(zoneChoice);
  const [device] = useState(deviceZone);
  const autoZone = device ?? data.timezone;
  const timezone = zoneChoice === AUTO ? autoZone : zoneChoice;
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pausedAt, setPausedAt] = useState(data.cmo.pausedAt);
  const zoneList = useMemo(() => zones(data.timezone), [data.timezone]);
  const savesForReal = live.weeklyCreditBudget && live.timezone;
  const budgetNumber = Math.round(Number(budget) * UNITS_PER_CREDIT);
  const budgetOk = budget.trim() !== "" && Number.isInteger(budgetNumber) && budgetNumber >= BUDGET_MIN && budgetNumber <= BUDGET_MAX;
  const dirty = budgetNumber !== data.weeklyCreditBudget || zoneChoice !== savedChoice;

  async function save() {
    if (!budgetOk) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      // Sample settings change only on this page; live ones go through `save_cmo_settings` (brain plan W1-1).
      if (savesForReal) await api("/cmo/settings", jsonBody({ weeklyCreditBudget: budgetNumber, ...(zoneChoice !== savedChoice ? { timezone, timezoneAuto: zoneChoice === AUTO } : {}) }, "PUT"));
      setSavedChoice(zoneChoice);
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save your settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <AccountsPanel accounts={data.accounts} live={live.accounts} />
      <TrackingPanel />

      <div className="flex flex-wrap items-stretch gap-5 [&>section]:flex-[1_1_100%]">
        <Panel id="settings-your-cmo" title="Planning">
          <form
            className="px-[18px] py-4 flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="budget">
              Weekly limit
              <span className="flex flex-wrap items-center gap-2.5 text-foreground">
                <input
                  id="budget"
                  className={cn(inputClassName, "w-auto min-w-[120px] max-w-full flex-none self-start font-mono tabular-nums")}
                  inputMode="decimal"
                  value={budget}
                  aria-invalid={!budgetOk}
                  aria-describedby="budget-note"
                  onChange={(e) => {
                    setBudget(e.target.value.replace(/[^0-9.]/g, ""));
                    setSaved(false);
                  }}
                />
                <span id="budget-note" className="text-[13px]">
                  credits a week, the most Ferreto spends on planning and posts
                </span>
              </span>
            </label>
            {!budgetOk && <span className="text-[12px] text-destructive">Use a number from {BUDGET_MIN} to {(BUDGET_MAX / UNITS_PER_CREDIT).toLocaleString("en-US")}.</span>}
            <label className="flex min-w-0 flex-col gap-1.5 text-sm font-medium text-foreground" htmlFor="timezone">
              Your time zone
              <select
                id="timezone"
                className={inputClassName}
                value={zoneChoice}
                aria-describedby="timezone-note"
                onChange={(e) => {
                  setZoneChoice(e.target.value);
                  setSaved(false);
                }}
              >
                <option value={AUTO}>Automatic: {autoZone}{offset(autoZone)}</option>
                {zoneList.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                    {zone === zoneChoice ? offset(zone) : ""}
                  </option>
                ))}
              </select>
              <span id="timezone-note" className="text-[13px] font-normal text-muted-foreground">
                Your agents start at 06:00 in this time zone. Automatic follows this device.
              </span>
            </label>
            <AutopilotField initial={data.autopilot} accounts={data.accounts} live={live.autopilot} />
            {error && <ErrorNote>{error}</ErrorNote>}
            <span className="flex flex-wrap justify-end gap-2">
              <Button type="submit" variant="on-dark" disabled={!dirty || !budgetOk || saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
              {saved && (
                <span role="status" className="text-[13px] text-success">
                  Saved. The next brief uses it.
                </span>
              )}
            </span>
          </form>
        </Panel>

        {/* The off switch as a plain row (2026-11-29): the dark card and its Billing/Brand links repeated the menu. */}
        <section aria-labelledby="off-title" className="flex min-w-0 flex-col rounded-xl border bg-card text-card-foreground shadow-sm" data-testid="settings-pause">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 border-b px-[18px] py-3.5">
            <h2 id="off-title" className="m-0 flex flex-wrap items-center gap-2.5 text-[15px] leading-normal font-semibold text-foreground">
              {pausedAt ? "Ferreto is paused" : "Pause"}
            </h2>
          </div>
          <div className="px-[18px] py-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 [&>.text-\[13px\]]:min-w-0 [&>.text-\[13px\]]:flex-[1_1_240px]">
            <PauseButton pausedAt={pausedAt} live={live.cmo} onChange={setPausedAt} />
          </div>
        </section>
      </div>

      <NotifyPanel digestDays={data.digestDays} digestHour={data.digestHour} emailLog={data.emailLog} timezone={data.timezone} live={live.digestDays && live.digestHour} />
    </>
  );
}

function AccountPanel({ paid, editor }: { paid: boolean; editor: boolean }) {
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<AccountSummary>("/account")
      .then((value) => alive && setAccount(value))
      .catch((err: unknown) => alive && setError(err instanceof ApiError ? err.message : "Could not load your account."));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <Panel id="settings-account"
      title="Account"
      actions={
        <form action="/auth/signout" method="post">
          <Button type="submit" compact variant="secondary">
            Sign out
          </Button>
        </form>
      }
      // The editor's retention line only where the editor is reachable (off in production, `lib/editor-flag.ts`).
      foot={editor ? "Clips and uploads are removed 7 days after a project finishes; downloads of whole videos are removed after 24 hours. Export what you want to keep before then. You are responsible for the rights to the videos you submit." : undefined}
    >
      <div className="px-[18px] py-4 text-[13px]">
        {error ? (
          <ErrorNote>{error}</ErrorNote>
        ) : !account ? (
          <span className="text-muted-foreground">Loading…</span>
        ) : (
          <span className="flex flex-wrap gap-x-6 gap-y-2">
            <span>
              Signed in as <b>{account.email}</b>
            </span>
            <span>
              Storage{" "}
              <b className="font-mono tabular-nums">
                {formatBytes(account.quota.storage.bytes)} / {formatBytes(account.quota.storage.limit)}
              </b>
            </span>
            <a href="/app/billing">Usage and limits →</a>
          </span>
        )}
      </div>
      {account ? <DeleteAccount email={account.email} paid={paid} /> : null}
    </Panel>
  );
}
