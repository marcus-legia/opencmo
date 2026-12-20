"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

/**
 * The Settings menu (Settings.dc.html). Billing has its own route (server data); the rest are parts of one page, listed
 * in the order the page draws them (`SettingsScreen`): the menu said Account, Planning, Accounts… over a page that
 * starts with Connected accounts (production 28/11). Brand and Billing open other pages, so they come last.
 */
const NAV = [
  { id: "accounts", label: "Connected accounts", href: "/app/settings#settings-connected-accounts" },
  { id: "sales", label: "Sales scans", href: "/app/settings#settings-sales-scans" },
  { id: "tracking", label: "Tracking", href: "/app/settings#settings-tracking" },
  { id: "general", label: "Planning", href: "/app/settings#settings-your-cmo" },
  { id: "notifications", label: "Notifications", href: "/app/settings#settings-notify" },
  { id: "account", label: "Account", href: "/app/settings#settings-account" },
  { id: "keys", label: "API keys", href: "/app/settings#api-keys" },
  { id: "brand", label: "Brand", href: "/app/business?d=brand" },
  { id: "billing", label: "Billing", href: "/app/billing" },
] as const satisfies readonly { id: string; label: string; href: string }[];
export type SettingsSection = (typeof NAV)[number]["id"];

/** The part of /app/settings a `#hash` opens, so the menu marks the one the founder picked (E2E 2026-11-22). */
function sectionOf(hash: string): SettingsSection | null {
  const found = NAV.find((n) => n.href.startsWith("/app/settings#") && n.href.endsWith(hash));
  return hash && found ? found.id : null;
}

/** `keys`: the API keys entry, shown only where the editor (all the MCP server's tools) is reachable. */
export function SettingsFrame({ current, keys = false, children }: { current: SettingsSection; keys?: boolean; children: ReactNode }) {
  const router = useRouter();
  const [hashed, setHashed] = useState<SettingsSection | null>(null);
  const onSettings = current !== "billing";
  useEffect(() => {
    if (!onSettings) return;
    const read = () => setHashed(sectionOf(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [onSettings]);
  const marked = (onSettings && hashed) || current;
  // On a phone the menu is one row that scrolls sideways: keep the marked entry in view (Billing sat off-screen).
  useEffect(() => {
    document.querySelector<HTMLElement>('nav[aria-label="Settings"] [aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [marked]);
  return (
    <div className="mx-auto flex max-w-[1200px] min-w-0 max-[760px]:flex-col">
      <nav className="nav sticky top-0 box-border flex max-w-[220px] flex-[0_0_220px] flex-col gap-0.5 self-start px-3 py-6 [&>button]:flex [&>button]:min-h-[34px] [&>button]:cursor-pointer [&>button]:items-center [&>button]:rounded-sm [&>button]:border-0 [&>button]:bg-transparent [&>button]:px-2.5 [&>button]:text-left [&>button]:text-sm [&>button]:text-muted-foreground [&>button]:outline-none [&>button:hover]:bg-accent [&>button:hover]:text-foreground [&>button:focus-visible]:ring-[3px] [&>button:focus-visible]:ring-ring/50 [&>button[aria-current=page]]:bg-muted [&>button[aria-current=page]]:font-semibold [&>button[aria-current=page]]:text-foreground [&>button[aria-current=page]]:shadow-[inset_2px_0_0_var(--accent)] pointer-coarse:[&>button]:min-h-11 max-[760px]:static max-[760px]:w-full max-[760px]:max-w-none max-[760px]:flex-none max-[760px]:flex-row max-[760px]:gap-1 max-[760px]:overflow-x-auto max-[760px]:border-b max-[760px]:px-4 max-[760px]:pt-3 max-[760px]:pb-0 max-[760px]:[scrollbar-width:none] max-[760px]:[&>button]:flex-none max-[760px]:[&>button]:rounded-none max-[760px]:[&>button]:border-b-2 max-[760px]:[&>button]:border-transparent max-[760px]:[&>button]:whitespace-nowrap max-[760px]:[&>button[aria-current=page]]:border-primary max-[760px]:[&>button[aria-current=page]]:bg-transparent max-[760px]:[&>button[aria-current=page]]:shadow-none" aria-label="Settings">
        {NAV.filter((n) => keys || n.id !== "keys").map((n) => (
          <button key={n.id} type="button" aria-current={n.id === marked ? "page" : undefined} onClick={() => {
              // A push to another #part of the same page fires no hashchange.
              if (onSettings && n.href.startsWith("/app/settings#")) setHashed(n.id);
              router.push(n.href);
            }}>
            {n.label}
          </button>
        ))}
      </nav>
      <main className="@container/uip box-border flex max-w-[860px] min-w-0 flex-auto flex-col gap-4 px-6 pt-6 pb-12 max-[760px]:px-4 max-[760px]:pt-4 max-[760px]:pb-10 [&_:is(p,li,span)>a:where(:not([class]))]:text-primary-text">{children}</main>
    </div>
  );
}
