"use client";

/**
 * Settings → Accounts (P4 C1): one row per platform Ferreto posts to. Connect opens Zernio's link for that platform
 * (B2 `POST /accounts/connect`); Zernio sends the founder back through `/accounts/callback`, which lands here with
 * `?connected=<platform>` or `?connect_error=<sentence>`. Disconnect asks first, then removes it at Zernio and here.
 */

import { useEffect, useState } from "react";

import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { priceLabel } from "@/lib/billing/credits";
import { AddCredits } from "@/components/billing/AddCredits";
import { isPlanRequired } from "@/lib/plan-required";
import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/ui";

import { RedditAccountRow } from "./RedditAccountPanel";
import { PLATFORM_LABEL, PLATFORMS, type Platform } from "@/lib/screens/common";
import type { SettingsScreen } from "@/lib/screens/settings";

import { cx, Panel } from "../parts";
import { hasLogo, PlatformBadge } from "@/components/today/platform-logos";

type Account = SettingsScreen["accounts"][number];

export const FACEBOOK_NOTE = "Facebook posts only to a Page you manage. For your personal profile, the card gives you copy and open.";

export const ACCOUNTS_PANEL_ID = "settings-connected-accounts";

const SAMPLE = "These are sample accounts: nothing connects from here.";

/**
 * The account's own picture when it loads, the platform's logo when it does not: X avatar links expire, and a dead one
 * drew a broken image next to "X · marcus_legia" (production 28/11).
 */
function AccountPicture({ platform, avatarUrl }: { platform: Platform; avatarUrl?: string | null }) {
  const [failed, setFailed] = useState(false);
  if (avatarUrl && !failed)
    return (
      <span className="relative inline-flex flex-none">
        {/* eslint-disable-next-line @next/next/no-img-element -- a remote avatar of any host; next/image needs each host listed */}
        <img src={avatarUrl} alt="" width={30} height={30} onError={() => setFailed(true)} style={{ borderRadius: "50%", display: "block" }} />
        {hasLogo(platform) ? (
          <span className="absolute -right-[3px] -bottom-[3px] inline-flex rounded-[5px] shadow-[0_0_0_2px_var(--panel)]" aria-hidden="true">
            <PlatformBadge platform={platform} size={14} />
          </span>
        ) : null}
      </span>
    );
  return hasLogo(platform) ? <PlatformBadge platform={platform} size={30} /> : null;
}

/** The callback's answer, read once and taken out of the address so a reload does not show it again. */
function callbackNote(): { ok: boolean; text: string } | null {
  const url = new URL(window.location.href);
  const connected = url.searchParams.get("connected");
  const error = url.searchParams.get("connect_error");
  if (!connected && !error) return null;
  for (const key of ["connected", "connect_error", "tab"]) url.searchParams.delete(key);
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  if (error) return { ok: false, text: error.slice(0, 300) };
  const platform = (PLATFORMS as readonly string[]).includes(connected!) ? PLATFORM_LABEL[connected as Platform] : "Your account";
  return { ok: true, text: `${platform} is connected. Posts you approve go out on it at the times you approved.` };
}

