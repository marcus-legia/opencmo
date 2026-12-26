/**
 * What a founder must hear about their account (2026-12-26): their Gmail or a posting account lost its connection, so
 * nothing goes out until they connect it again; or an account that never paid is deleted in 30 days, then in 7. They go
 * even when the morning email is off. SQL hands each one out once (`founder_notices_claim`); one that could not be sent
 * is given back for the next hour.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { platformName } from "../cmo/digest";

import type { EmailSender } from "./email";
import { EMAIL, button, emailLayout, escapeHtml, paragraph } from "./layout";

const SUPPORT = "support@ferreto.io";

export type AccountNotice =
  | { kind: "mailbox_lost"; address: string }
  | { kind: "account_lost"; platform: string; handle: string }
  | { kind: "deletion"; at: Date };

export function accountNoticeMail(n: AccountNotice, appUrl: string): { subject: string; text: string; html: string } {
  const { subject, lines, action, path, color } = words(n);
  const href = `${appUrl.replace(/\/$/, "")}${path}`;
  const footer = ["This email is about your account, so it comes even when your morning emails are off."];
  return {
    subject,
    text: [...lines, `${action}: ${href}`, "--", ...footer, `Questions: ${SUPPORT}`].join("\n\n"),
    html: emailLayout({
      preview: lines[0]!,
      title: subject,
      body: [...lines.map((line) => paragraph(escapeHtml(line))), button(href, action, { color })].join(""),
      footer,
      links: [{ href: `mailto:${SUPPORT}`, label: SUPPORT }],
    }),
  };
}

function words(n: AccountNotice): { subject: string; lines: string[]; action: string; path: string; color: string } {
  switch (n.kind) {
    case "mailbox_lost":
      return {
        subject: "Your Gmail lost its connection",
        lines: [`Ferreto can no longer send from ${n.address} or see who writes back to it.`, "Your emails are still there. Connect Gmail again and you can send them."],
        action: "Connect Gmail again",
        path: "/app/agents/email/settings",
        color: EMAIL.brand,
      };
    case "account_lost":
      return {
        subject: `Your ${n.platform} account lost its connection`,
        lines: [`Posts for ${n.handle} on ${n.platform} cannot go out until you connect it again.`, "The posts that were waiting are kept."],
        action: `Connect ${n.platform} again`,
        path: "/app/settings",
        color: EMAIL.blue,
      };
    case "deletion": {
      const day = n.at.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
      return {
        subject: `Your Ferreto account will be deleted on ${day}`,
        lines: [
          "You have had an account for almost a year and never added credits. We delete an account like that after 12 months, with everything in it.",
          "To keep it, add credits before then. If you no longer need it, you have nothing to do.",
        ],
        action: "Keep my account",
        path: "/app/billing",
        color: EMAIL.blue,
      };
    }
  }
}

type Row = { user_id: string; email: string; kind: "mailbox_lost" | "account_lost" | "deletion_30" | "deletion_7"; ref: string; detail: string | null; happens_at: string | null };

function noticeOf(row: Row): AccountNotice {
  if (row.kind === "mailbox_lost") return { kind: "mailbox_lost", address: row.detail ?? "your Gmail" };
  if (row.kind === "account_lost") {
    // "linkedin the-handle"
    const [platform = "", ...handle] = (row.detail ?? "").split(" ");
    return { kind: "account_lost", platform: platformName(platform) ?? "posting", handle: handle.join(" ") || "your account" };
  }
  return { kind: "deletion", at: new Date(row.happens_at!) };
}

/** Returns how many went out. With no sender nothing is claimed, so nothing is lost. Never throws. */
export async function sendAccountNotices(admin: SupabaseClient, sender: EmailSender | null, opts: { appUrl: string }): Promise<number> {
  if (!sender) return 0;
  let sent = 0;
  try {
    const { data, error } = await admin.rpc("founder_notices_claim", { p_limit: 50 });
    if (error) throw new Error(`founder_notices_claim: ${error.message}`);
    for (const row of (data ?? []) as Row[]) {
      try {
        const day = new Date().toISOString().slice(0, 10);
        await sender.send({ to: row.email, ...accountNoticeMail(noticeOf(row), opts.appUrl), idempotencyKey: `${row.kind}/${row.user_id}/${row.ref}/${day}` });
        sent += 1;
      } catch (err) {
        console.warn("[notify] account email not sent", row.kind, err instanceof Error ? err.message : err);
        const back = await admin.rpc("founder_notice_release", { p_user: row.user_id, p_kind: row.kind, p_ref: row.ref });
        if (back.error) console.warn("[notify] account email not given back", back.error.message);
      }
    }
  } catch (err) {
    console.error("[notify] account emails", err instanceof Error ? err.message : err);
  }
  return sent;
}
