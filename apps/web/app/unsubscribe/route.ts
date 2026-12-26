import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

import { SUPPORT_EMAIL, type EmailList } from "@/lib/notify/email";

export const dynamic = "force-dynamic";

/**
 * The link at the foot of every email (P6 C0). It works signed out: the token is the only thing it names. GET only
 * asks, because mail scanners open links; POST acts (the button here, or the mail client's own one-click button,
 * RFC 8058). An unknown token answers the same as a known one. `list` says which email it came from; each stops only
 * itself. A link without one is the morning email's.
 */
const TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LISTS: Record<EmailList, { title: string; body: string; done: string; back: string }> = {
  morning: {
    title: "Stop the morning email?",
    body: "You will stop getting the morning email and the Monday report. We still email you when someone writes back to you, and about your credits and your account.",
    done: "The morning email is off",
    back: '<p>Turn it back on any time in <a href="/app/settings#notifications" style="color:#2557d6">Settings</a>.</p>',
  },
  replies: {
    title: "Stop the emails about replies?",
    body: "We will no longer email you when someone writes back to you. Their answers still wait for you in the app.",
    done: "Emails about replies are off",
    back: '<p>Turn them back on any time in the <a href="/app/agents/email/settings" style="color:#2557d6">Email agent&rsquo;s settings</a>.</p>',
  },
};
const listOf = (value: string | null): EmailList => (value === "replies" ? "replies" : "morning");

function page(title: string, body: string, status = 200): NextResponse {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · Ferreto</title></head>
<body style="margin:0;background:#f3f3ee;color:#2b2723;font:16px/1.55 Inter,system-ui,-apple-system,'Segoe UI',sans-serif">
<main style="max-width:480px;margin:0 auto;padding:12vh 20px 40px">
<a href="/" style="display:flex;align-items:center;gap:10px;margin:0 4px 18px;color:inherit;text-decoration:none;font-size:19px;font-weight:800;letter-spacing:-.03em"><img src="/email/logo.png" width="50" height="28" alt="">Ferreto</a>
<div style="background:#fff;border:1px solid #e3e1da;border-radius:18px;padding:32px 28px"><h1 style="font-size:26px;line-height:1.2;letter-spacing:-.025em;margin:0 0 12px">${title}</h1>${body}</div>
<p style="color:#5f5f54;font-size:13px;margin:20px 8px 0">Questions: <a href="mailto:${SUPPORT_EMAIL}" style="color:#5f5f54">${SUPPORT_EMAIL}</a></p></main></body></html>`;
  return new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  if (!TOKEN.test(token)) return page("This link is not complete", "<p>Open the link from the email again, or turn emails off in Settings.</p>", 400);
  const list = listOf(request.nextUrl.searchParams.get("list"));
  return page(
    LISTS[list].title,
    `<p style="margin:0">${LISTS[list].body}</p>
<form method="post" style="margin:22px 0 0"><input type="hidden" name="token" value="${token}"><input type="hidden" name="list" value="${list}"><button type="submit" style="font:inherit;font-weight:700;font-size:15px;min-height:46px;padding:0 24px;border:0;background:#2b2723;color:#fff;border-radius:999px;cursor:pointer">Stop these emails</button></form>`,
  );
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const token = String(form?.get("token") ?? request.nextUrl.searchParams.get("token") ?? "");
  if (!TOKEN.test(token)) return page("This link is not complete", "<p>Open the link from the email again, or turn emails off in Settings.</p>", 400);
  const list = listOf(String(form?.get("list") ?? request.nextUrl.searchParams.get("list") ?? ""));
  const anon = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  const { error } = await anon.rpc("email_unsubscribe", { p_token: token, p_list: list });
  if (error) return page("That did not work", "<p>Try again in a minute, or turn emails off in Settings.</p>", 500);
  return page(LISTS[list].done, LISTS[list].back);
}
