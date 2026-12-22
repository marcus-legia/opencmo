"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/shadcn/select";
import { Separator } from "@/components/shadcn/separator";
import { Switch } from "@/components/shadcn/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import { cn } from "@/lib/utils";
import {
  MAX_ZONES,
  PER_DAY_MAX,
  SOURCE_LABEL,
  ZONE_SOURCES,
  shouldReadSite,
  statusLine,
  type RadarView,
  type RadarZone,
  type ZoneSource,
} from "@/lib/outreach/view";

/** A zone as the form holds it: new ones have no id yet. */
type DraftZone = Omit<RadarZone, "id"> & { id?: string; key: string };

const toDraft = (zones: RadarZone[]): DraftZone[] => zones.map((z) => ({ ...z, key: z.id }));
const POLL_MS = 8000;

/**
 * The Email agent's Radar tab (cold outreach specs 01 and 02). No Find button and no price: the radar searches on its
 * own every morning. The founder sets whether it runs, how many emails a day, where, and who to look for.
 */
export function EmailAgent() {
  const [view, setView] = useState<RadarView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [zones, setZones] = useState<DraftZone[] | null>(null);
  const [perDay, setPerDay] = useState("30");
  const [location, setLocation] = useState("");
  const askedToRead = useRef(false);

  const take = useCallback((next: RadarView) => {
    setView(next);
    setPerDay(String(next.settings.perDay));
    setLocation(next.settings.location ?? "");
  }, []);

  const send = useCallback(
    async (run: () => Promise<RadarView>) => {
      setBusy(true);
      setError(null);
      try {
        take(await run());
        return true;
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That did not save. Try again in a moment.");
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

  // Nothing to show yet: Ferreto reads the founder's website into zones on its own, once per visit (no button).
  useEffect(() => {
    if (!view || askedToRead.current || !shouldReadSite(view)) return;
    askedToRead.current = true;
    void send(() => api<RadarView>("/outreach", jsonBody({ action: "read_site" }, "POST")));
  }, [view, send]);

  // While the website is read or a search runs, the status line and the list follow it.
  const live = view?.reading || view?.settings.status === "running";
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
      api<RadarView>("/outreach", jsonBody({ enabled: next.enabled ?? view.settings.enabled, perDay: n, location: location.trim() || null }, "PUT")),
    );
  };

  const saveZones = async () => {
    if (!zones) return;
    const ok = await send(() =>
      api<RadarView>(
        "/outreach/zones",
        jsonBody({ zones: zones.map(({ key: _key, ...z }) => ({ ...z, location: z.location?.trim() || null })) }, "PUT"),
      ),
    );
    if (ok) setZones(null);
  };

  if (!view) {
    return (
      <Header status={error ?? "Loading the radar…"} enabled={null} />
    );
  }

  const editing = zones !== null;
  const shown = zones ?? toDraft(view.zones);
  const settingsChanged = perDay !== String(view.settings.perDay) || (location.trim() || null) !== (view.settings.location ?? null);

  return (
    <>
      <Header status={statusLine(view)} enabled={view.settings.enabled} />
      {error ? (
        <p className="mb-4 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <div className="grid grid-cols-[minmax(0,1fr)_280px] items-start gap-5 @max-[860px]:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-5">
          <Card data-testid="radar-zones">
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div>
                <CardTitle>Who to look for</CardTitle>
                <CardDescription>One zone per kind of customer. Each searches the place that kind is easiest to find.</CardDescription>
              </div>
              {editing ? (
                <div className="flex shrink-0 gap-2">
                  <Button variant="ghost" size="sm" disabled={busy} onClick={() => setZones(null)}>
                    Cancel
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => void saveZones()} data-testid="radar-zones-save">
                    Save zones
                  </Button>
                </div>
              ) : (
                <Button variant="outline" size="sm" disabled={busy || view.reading} onClick={() => setZones(toDraft(view.zones))} data-testid="radar-zones-edit">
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
                    onChange={(next) => setZones((all) => all && all.map((z, i) => (i === index ? next : z)))}
                    onRemove={() => setZones((all) => all && all.filter((_, i) => i !== index))}
                  />
                ) : (
                  <div key={zone.key} className={cn("flex items-start justify-between gap-3 rounded-md border p-3", !zone.enabled && "bg-muted")}>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{zone.who}</span>
                        <Badge variant="outline" className="text-muted-foreground">{SOURCE_LABEL[zone.source]}</Badge>
                        {zone.enabled ? null : <Badge variant="secondary">Off</Badge>}
                      </div>
                      <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        Searches “{zone.query}”{zone.location ? ` in ${zone.location}` : ""}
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
                      setZones((all) => [...(all ?? []), { key: `new-${Date.now()}`, who: "", why: "", source: "maps", query: "", location: null, enabled: true }])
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
                    onClick={() => void send(() => api<RadarView>("/outreach", jsonBody({ action: "read_site" }, "POST")))}
                    data-testid="radar-read-site"
                  >
                    <Icon name="refresh-cw" size={16} /> Read my website again
                  </Button>
                  {view.settings.edited ? (
                    <p className="px-3 text-xs text-muted-foreground">You edited these zones, so Ferreto keeps your list as it is.</p>
                  ) : null}
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card data-testid="radar-people">
            <CardHeader>
              <CardTitle>People found</CardTitle>
              <CardDescription>
                {view.waiting} with an address, waiting for you. Sure: the mail server said the address exists. Unclear: it could not say, and the
                email can still be sent.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {view.people.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nobody yet. The radar searches every morning.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Who</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Zone</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {view.people.map((p) => (
                      <TableRow key={p.id} data-testid="radar-person">
                        <TableCell className="max-w-[260px] align-top whitespace-normal">
                          <div className="font-medium [overflow-wrap:anywhere]">{p.personName ? `${p.personName}, ${p.name}` : p.name}</div>
                          <a className="text-xs text-muted-foreground underline-offset-2 hover:underline" href={`https://${p.site}`} target="_blank" rel="noopener noreferrer nofollow">
                            {p.site}
                          </a>
                          {p.signal ? <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.signal}</div> : null}
                        </TableCell>
                        <TableCell className="align-top whitespace-normal">
                          {p.email ? (
                            <>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="[overflow-wrap:anywhere]">{p.email}</span>
                                <Badge variant={p.label === "sure" ? "secondary" : "outline"}>{p.label === "sure" ? "Sure" : "Unclear"}</Badge>
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {p.emailSource}
                                {p.state === "unchecked" ? " · not checked yet" : ""}
                              </div>
                            </>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="align-top text-muted-foreground whitespace-normal">{p.zone ?? "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="@max-[860px]:order-first" data-testid="radar-settings">
          <CardHeader>
            <CardTitle>Radar</CardTitle>
            <CardDescription>Searches every morning on its own. Nothing is sent: you send each email from your own Gmail.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="radar-on">Radar on</Label>
              <Switch id="radar-on" checked={view.settings.enabled} disabled={busy} onCheckedChange={(on) => saveSettings({ enabled: on })} data-testid="radar-switch" />
            </div>
            <Separator />
            <div className="flex flex-col gap-2">
              <Label htmlFor="radar-per-day">Emails a day</Label>
              <Input id="radar-per-day" inputMode="numeric" value={perDay} onChange={(e) => setPerDay(e.target.value.replace(/[^0-9]/g, ""))} />
              <p className="text-xs text-muted-foreground">The radar finds about this many people a day, less the ones still waiting for you.</p>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="radar-location">Where</Label>
              <Input id="radar-location" placeholder="Austin, Texas" maxLength={120} value={location} onChange={(e) => setLocation(e.target.value)} />
              <p className="text-xs text-muted-foreground">For zones that search Google Maps or job posts.</p>
            </div>
            <Button disabled={busy || !settingsChanged} onClick={() => saveSettings({})} data-testid="radar-settings-save">
              Save
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

function Header({ status, enabled }: { status: string; enabled: boolean | null }) {
  return (
    <div className="mb-5 flex items-center gap-3">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-foreground" aria-hidden="true">
        <Icon name="mail" size={20} />
      </span>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <h1 className="font-sans text-xl font-semibold tracking-tight text-foreground">Email</h1>
          {enabled === null ? null : (
            <Badge variant="outline" className="gap-1.5 text-muted-foreground" data-testid="agent-state">
              <span className={cn("size-1.5 rounded-full", enabled ? "bg-success" : "bg-border")} aria-hidden="true" />
              {enabled ? "Active" : "Off"}
            </Badge>
          )}
        </div>
        <p className="text-sm text-muted-foreground" data-testid="radar-status">
          {status}
        </p>
      </div>
    </div>
  );
}

function ZoneEditor({ zone, onChange, onRemove }: { zone: DraftZone; onChange: (next: DraftZone) => void; onRemove: () => void }) {
  const id = `zone-${zone.key}`;
  return (
    <div className="flex flex-col gap-3 rounded-md border p-3" data-testid="radar-zone-editor">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Switch id={`${id}-on`} checked={zone.enabled} onCheckedChange={(on) => onChange({ ...zone, enabled: on })} />
          <Label htmlFor={`${id}-on`}>{zone.enabled ? "On" : "Off"}</Label>
        </div>
        <Button variant="ghost" size="icon" aria-label="Remove this zone" onClick={onRemove}>
          <Icon name="trash" size={16} />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 @max-[560px]:grid-cols-1">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-who`}>Who</Label>
          <Input id={`${id}-who`} maxLength={120} placeholder="Wedding venues" value={zone.who} onChange={(e) => onChange({ ...zone, who: e.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-source`}>Where to look</Label>
          <Select value={zone.source} onValueChange={(v) => onChange({ ...zone, source: v as ZoneSource })}>
            <SelectTrigger id={`${id}-source`} className="w-full">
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
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-query`}>Search</Label>
          <Input
            id={`${id}-query`}
            maxLength={200}
            placeholder={zone.source === "hiring" ? "head of marketing" : zone.source === "launches" ? "*" : "wedding venue"}
            value={zone.query}
            onChange={(e) => onChange({ ...zone, query: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-where`}>Place (optional)</Label>
          <Input id={`${id}-where`} maxLength={120} placeholder="Uses the radar's place" value={zone.location ?? ""} onChange={(e) => onChange({ ...zone, location: e.target.value })} />
        </div>
      </div>
    </div>
  );
}
