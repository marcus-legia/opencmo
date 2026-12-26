"use client";

import { useEffect, useState } from "react";

import { api } from "@/components/clipping/api";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/shadcn/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/shadcn/popover";
import { MAX_PLACES, type RadarPlace } from "@/lib/outreach/view";

const LEVEL_LABEL: Record<RadarPlace["level"], string> = {
  country: "Countries",
  region: "States and nations",
  city: "Cities",
};

/**
 * Where the radar looks (cold outreach spec 08 §3), from the top down: a country, its states or nations, its cities.
 * Only the countries the radar searches come back from `/outreach/places` (the United States and the United Kingdom
 * for now).
 */
export function PlacePicker({
  id,
  value,
  onChange,
  disabled,
  empty,
}: {
  id: string;
  value: RadarPlace[];
  onChange: (next: RadarPlace[]) => void;
  disabled?: boolean;
  /** What an empty list means, in a few words. */
  empty: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<RadarPlace[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setFound([]);
      return;
    }
    let live = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api<{ places: RadarPlace[] }>(
        `/outreach/places?q=${encodeURIComponent(term)}`,
      )
        .then(
          (res) => live && setFound(res.places),
          () => live && setFound([]),
        )
        .finally(() => live && setLoading(false));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [q]);

  const chosen = new Set(value.map((p) => p.id));
  const full = value.length >= MAX_PLACES;
  const levels = (["country", "region", "city"] as const).filter((l) =>
    found.some((p) => p.level === l),
  );

  return (
    <div className="flex flex-col gap-2" data-testid={`${id}-places`}>
      <div className="flex flex-wrap gap-1.5">
        {value.length === 0 ? (
          <span className="text-sm text-muted-foreground">{empty}</span>
        ) : null}
        {value.map((p) => (
          <Badge key={p.id} variant="secondary" className="gap-1 pr-1">
            {p.label}
            <button
              type="button"
              className="rounded-sm opacity-60 hover:opacity-100 disabled:pointer-events-none"
              aria-label={`Remove ${p.label}`}
              disabled={disabled}
              onClick={() => onChange(value.filter((v) => v.id !== p.id))}
            >
              <Icon name="x" size={12} />
            </button>
          </Badge>
        ))}
      </div>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            variant="outline"
            size="sm"
            className="w-fit"
            disabled={disabled || full}
            data-testid={`${id}-add`}
          >
            <Icon name="plus" size={16} /> Add a place
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-80 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="United States, Texas, Austin…"
              value={q}
              onValueChange={setQ}
            />
            <CommandList>
              <CommandEmpty>
                {!q.trim()
                  ? "Type a country, a state or a city."
                  : loading
                    ? "Looking…"
                    : "No place found. The radar searches the US and the UK for now."}
              </CommandEmpty>
              {levels.map((level) => (
                <CommandGroup key={level} heading={LEVEL_LABEL[level]}>
                  {found
                    .filter((p) => p.level === level)
                    .map((p) => (
                      <CommandItem
                        key={p.id}
                        value={p.id}
                        disabled={chosen.has(p.id)}
                        onSelect={() => {
                          onChange([...value, p]);
                          setQ("");
                          setOpen(false);
                        }}
                      >
                        {p.label}
                        {chosen.has(p.id) ? (
                          <Icon name="check" size={14} className="ml-auto" />
                        ) : null}
                      </CommandItem>
                    ))}
                </CommandGroup>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
