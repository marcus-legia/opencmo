"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Skeleton } from "@/components/clipping/Skeleton";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import { Label } from "@/components/shadcn/label";
import { Switch } from "@/components/shadcn/switch";
import { useShellState } from "@/components/shell-v2/ShellState";
import { Pill } from "@/components/today/motion";
import { cn } from "@/lib/utils";
import { replyCounts } from "@/lib/outreach/replies";
import {
  shouldDraft,
  shouldReadSite,
  radarState,
  statusLine,
  type RadarView,
  type RadarZone,
} from "@/lib/outreach/view";

import { MailSettings } from "./MailSettings";
import { EmailMark } from "./EmailToday";
import { NumbersView } from "./NumbersView";
import { PeopleBook } from "./PeopleBook";
import { PeopleList, type PersonAction } from "./PeopleList";
import { PlacePicker } from "./PlacePicker";
import { useWork } from "./useWork";
import { WorkStrip } from "./WorkStrip";
import { RadarPanel, type RadarChange } from "./RadarPanel";
import { ReplyList } from "./ReplyList";
import { ServicesCard } from "./ServicesCard";

/** A zone as the form holds it: new ones have no id yet. */
type DraftZone = Omit<RadarZone, "id"> & { id?: string; key: string };

const toDraft = (zones: RadarZone[]): DraftZone[] =>
  zones.map((z) => ({ ...z, key: z.id }));
const POLL_MS = 8000;
/** With nothing running, a reply can still land: the page says it shows here as soon as someone writes back. */
const IDLE_POLL_MS = 30_000;

export type EmailTab = "drafts" | "replies" | "people" | "numbers" | "radar" | "settings";
const EMAIL_TABS: { tab: EmailTab; label: string; href: string }[] = [
  { tab: "drafts", label: "Drafts", href: "/app/agents/email" },
  { tab: "replies", label: "Replies", href: "/app/agents/email/replies" },
  { tab: "people", label: "People", href: "/app/agents/email/people" },
  { tab: "numbers", label: "Numbers", href: "/app/agents/email/numbers" },
  { tab: "radar", label: "Radar", href: "/app/agents/email/radar" },
  { tab: "settings", label: "Settings", href: "/app/agents/email/settings" },
];

/**
 * The Email agent (cold outreach specs 01 to 03). Drafts: the people the radar found, one decision each. Radar: no
 * Find button and no price; it searches on its own every morning, and the founder sets whether it runs, how many emails
 * a day, where, and who to look for.
 */
