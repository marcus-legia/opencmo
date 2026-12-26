import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Brand } from "@/components/brand/Brand";
import { allowedRedirectHost, isLoopbackRedirect, PAID_PLAN_CONSENT, paidUser, UNKNOWN_APP_CONSENT } from "@/lib/auth/consent";
import { createServerClient } from "@/lib/supabase/server";

import { ConsentButtons } from "./ConsentButtons";

export const metadata: Metadata = { title: "Connect to Ferreto", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * The consent screen of Ferreto's OAuth server (Supabase Auth, `authorization_url_path`): an app
 * such as Claude asks to use Ferreto as the signed-in user. Supabase sends the browser here with
 * `authorization_id`; Allow or Deny posts to `/api/v1/oauth/consent`, which hands the answer to
 * Supabase, and the page follows its redirect back to the app. The MCP server (packages/mcp-server) then accepts the
 * token that app receives.
 */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const { authorization_id: id } = await searchParams;
  if (!id || !/^[A-Za-z0-9_-]{8,128}$/.test(id)) return <Consent title="This link is not valid" text="Start connecting again from the app that sent you here." />;

  const supabase = await createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);

  const { data, error: detailsError } = await supabase.auth.oauth.getAuthorizationDetails(id);
  if (detailsError || !data) return <Consent title="This request has expired" text="Start connecting again from the app that sent you here." />;
  // Already approved for these scopes: Supabase answers with the way back straight away. An
  // approval made through this page recorded its grant; for an app approved before grants existed,
  // Connected apps asks the founder to disconnect and connect again.
  if (!("authorization_id" in data)) redirect(data.redirect_url);

  // The client names itself; the redirect host is the part it cannot fake, so the title shows both.
  const client = data.client.name || "An app";
  const host = allowedRedirectHost(data.redirect_uri);
  if (!host) {
    return (
      <Consent title={UNKNOWN_APP_CONSENT} text={`${client} wants to send you to ${hostOf(data.redirect_uri)}, which Ferreto does not support.`}>
        <ConsentButtons authorizationId={data.authorization_id} denyOnly />
      </Consent>
    );
  }
  if (!(await paidUser(supabase, user.id))) {
    return (
      <Consent title={`Connect ${client} (${host})`} text={PAID_PLAN_CONSENT}>
        <p className="auth-consent-note">
          <Link href="/app/billing">Add credits</Link>
        </p>
        <ConsentButtons authorizationId={data.authorization_id} denyOnly />
      </Consent>
    );
  }
  return (
    <Consent title={`Connect ${client} (${host})`} text={`${client} wants to use Ferreto as ${data.user.email}.`}>
      <ul className="auth-consent">
        <li>Read your projects, clips and editing skills.</li>
        <li>Edit your clips. Every change is saved in Version history.</li>
        <li>Start AI media, explainers and exports after you agree to each price.</li>
        <li>It never posts anything for you.</li>
      </ul>
      <ConsentButtons authorizationId={data.authorization_id} />
      <p className="auth-consent-note">
        {isLoopbackRedirect(data.redirect_uri)
          ? `Sends the approval to an app on this computer (${hostOf(data.redirect_uri)}). Allow it only if you just started connecting from that app.`
          : `Redirects to ${hostOf(data.redirect_uri)}.`}{" "}
        You can disconnect it any time in Settings.
      </p>
    </Consent>
  );
}

function hostOf(uri: string): string {
  try {
    return new URL(uri).host;
  } catch {
    return "an unknown site";
  }
}

function Consent({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <main className="auth-page">
      <Link href="/" aria-label="Ferreto home">
        <Brand />
      </Link>
      <div className="auth-content">
        <section className="auth-form" data-testid="oauth-consent">
          <h1>{title}</h1>
          <p>{text}</p>
          {children}
        </section>
      </div>
      <p className="auth-footer">Ferreto · Find the people asking for what you built.</p>
    </main>
  );
}
