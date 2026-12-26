import { priceLabel } from "@/lib/billing/credits";
import type { ReactNode } from "react";

import type { ApprovalCard as Card, CardKind } from "@/lib/screens/approval-card";
import { PLATFORM_LABEL } from "@/lib/screens/common";
import { PLATFORM_LABEL as SALES_LABEL } from "@/lib/cmo/social/conversations";

import { PlatformBadge } from "./platform-logos";
import { iconSm } from "@/components/shadcn/classes";

/** A row's tile by platform: the platform's own mark, so a founder sees where it goes before reading. */
export const PLATFORM_ICON: Record<string, ReactNode> = {
  x: <PlatformBadge platform="x" />,
  threads: <PlatformBadge platform="threads" />,
  linkedin: <PlatformBadge platform="linkedin" />,
  facebook: <PlatformBadge platform="facebook" />,
  tiktok: <PlatformBadge platform="tiktok" />,
  instagram: <PlatformBadge platform="instagram" />,
  youtube: <PlatformBadge platform="youtube" />,
  reddit: <PlatformBadge platform="reddit" />,
  hn: <PlatformBadge platform="hn" />,
};

/** One post written for several platforms: a pen, not one platform's mark. */
const CORE_POST_ICON = (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 20h9" />
    <path d="M16.4 3.6a2 2 0 0 1 2.9 2.9L7 18.8l-4 1 1-4Z" />
  </svg>
);

/** How many platforms a post card's post goes to (1 for a post without the planner's targets). */
const targetCount = (card: Card) => (card.body.kind === "post" ? (card.body.targets?.length ?? 1) : 1);

/** The tile of a card's row: where it goes for a post or a time, the kind's own icon otherwise. */
export function cardIcon(card: Card): ReactNode {
  if (card.kind === "post" && targetCount(card) > 1) return CORE_POST_ICON;
  if ((card.kind === "post" || card.kind === "schedule") && card.account) return PLATFORM_ICON[card.account.platform] ?? KIND_ICON[card.kind];
  // A reply shows where the person is: Reddit when the card is older than the platform field.
  if (card.body.kind === "reply") return PLATFORM_ICON[card.body.platform ?? "reddit"] ?? KIND_ICON.reply;
  return KIND_ICON[card.kind];
}

/** The artboards' row tiles (Main.dc.html), by card kind. */
export const KIND_ICON: Record<CardKind, ReactNode> = {
  post: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M17.5 3h3l-6.6 7.5L21.6 21h-6l-4.7-6.1L5.5 21h-3l7.1-8.1L2.4 3h6.1l4.2 5.6z" />
    </svg>
  ),
  reply: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  ),
  goal: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2" />
    </svg>
  ),
  script: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z" />
      <path d="m6.2 5.3 3.1 3.9" />
      <path d="m12.4 3.4 3.1 4" />
      <path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" />
    </svg>
  ),
  price: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />
      <rect x="2" y="6" width="14" height="12" rx="2" />
    </svg>
  ),
  finished_video: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />
      <rect x="2" y="6" width="14" height="12" rx="2" />
    </svg>
  ),
  shorts_batch: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="6" cy="6" r="3" />
      <path d="M8.12 8.12 12 12" />
      <path d="M20 4 8.12 15.88" />
      <circle cx="6" cy="18" r="3" />
      <path d="M14.8 14.8 20 20" />
    </svg>
  ),
  schedule: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <rect width="18" height="18" x="3" y="4" rx="2" />
      <path d="M16 2v4" />
      <path d="M8 2v4" />
      <path d="M3 10h18" />
    </svg>
  ),
  correction: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
    </svg>
  ),
  plan: (
    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 6h13" />
      <path d="M8 12h13" />
      <path d="M8 18h13" />
      <path d="M3 6h.01" />
      <path d="M3 12h.01" />
      <path d="M3 18h.01" />
    </svg>
  ),
};

const where = (card: Card) => (card.account ? PLATFORM_LABEL[card.account.platform] : null);

/** The grey kind before the title: "X post", "Script · you record", "Reddit · r/SaaS", "Threads". */
export function kindLabel(card: Card): string {
  const platform = where(card);
  switch (card.kind) {
    case "post":
      // A core post is one post for every platform of its slot: naming only the first would read as "X only".
      if (targetCount(card) > 1) return `Post for ${targetCount(card)} platforms`;
      return `${platform ?? "Post"}${platform ? " post" : ""}`;
    case "reply":
      if (card.body.kind !== "reply") return "Reply";
      {
        const label = SALES_LABEL[card.body.platform ?? "reddit"];
        return card.body.community && card.body.community !== label ? `${label} · ${card.body.community}` : label;
      }
    case "script":
      return "Script · you record";
    case "price":
      return "Video";
    case "finished_video":
      return "Finished video";
    case "shorts_batch":
      return "Shorts";
    case "schedule":
      return platform ? `${platform} · time` : "Time";
    case "correction":
      return "Correction";
    case "plan":
      return "Week plan";
    case "goal":
      return "Goal";
  }
}

const at = new Intl.DateTimeFormat("en-GB", { weekday: "short", hour: "numeric", minute: "2-digit", hour12: false });

/** The short meta on the right of a row: when it goes out, or what it costs. */
export function whenLabel(card: Card): string | null {
  if (card.postAt) return at.format(new Date(card.postAt)).replace(",", "");
  if (card.priceCredits) return priceLabel(card.priceCredits);
  return null;
}
