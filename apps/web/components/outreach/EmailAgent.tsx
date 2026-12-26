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
import {
  shouldDraft,
  shouldReadSite,
  statusLine,
  type RadarView,
  type RadarZone,
} from "@/lib/outreach/view";

import { MailSettings } from "./MailSettings";
import { NumbersView } from "./NumbersView";
import { PeopleList, type PersonAction } from "./PeopleList";
import { PlacePicker } from "./PlacePicker";
import { RadarPanel, type RadarChange } from "./RadarPanel";
import { ReplyList } from "./ReplyList";

/** A zone as the form holds it: new ones have no id yet. */
type DraftZone = Omit<RadarZone, "id"> & { id?: string; key: string };

const toDraft = (zones: RadarZone[]): DraftZone[] =>
  zones.map((z) => ({ ...z, key: z.id }));
const POLL_MS = 8000;

export type EmailTab = "drafts" | "replies" | "numbers" | "radar" | "settings";
const EMAIL_TABS: { tab: EmailTab; label: string; href: string }[] = [
  { tab: "drafts", label: "Drafts", href: "/app/agents/email" },
  { tab: "replies", label: "Replies", href: "/app/agents/email/replies" },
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
  const { demo } = useShellState();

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
  const live =
    view?.reading || view?.drafting || view?.settings.status === "running";
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      void api<RadarView>("/outreach").then(take, () => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [live, take]);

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

  const act = (id: string, body: PersonAction) => {
    void send(() =>
      api<RadarView>(`/outreach/people/${id}`, jsonBody(body, "PATCH")),
    );
  };

  const panel =
    tab === "settings" ? null : (
      <aside
        className="sticky top-0 @max-[860px]:static"
        aria-label="The radar's controls"
      >
        <RadarPanel
          view={view}
          busy={busy}
          compact={tab !== "radar"}
          save={saveSettings}
          connectGmail={connectGmail}
        />
      </aside>
    );

  if (!view) {
    return (
      <>
        <Header
          tab={tab}
          status={error ?? "Loading the radar…"}
          enabled={null}
        />
        <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-3" aria-busy="true">
            <Skeleton height={44} radius={12} />
            <Skeleton height={220} radius={16} />
          </div>
          {panel}
        </div>
      </>
    );
  }

  const editing = zones !== null;
  const shown = zones ?? toDraft(view.zones);

  return (
    <>
      <Header
        tab={tab}
        status={statusLine(view)}
        enabled={view.settings.enabled}
      />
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
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
          <div className="flex min-w-0 flex-col gap-5">
            {tab === "drafts" ? (
              <PeopleList
                view={view}
                busy={busy}
                act={act}
                connectGmail={connectGmail}
              />
            ) : tab === "replies" ? (
              <ReplyList view={view} busy={busy} act={act} />
            ) : tab === "numbers" ? (
              <NumbersView view={view} />
            ) : (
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
            )}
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
  enabled,
}: {
  tab: EmailTab;
  status: string;
  enabled: boolean | null;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 max-sm:mb-5">
      <div className="flex min-w-0 items-center gap-3">
        <span
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
          aria-hidden="true"
        >
          <Icon name="mail" size={20} />
        </span>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-sans text-xl font-semibold tracking-tight text-foreground">
              Email
            </h1>
            {enabled === null ? null : (
              <Badge
                variant="outline"
                className="gap-1.5 text-muted-foreground"
                data-testid="agent-state"
              >
                <span
                  className={cn(
                    "size-1.5 rounded-full transition-colors",
                    enabled ? "bg-success" : "bg-border",
                  )}
                  aria-hidden="true"
                />
                {enabled ? "Active" : "Off"}
              </Badge>
            )}
          </div>
          <p
            className="truncate text-sm text-muted-foreground max-sm:text-[13px]"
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
