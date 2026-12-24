"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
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
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { Separator } from "@/components/shadcn/separator";
import { Switch } from "@/components/shadcn/switch";
import { cn } from "@/lib/utils";
import {
  MAX_PLANS,
  MAX_ZONES,
  PER_DAY_MAX,
  SOURCE_HINT,
  SOURCE_LABEL,
  ZONE_SOURCES,
  shouldDraft,
  shouldReadSite,
  statusLine,
  type RadarPlace,
  type RadarView,
  type RadarZone,
  type ZoneSource,
} from "@/lib/outreach/view";

import { MailSettings } from "./MailSettings";
import { NumbersView } from "./NumbersView";
import { PeopleList, type PersonAction } from "./PeopleList";
import { PlacePicker } from "./PlacePicker";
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
  const [perDay, setPerDay] = useState("30");
  const [scope, setScope] = useState<RadarPlace[]>([]);
  const askedToRead = useRef(false);
  const askedToDraft = useRef(false);

  const take = useCallback((next: RadarView) => {
    setView(next);
    setPerDay(String(next.settings.perDay));
    setScope(next.settings.scope);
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
    if (!view || askedToRead.current || !shouldReadSite(view)) return;
    askedToRead.current = true;
    void send(() =>
      api<RadarView>("/outreach", jsonBody({ action: "read_site" }, "POST")),
    );
  }, [view, send]);

  // People wait without a first email: Ferreto writes them on its own, once per visit (no button).
  useEffect(() => {
    if (!view || askedToDraft.current || !shouldDraft(view)) return;
    askedToDraft.current = true;
    void api<RadarView>(
      "/outreach",
      jsonBody({ action: "draft" }, "POST"),
    ).then(take, () => undefined);
  }, [view, take]);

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

  const saveSettings = (next: { enabled?: boolean }) => {
    if (!view) return;
    const n = Number(perDay);
    if (!Number.isInteger(n) || n < 1 || n > PER_DAY_MAX) {
      setError(`Emails a day must be between 1 and ${PER_DAY_MAX}.`);
      return;
    }
    void send(() =>
      api<RadarView>(
        "/outreach",
        jsonBody(
          {
            enabled: next.enabled ?? view.settings.enabled,
            perDay: n,
            location: view.settings.location,
            scope: scope.map((p) => p.id),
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
            zones: zones.map(({ key: _key, scope: places, ...z }) => ({
              ...z,
              plans: z.plans.map((p) => ({ ...p, query: p.query.trim() })),
              scope: places ? places.map((p) => p.id) : null,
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

  if (!view) {
    return (
      <Header tab={tab} status={error ?? "Loading the radar…"} enabled={null} />
    );
  }

  const editing = zones !== null;
  const shown = zones ?? toDraft(view.zones);
  const settingsChanged =
    perDay !== String(view.settings.perDay) ||
    scope.map((p) => p.id).join() !==
      view.settings.scope.map((p) => p.id).join();

  return (
    <>
      <Header
        tab={tab}
        status={statusLine(view)}
        enabled={view.settings.enabled}
      />
      {error ? (
        <p
          className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="mb-4 rounded-md border px-3 py-2 text-sm" role="status">
          {notice}
        </p>
      ) : null}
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
      ) : tab === "settings" ? (
        <MailSettings
          view={view}
          busy={busy}
          connectGmail={connectGmail}
          disconnectGmail={() =>
            void send(() =>
              api<RadarView>("/outreach/mailbox", { method: "DELETE" }),
            )
          }
          saveSignature={(signature) =>
            void send(() =>
              api<RadarView>(
                "/outreach/sending",
                jsonBody({ signature }, "PUT"),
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
            <Card data-testid="radar-zones">
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div>
                  <CardTitle>Who to look for</CardTitle>
                  <CardDescription>
                    One zone per kind of customer. Each searches the place that
                    kind is easiest to find.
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
                            all && all.map((z, i) => (i === index ? next : z)),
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
                          {zone.plans
                            .filter((p) => p.enabled)
                            .map((p) => p.source)
                            .filter((s, i, all) => all.indexOf(s) === i)
                            .map((s) => (
                              <Badge
                                key={s}
                                variant="outline"
                                className="text-muted-foreground"
                              >
                                {SOURCE_LABEL[s]}
                              </Badge>
                            ))}
                          {zone.enabled ? null : (
                            <Badge variant="secondary">Off</Badge>
                          )}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                          Searches{" "}
                          {[
                            ...new Set(
                              zone.plans
                                .filter((p) => p.enabled)
                                .map((p) => `“${p.query}”`),
                            ),
                          ].join(", ")}
                          {zone.scope
                            ? ` in ${zone.scope.map((p) => p.label).join(", ")}`
                            : ""}
                          {zone.why ? ` · ${zone.why}` : ""}
                        </p>
                      </div>
                    </div>
                  ),
                )}
                {editing ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy || shown.length >= MAX_ZONES}
                      onClick={() =>
                        setZones((all) => [
                          ...(all ?? []),
                          {
                            key: `new-${Date.now()}`,
                            who: "",
                            why: "",
                            plans: [
                              { source: "google", query: "", enabled: true },
                            ],
                            scope: null,
                            enabled: true,
                          },
                        ])
                      }
                    >
                      <Icon name="plus" size={16} /> Add a zone
                    </Button>
                  </div>
                ) : view.hasSite ? (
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
                      <Icon name="refresh-cw" size={16} /> Read my website again
                    </Button>
                    {view.settings.edited ? (
                      <p className="px-3 text-xs text-muted-foreground">
                        You edited these zones, so Ferreto keeps your list as it
                        is.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </CardContent>
            </Card>
          </div>

          <Card
            className="@max-[860px]:order-first"
            data-testid="radar-settings"
          >
            <CardHeader>
              <CardTitle>Radar</CardTitle>
              <CardDescription>
                Searches every morning on its own. Nothing is sent: you send
                each email from your own Gmail.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="radar-on">Radar on</Label>
                <Switch
                  id="radar-on"
                  checked={view.settings.enabled}
                  disabled={busy}
                  onCheckedChange={(on) => saveSettings({ enabled: on })}
                  data-testid="radar-switch"
                />
              </div>
              <Separator />
              <div className="flex flex-col gap-2">
                <Label htmlFor="radar-per-day">Emails a day</Label>
                <Input
                  id="radar-per-day"
                  inputMode="numeric"
                  value={perDay}
                  onChange={(e) =>
                    setPerDay(e.target.value.replace(/[^0-9]/g, ""))
                  }
                />
                <p className="text-xs text-muted-foreground">
                  The radar finds about this many people a day, less the ones
                  still waiting for you.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="radar-where">Where</Label>
                <PlacePicker
                  id="radar-where"
                  value={scope}
                  onChange={setScope}
                  disabled={busy}
                  empty={
                    view.settings.location
                      ? `Around ${view.settings.location}`
                      : "Nowhere chosen yet"
                  }
                />
                <p className="text-xs text-muted-foreground">
                  A country, a state or a city. The radar goes city by city
                  inside it, the nearest first. US and UK for now.
                </p>
              </div>
              <Button
                disabled={busy || !settingsChanged}
                onClick={() => saveSettings({})}
                data-testid="radar-settings-save"
              >
                Save
              </Button>
            </CardContent>
          </Card>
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
    <div className="mb-5 flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground"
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
                    "size-1.5 rounded-full",
                    enabled ? "bg-success" : "bg-border",
                  )}
                  aria-hidden="true"
                />
                {enabled ? "Active" : "Off"}
              </Badge>
            )}
          </div>
          <p
            className="text-sm text-muted-foreground"
            data-testid="radar-status"
          >
            {status}
          </p>
        </div>
      </div>
      <nav
        aria-label="Email agent"
        className="inline-flex h-9 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] text-muted-foreground"
        data-testid="agent-tabs"
      >
        {EMAIL_TABS.map((t) => (
          <Link
            key={t.tab}
            href={t.href}
            aria-current={tab === t.tab ? "page" : undefined}
            data-testid={`agent-tab-${t.tab}`}
            scroll={false}
            className={cn(
              "inline-flex h-full items-center justify-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground transition-colors",
              "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              tab === t.tab && "bg-background text-foreground shadow-sm",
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
  const setPlan = (index: number, next: Partial<DraftZone["plans"][number]>) =>
    onChange({
      ...zone,
      plans: zone.plans.map((p, i) => (i === index ? { ...p, ...next } : p)),
    });
  return (
    <div
      className="flex flex-col gap-3 rounded-md border p-3"
      data-testid="radar-zone-editor"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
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
        <Label htmlFor={`${id}-who`}>Who</Label>
        <Input
          id={`${id}-who`}
          maxLength={120}
          placeholder="Wedding venues"
          value={zone.who}
          onChange={(e) => onChange({ ...zone, who: e.target.value })}
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label>Ways to search</Label>
        {zone.plans.map((plan, index) => (
          <div
            key={index}
            className="grid grid-cols-[11rem_1fr_auto_auto] items-center gap-2 @max-[560px]:grid-cols-[1fr_auto_auto]"
            data-testid="radar-plan"
          >
            <Select
              value={plan.source}
              onValueChange={(v) => setPlan(index, { source: v as ZoneSource })}
            >
              <SelectTrigger
                aria-label="Where to look"
                className="w-full @max-[560px]:col-span-3"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ZONE_SOURCES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {SOURCE_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Input
              aria-label="Search"
              maxLength={200}
              placeholder={SOURCE_HINT[plan.source]}
              value={plan.query}
              onChange={(e) => setPlan(index, { query: e.target.value })}
            />
            <Switch
              aria-label={plan.enabled ? "Searching" : "Not searching"}
              checked={plan.enabled}
              onCheckedChange={(on) => setPlan(index, { enabled: on })}
            />
            <Button
              variant="ghost"
              size="icon"
              aria-label="Remove this way to search"
              disabled={zone.plans.length <= 1}
              onClick={() =>
                onChange({
                  ...zone,
                  plans: zone.plans.filter((_, i) => i !== index),
                })
              }
            >
              <Icon name="x" size={16} />
            </Button>
          </div>
        ))}
        <Button
          variant="ghost"
          size="sm"
          className="w-fit"
          disabled={zone.plans.length >= MAX_PLANS}
          onClick={() =>
            onChange({
              ...zone,
              plans: [
                ...zone.plans,
                { source: "google", query: "", enabled: true },
              ],
            })
          }
        >
          <Icon name="plus" size={16} /> Add a way to search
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