export function EmailAgent({ tab }: { tab: EmailTab }) {
  const [view, setView] = useState<RadarView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [zones, setZones] = useState<DraftZone[] | null>(null);
  const askedToRead = useRef(false);
  const askedToDraft = useRef(false);
  // Demo mode asks for nothing: what onboarding started is all there is until the first top-up.
  const { demo, workChanged } = useShellState();

  const take = useCallback((next: RadarView) => {
    setView(next);
  }, []);

  const send = useCallback(
    async (run: () => Promise<RadarView>) => {
      setBusy(true);
      setError(null);
      try {
        take(await run());
        return true;
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : "That did not save. Try again in a moment.",
        );
        return false;
      } finally {
        setBusy(false);
      }
    },
    [take],
  );

  useEffect(() => {
    void send(() => api<RadarView>("/outreach"));
  }, [send]);

  // Back from Google (spec 05): say how it went once, then take the note off the address.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const failed = q.get("connect_error");
    if (q.get("connected") === "gmail") setNotice("Gmail is connected.");
    else if (failed) setError(failed.slice(0, 200));
    else return;
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  // The sidebar beside this page counts the same emails and answers: it reads them again when they change here.
  const counted = view
    ? `${view.people.filter((p) => p.state === "waiting" && p.draft).length}/${replyCounts(view.conversations, new Date()).replies}`
    : null;
  const lastCounted = useRef<string | null>(null);
  useEffect(() => {
    if (counted === null) return;
    if (lastCounted.current !== null && lastCounted.current !== counted) workChanged();
    lastCounted.current = counted;
  }, [counted, workChanged]);

  // Nothing to show yet: Ferreto reads the founder's website into zones on its own, once per visit (no button).
  useEffect(() => {
    if (demo || !view || askedToRead.current || !shouldReadSite(view)) return;
    askedToRead.current = true;
    void send(() =>
      api<RadarView>("/outreach", jsonBody({ action: "read_site" }, "POST")),
    );
  }, [demo, view, send]);

  // People wait without a first email: Ferreto writes them on its own, once per visit (no button).
  useEffect(() => {
    if (demo || !view || askedToDraft.current || !shouldDraft(view)) return;
    askedToDraft.current = true;
    void api<RadarView>(
      "/outreach",
      jsonBody({ action: "draft" }, "POST"),
    ).then(take, () => undefined);
  }, [demo, view, take]);

  // While the website is read or a search runs, the status line and the list follow it.
  const working = Boolean(view?.reading || view?.drafting || view?.settings.status === "running");
  const work = useWork(working, () => void api<RadarView>("/outreach").then(take, () => undefined));
  const live = working || view?.conversations.some((c) => c.reply?.writing);
  useEffect(() => {
    if (demo && !live) return;
    const timer = setInterval(() => {
      if (!live && document.visibilityState !== "visible") return;
      void api<RadarView>("/outreach").then(take, () => undefined);
    }, live ? POLL_MS : IDLE_POLL_MS);
    return () => clearInterval(timer);
  }, [demo, live, take]);

  /** Every control of the panel saves the moment it moves (as on the channel agents' panel). */
  const saveSettings = (next: RadarChange) => {
    if (!view) return;
    void send(() =>
      api<RadarView>(
        "/outreach",
        jsonBody(
          {
            enabled: next.enabled ?? view.settings.enabled,
            perDay: next.perDay ?? view.settings.perDay,
            location: view.settings.location,
            scope: (next.scope ?? view.settings.scope).map((p) => p.id),
          },
          "PUT",
        ),
      ),
    );
  };

  const saveZones = async () => {
    if (!zones) return;
    const ok = await send(() =>
      api<RadarView>(
        "/outreach/zones",
        jsonBody(
          {
            zones: zones.map((z) => ({
              id: z.id,
              enabled: z.enabled,
              scope: z.scope ? z.scope.map((p) => p.id) : null,
            })),
          },
          "PUT",
        ),
      ),
    );
    if (ok) setZones(null);
  };

  const connectGmail = () => {
    setBusy(true);
    setError(null);
    api<{ url: string }>("/outreach/mailbox", jsonBody({}, "POST")).then(
      ({ url }) => window.location.assign(url),
      (err) => {
        setBusy(false);
        setError(
          err instanceof ApiError
            ? err.message
            : "Gmail could not be connected. Try again.",
        );
      },
    );
  };

  /** Read the domain's DNS again, or end a stop early. */
  const health = (action: "check" | "resume") =>
    void send(() =>
      api<RadarView>("/outreach/mailbox/health", jsonBody({ action }, "POST")),
    );

  const act = (id: string, body: PersonAction) => {
    void send(() =>
      api<RadarView>(`/outreach/people/${id}`, jsonBody(body, "PATCH")),
    );
  };

  const panel =
    tab === "settings" || tab === "people" ? null : tab !== "radar" ? (
      <RadarPanel view={view} busy={busy} compact save={saveSettings} connectGmail={connectGmail} />
    ) : (
      <aside
        className="sticky top-0 @max-[860px]:static"
        aria-label="The radar's controls"
      >
        <RadarPanel
          view={view}
          busy={busy}
          compact={false}
          save={saveSettings}
          connectGmail={connectGmail}
        />
      </aside>
    );

  if (!view) {
    // Only a read that ended without an answer: a refused Gmail connection also leaves an `error` while the page loads.
    const lost = busy ? null : error;
    return (
      <>
        <Header
          tab={tab}
          status={lost ? "This page could not be loaded." : "Loading…"}
          state={null}
        />
        {lost ? (
          // Grey lines would say it is still coming.
          <div className="flex flex-col items-center gap-4 rounded-xl border bg-card px-6 py-16 text-center shadow-sm" role="alert" data-testid="email-load-error">
            <p className="m-0 max-w-[46ch] text-sm text-muted-foreground">{lost}</p>
            <Button variant="outline" data-demo="ok" onClick={() => void send(() => api<RadarView>("/outreach"))}>
              Try again
            </Button>
          </div>
        ) : tab === "radar" || tab === "settings" ? (
          <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
            <div className="flex min-w-0 flex-col gap-3" aria-busy="true">
              <Skeleton height={44} radius={12} />
              <Skeleton height={220} radius={16} />
            </div>
            {panel}
          </div>
        ) : (
          <div className="flex flex-col gap-4" aria-busy="true">
            {panel}
            <div className="grid h-[440px] rounded-xl border bg-card shadow-sm @min-[780px]:grid-cols-[300px_minmax(0,1fr)]" aria-hidden="true">
              <div className="flex animate-pulse flex-col gap-6 p-4 motion-reduce:animate-none @min-[780px]:border-r">
                {[70, 54, 82, 61, 47].map((width) => (
                  <span key={width} className="flex items-center gap-3">
                    <span className="size-7 shrink-0 rounded-md bg-muted" />
                    <span className="flex flex-auto flex-col gap-2">
                      <span className="h-2.5 w-2/5 rounded-full bg-muted" />
                      <span className="h-2.5 rounded-full bg-muted" style={{ width: `${width}%` }} />
                    </span>
                  </span>
                ))}
              </div>
              <div className="flex animate-pulse flex-col gap-4 p-6 motion-reduce:animate-none max-sm:hidden">
                <span className="h-5 w-1/3 rounded-full bg-muted" />
                <span className="h-14 rounded-lg bg-muted" />
                <span className="h-52 rounded-lg bg-muted" />
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  const editing = zones !== null;
  const shown = zones ?? toDraft(view.zones);

  return (
    <>
      <Header
        tab={tab}
        status={work?.searching && !work.writing ? "Working now." : statusLine(view, demo)}
        state={radarState(view, demo)}
        toAnswer={replyCounts(view.conversations, new Date()).replies}
      />
      {tab === "drafts" || tab === "radar" ? (
        <WorkStrip work={work} zones={view.zones.filter((z) => z.enabled).map((z) => z.who)} className="mb-4 rounded-lg border" />
      ) : null}
      {error ? (
        <p
          className="mb-4 animate-rise rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          className="mb-4 animate-rise rounded-md border px-3 py-2 text-sm"
          role="status"
        >
          {notice}
        </p>
      ) : null}
      {tab === "settings" ? (
        <MailSettings
          view={view}
          busy={busy}
          connectGmail={connectGmail}
          disconnectGmail={() =>
            void send(() =>
              api<RadarView>("/outreach/mailbox", { method: "DELETE" }),
            )
          }
          checkDomain={() => health("check")}
          resumeSending={() => health("resume")}
          saveSender={(sender) =>
            void send(() =>
              api<RadarView>("/outreach/sending", jsonBody(sender, "PUT")),
            )
          }
          setReplyAlerts={(replyAlerts) =>
            void send(() =>
              api<RadarView>(
                "/outreach/sending",
                jsonBody({ replyAlerts }, "PUT"),
              ),
            )
          }
          setBlock={(value, blocked) =>
            send(() =>
              api<RadarView>(
                "/outreach/sending",
                jsonBody({ value, blocked }, "POST"),
              ),
            )
          }
        />
      ) : tab !== "radar" ? (
        <div className="flex min-w-0 flex-col gap-4">
          {panel}
          {tab === "drafts" && view.needsServices && !demo ? (
            <ServicesCard
              busy={busy}
              folded={view.people.some((p) => p.state === "waiting" && p.draft !== null)}
              save={(services) => void send(() => api<RadarView>("/outreach", jsonBody({ action: "services", services }, "POST")))}
            />
          ) : null}
          {tab === "drafts" ? (
            <PeopleList view={view} busy={busy} act={act} connectGmail={connectGmail} resume={() => health("resume")} />
          ) : tab === "replies" ? (
            <ReplyList view={view} busy={busy} act={act} resume={() => health("resume")} />
          ) : tab === "people" ? (
            <PeopleBook />
          ) : (
            <NumbersView view={view} />
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-5">
              <Card data-testid="radar-zones">
                <CardHeader className="flex flex-row items-start justify-between gap-3">
                  <div>
                    <CardTitle>Who to look for</CardTitle>
                    <CardDescription>
                      One zone per kind of customer. Each searches the place
                      that kind is easiest to find.
                    </CardDescription>
                  </div>
                  {editing ? (
                    <div className="flex shrink-0 gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => setZones(null)}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void saveZones()}
                        data-testid="radar-zones-save"
                      >
                        Save zones
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || view.reading}
                      onClick={() => setZones(toDraft(view.zones))}
                      data-testid="radar-zones-edit"
                    >
                      Edit
                    </Button>
                  )}
                </CardHeader>
                <CardContent className="flex flex-col gap-3">
                  {shown.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {view.reading ? "Reading your website…" : "No zones yet."}
                    </p>
                  ) : null}
                  {shown.map((zone, index) =>
                    editing ? (
                      <ZoneEditor
                        key={zone.key}
                        zone={zone}
                        onChange={(next) =>
                          setZones(
                            (all) =>
                              all &&
                              all.map((z, i) => (i === index ? next : z)),
                          )
                        }
                        onRemove={() =>
                          setZones(
                            (all) => all && all.filter((_, i) => i !== index),
                          )
                        }
                      />
                    ) : (
                      <div
                        key={zone.key}
                        className={cn(
                          "flex items-start justify-between gap-3 rounded-md border p-3",
                          !zone.enabled && "bg-muted",
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{zone.who}</span>
                            {zone.enabled ? null : (
                              <Badge variant="secondary">Off</Badge>
                            )}
                          </div>
                          {zone.scope || zone.why ? (
                            <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                              {[
                                zone.scope
                                  ? `In ${zone.scope.map((p) => p.label).join(", ")}`
                                  : "",
                                zone.why,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ),
                  )}
                  {editing ? null : view.hasSite ? (
                    <div>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy || view.reading}
                        onClick={() =>
                          void send(() =>
                            api<RadarView>(
                              "/outreach",
                              jsonBody({ action: "read_site" }, "POST"),
                            ),
                          )
                        }
                        data-testid="radar-read-site"
                      >
                        <Icon name="refresh-cw" size={16} /> Read my website
                        again
                      </Button>
                      {view.settings.edited ? (
                        <p className="px-3 text-xs text-muted-foreground">
                          You edited these zones, so Ferreto keeps your list as
                          it is.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
          </div>
          {panel}
        </div>
      )}
    </>
  );
}

function Header({
  tab,
  status,
  state,
  toAnswer = 0,
}: {
  tab: EmailTab;
  status: string;
  /** People who wrote back and wait for an answer. */
  toAnswer?: number;
  state: ReturnType<typeof radarState> | null;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
      <div className="flex min-w-0 items-center gap-3">
        <EmailMark size={44} />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="m-0 font-sans text-2xl leading-tight font-semibold tracking-tight text-foreground">
              Email
            </h1>
            {state === null ? null : (
              <Badge
                variant="outline"
                className="gap-1.5 text-muted-foreground"
                data-testid="agent-state"
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full transition-colors",
                    state === "Active" ? "bg-success" : state === "Off" ? "bg-border" : "bg-warning",
                  )}
                  aria-hidden="true"
                />
                {state}
              </Badge>
            )}
          </div>
          <p
            className="truncate text-sm text-muted-foreground max-sm:text-[13px] max-sm:leading-snug max-sm:whitespace-normal"
            data-testid="radar-status"
          >
            {status}
          </p>
        </div>
      </div>
      <nav
        aria-label="Email agent"
        className="group/pill relative inline-flex h-9 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground [scrollbar-width:none] max-sm:h-10 max-sm:w-full"
        data-testid="agent-tabs"
      >
        <Pill current={tab} />
        {EMAIL_TABS.map((t) => (
          <Link
            key={t.tab}
            href={t.href}
            aria-current={tab === t.tab ? "page" : undefined}
            data-testid={`agent-tab-${t.tab}`}
            scroll={false}
            className={cn(
              "relative inline-flex h-full items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors max-sm:flex-auto max-sm:px-1.5 max-sm:text-[13px]",
              "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              tab === t.tab &&
                "bg-background text-foreground shadow-sm group-data-[pill]/pill:bg-transparent group-data-[pill]/pill:shadow-none",
            )}
          >
            {t.label}
            {t.tab === "replies" && toAnswer > 0 ? (
              <span className="ml-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-xs leading-none font-semibold text-brand-foreground tabular-nums">{toAnswer}</span>
            ) : null}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function ZoneEditor({
  zone,
  onChange,
  onRemove,
}: {
  zone: DraftZone;
  onChange: (next: DraftZone) => void;
  onRemove: () => void;
}) {
  const id = `zone-${zone.key}`;
  return (
    <div
      className="flex flex-col gap-3 rounded-md border p-3"
      data-testid="radar-zone-editor"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{zone.who}</span>
          <Switch
            id={`${id}-on`}
            checked={zone.enabled}
            onCheckedChange={(on) => onChange({ ...zone, enabled: on })}
          />
          <Label htmlFor={`${id}-on`}>{zone.enabled ? "On" : "Off"}</Label>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Remove this zone"
          onClick={onRemove}
        >
          <Icon name="trash" size={16} />
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-where`}>Places (optional)</Label>
        <PlacePicker
          id={`${id}-where`}
          value={zone.scope ?? []}
          onChange={(next) =>
            onChange({ ...zone, scope: next.length ? next : null })
          }
          empty="Uses the radar's places"
        />
      </div>
    </div>
  );
}