export function AccountsPanel({ accounts: given, live }: { accounts: Account[]; live: boolean }) {
  const [accounts, setAccounts] = useState(given);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [planSheet, setPlanSheet] = useState(false);
  const shell = useOptionalShellState();
  const demo = shell?.demo ?? false;
  const dayPrice = shell?.wallet.prices.account_day;
  // The sidebar beside this page shows which agents have an account: it reads them again when one comes or goes.
  const workChanged = shell?.workChanged;

  useEffect(() => setAccounts(given), [given]);
  useEffect(() => {
    const back = callbackNote();
    if (!back) return;
    setNote(back);
    document.getElementById(ACCOUNTS_PANEL_ID)?.scrollIntoView({ block: "start" });
  }, []);
  // An account connected at Zernio whose callback never saved it shows up here without connecting again.
  useEffect(() => {
    if (!live || demo) return;
    let gone = false;
    void api<{ saved: { id: string; platform: Platform; handle: string; avatarUrl: string | null }[] }>("/accounts/sync", jsonBody({}))
      .then(({ saved }) => {
        if (gone || !saved.length) return;
        setAccounts((list) =>
          list.map((a) => {
            const found = saved.find((s) => s.platform === a.platform);
            return found && a.status === "not_connected"
              ? { ...a, id: found.id, handle: found.handle, status: "connected" as const, avatarUrl: found.avatarUrl, syncedAt: new Date().toISOString(), noDataSince: null }
              : a;
          }),
        );
        setNote({ ok: true, text: `${saved.map((s) => PLATFORM_LABEL[s.platform]).join(" and ")} ${saved.length === 1 ? "is" : "are"} connected.` });
        workChanged?.();
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [live, demo, workChanged]);

  async function connect(account: Account) {
    if (!live || busy) return;
    setBusy(account.id);
    setNote(null);
    try {
      const { url } = await api<{ url: string }>("/accounts/connect", jsonBody({ platform: account.platform }));
      // Zernio's own page: it asks the platform, then sends the founder back here.
      window.location.assign(url);
    } catch (error) {
      // Connecting needs a plan (Zernio bills each account by the day): the plan sheet, not an error line.
      if (isPlanRequired(error)) setPlanSheet(true);
      else setNote({ ok: false, text: error instanceof ApiError ? error.message : "Could not open the connect page. Please try again." });
      setBusy(null);
    }
  }

  async function disconnect(account: Account) {
    if (!live || busy) return;
    setBusy(account.id);
    setNote(null);
    try {
      await api(`/accounts/${encodeURIComponent(account.id)}`, { method: "DELETE" });
      setAccounts((list) =>
        list.map((a) => (a.id === account.id ? { ...a, id: `connect-${a.platform}`, handle: "", status: "not_connected", avatarUrl: null, syncedAt: null, noDataSince: null } : a)),
      );
      setNote({ ok: true, text: `${PLATFORM_LABEL[account.platform]} is disconnected. Nothing posts to it until you connect it again.` });
      setConfirming(null);
      workChanged?.();
    } catch (error) {
      setNote({ ok: false, text: error instanceof ApiError ? error.message : "Could not disconnect. Please try again." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel id={ACCOUNTS_PANEL_ID} title="Connected accounts">
      {note ? (
        <p className={cx("px-[18px] py-4", note.ok ? "m-0 bg-success-wash text-[13px] text-success" : "m-0 bg-destructive-wash text-[13px] text-destructive")} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      ) : null}
      {dayPrice ? <p className="border-b px-5 py-3 text-[13px] text-muted-foreground">Each connected account uses {priceLabel(dayPrice)} a day.</p> : null}
      {accounts.length === 0 ? (
        <p className="px-[18px] py-4 text-muted-foreground">No platforms to connect yet.</p>
      ) : (
        <div className="flex flex-col">
          {accounts.map((a) => {
            const name = PLATFORM_LABEL[a.platform];
            // Meta's API posts only to a Page the founder manages (D9): the button and the line say so.
            const action = a.platform === "facebook" ? "Facebook Page" : name;
            const waiting = busy === a.id;
            // Its note needs the full width on a phone: the button goes under it.
            const long = a.platform === "facebook" && a.status === "not_connected";
            return (
              <div key={a.id} className={cx("flex min-h-[58px] items-center justify-between gap-3 border-b px-5 py-3.5", long && "max-[480px]:flex-wrap", a.status === "reconnect" && "bg-destructive-wash")} data-testid="settings-account" data-platform={a.platform}>
                <span className={cx("flex min-w-0 items-center gap-2.5 [overflow-wrap:anywhere] [&_img]:flex-none [&_img]:rounded-full", long && "max-[480px]:basis-full")}>
                  <AccountPicture platform={a.platform} avatarUrl={a.avatarUrl} />
                  <span>
                    <b>{name}</b>
                    {a.handle ? ` · ${a.handle}` : ""}
                    {a.status === "reconnect" ? <span className="text-[12.5px] text-destructive block">Stopped working: connect it again</span> : null}
                    {long ? (
                      <span className="text-[13px] text-muted-foreground block">{FACEBOOK_NOTE}</span>
                    ) : null}
                  </span>
                </span>
                {confirming === a.id ? (
                  <span className="flex flex-wrap justify-end gap-2" role="group" aria-label={`Disconnect ${name}?`}>
                    <Button compact variant="danger" disabled={waiting} onClick={() => void disconnect(a)}>
                      Disconnect {name}
                    </Button>
                    <Button compact variant="quiet" disabled={waiting} onClick={() => setConfirming(null)}>
                      Keep it
                    </Button>
                  </span>
                ) : a.status === "connected" ? (
                  <span className="flex flex-wrap justify-end gap-2">
                    <span className="text-[12.5px] text-success">Connected</span>
                    <Button compact variant="quiet" disabled={!live || !!busy} title={live ? undefined : SAMPLE} onClick={() => setConfirming(a.id)}>
                      Disconnect
                    </Button>
                  </span>
                ) : (
                  <Button
                    compact
                    variant={a.status === "reconnect" ? "danger" : "secondary"}
                    disabled={!live || !!busy}
                    title={live ? undefined : SAMPLE}
                    onClick={() => void connect(a)}
                  >
                    {waiting ? "Opening…" : `${a.status === "reconnect" ? "Reconnect" : "Connect"} ${action}`}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {/* Reddit is a row like the others (owner, 2026-11-25), though Ferreto never signs in to it: the username only.
          Outside the list's conditions: it reads and saves its own data, whatever the OAuth accounts show. */}
      <div className="flex flex-col">
        <RedditAccountRow />
      </div>
      {confirming ? (
        <p className="px-[18px] py-4 text-[13px] text-muted-foreground">Disconnecting removes Ferreto's access to the account. Nothing is posted to it after that.</p>
      ) : null}
      <AddCredits open={planSheet} onClose={() => setPlanSheet(false)} action="connect an account" />
    </Panel>
  );
}
