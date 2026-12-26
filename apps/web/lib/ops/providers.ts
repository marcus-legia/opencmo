/**
 * One live row per paid provider for the owner's Costs page (cmo-review-2 S3.1).
 *
 * On 2026-11-08 production ran on an Anthropic key that answered 401, and nothing in the app said so: `switches.ts`
 * only knows whether a variable is set. Each row here makes the cheapest authenticated call the provider offers, on the
 * server, and keeps the answer for a few minutes so a page reload does not call again. The key never leaves this
 * module: a row carries a state and a sentence, never the key or the provider's body.
 *
 * Anthropic's row makes a real one-token call, because an account with no credit still lists models and counts tokens as
 * if all were well (2026-12-26). When a real call failed in the last minutes (`lib/llm-health.ts`) the cached answer is
 * not trusted and the check runs again.
 */
import { resolveAgent } from "@/lib/cmo/agents/registry";
import { accountDown } from "@/lib/llm-health";

export type ProviderState = "unset" | "invalid" | "test_key" | "unreachable" | "no_credit" | "ok";

export type ProviderRow = {
  id: "anthropic" | "fal" | "elevenlabs" | "motion" | "creem" | "scrapecreators" | "lurk";
  label: string;
  state: ProviderState;
  /** What the state means, or what to set. Never a secret value. */
  detail: string;
};

type Env = Record<string, string | undefined>;
type Fetcher = typeof fetch;

const TIMEOUT_MS = 5_000;
export const CACHE_MS = 5 * 60_000;

/** A sentence Creem's screening allows: the check must not leave a flagged record on the account Creem reviews. */
export const CREEM_SAFE_PROMPT = "A cup of coffee on a wooden desk next to a laptop, morning light.";

const value = (env: Env, ...names: string[]): string => names.map((name) => env[name]?.trim() ?? "").find(Boolean) ?? "";
const live = (env: Env) => env.VERCEL_ENV === "production" || env.OPENCMO_ENV === "production";

type Probe = { url: string; init: RequestInit };
/** `invalid` for an answer that says the key is wrong, `no_credit` for an empty balance; null when the key works. */
type Judge = (status: number, body: string) => "invalid" | "no_credit" | null;

const authFailed: Judge = (status) => (status === 401 || status === 403 ? "invalid" : null);

async function probe(fetcher: Fetcher, { url, init }: Probe, judge: Judge): Promise<{ state: ProviderState; status?: number }> {
  let response: Response;
  try {
    response = await fetcher(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
  } catch {
    return { state: "unreachable" };
  }
  // Read or drop every body: an unread one keeps its connection open until it is garbage collected.
  let body = "";
  if (response.ok) await response.body?.cancel().catch(() => undefined);
  else body = (await response.text().catch(() => "")).slice(0, 2_000);
  const refused = judge(response.status, body);
  if (refused) return { state: refused, status: response.status };
  // Any other answer below 500 came from a provider that knows the key (a missing scope, a rate limit).
  return { state: response.status < 500 ? "ok" : "unreachable", status: response.status };
}

type Spec = {
  id: ProviderRow["id"];
  label: string;
  /** The key, or "" when unset. */
  key: (env: Env) => string;
  unset: string;
  /** No probe: the row is judged from the configuration alone. */
  probe?: (key: string, env: Env) => Probe;
  judge?: Judge;
  /** A key that works but must not be used here (a test key in production). */
  testKey?: (key: string, env: Env) => string | null;
  /** A 2xx or a 4xx the judge did not call invalid. */
  okDetail?: (status: number | undefined) => string;
};

const SPECS: Spec[] = [
  {
    id: "anthropic",
    label: "Anthropic (every agent and the CMO chat)",
    key: (env) => value(env, "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"),
    unset: "Set ANTHROPIC_API_KEY. Without it no agent can answer.",
    probe: (key, env) => ({
      url: "https://api.anthropic.com/v1/messages",
      init: {
        method: "POST",
        // One token of the cheapest model: under a thousandth of a cent, and only when the owner opens the page.
        body: JSON.stringify({ model: resolveAgent("checker").model, max_tokens: 1, messages: [{ role: "user", content: "Hi" }] }),
        headers: {
          "content-type": "application/json",
          ...(value(env, "ANTHROPIC_API_KEY") ? { "x-api-key": key } : { authorization: `Bearer ${key}` }),
          "anthropic-version": "2023-06-01",
        },
      },
    }),
    judge: (status, body) => (status === 402 || (status === 400 && /credit balance|billing/i.test(body)) ? "no_credit" : authFailed(status, body)),
  },
  {
    id: "fal",
    label: "fal (AI images and video, the output review)",
    key: (env) => value(env, "FAL_KEY"),
    unset: "Set FAL_KEY here, in the Modal secret fal-secret and in opencmo-mcp. Without it AI images and video stay off.",
    // Billing is free to read. A key without the Admin scope gets 403 with a known key: only 401 means a wrong key.
    probe: (key) => ({ url: "https://api.fal.ai/v1/account/billing", init: { headers: { authorization: `Key ${key}` } } }),
    judge: (status) => (status === 401 ? "invalid" : null),
    okDetail: (status) => (status === 403 ? "The key is accepted (it has no Admin scope, so the balance is not shown)." : "The key is accepted."),
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs (voice-over, transcripts)",
    key: (env) => value(env, "ELEVENLABS_API_KEY"),
    unset: "Set ELEVENLABS_API_KEY here and in the Modal secret opencmo-voice. Without it uploads get no transcript.",
    probe: (key) => ({ url: "https://api.elevenlabs.io/v1/user/subscription", init: { headers: { "xi-api-key": key } } }),
    // A restricted key without the user_read permission answers 401 missing_permissions: the key itself is known.
    judge: (status, body) => (status === 401 && !/missing_permissions/i.test(body) ? "invalid" : null),
  },
  {
    id: "motion",
    label: "Motion renderer (explainers, slideshows)",
    // No live call: the preview endpoint runs scene code, and a call that renders nothing is not cheap. Its token is
    // compared with Modal's by the deploy check (deploy_env.py) instead.
    key: (env) => (env.OPENCMO_MOTION === "local" ? "local" : env.MOTION_PREVIEW_URL?.trim() && env.MOTION_PREVIEW_TOKEN?.trim() ? "modal" : ""),
    unset: "Set OPENCMO_MOTION=modal, MOTION_PREVIEW_URL and MOTION_PREVIEW_TOKEN (the same token as the Modal secret opencmo-motion).",
    testKey: (key, env) => (key === "local" && live(env) ? "OPENCMO_MOTION=local renders on this server: set it to modal in production." : null),
    okDetail: () => "Configured. The deploy check compares its token with Modal's.",
  },
  {
    id: "creem",
    label: "Creem (payments, prompt screening)",
    key: (env) => value(env, "CREEM_API_KEY"),
    unset: "Set CREEM_API_KEY. Without it no one can pay, and production blocks every AI image and video.",
    probe: (key) => ({
      url: `${key.startsWith("creem_test_") ? "https://test-api.creem.io" : "https://api.creem.io"}/v1/moderation/prompt`,
      init: {
        method: "POST",
        headers: { "x-api-key": key, "content-type": "application/json" },
        body: JSON.stringify({ prompt: CREEM_SAFE_PROMPT, external_id: "opencmo-costs-check" }),
      },
    }),
    judge: authFailed,
    testKey: (key, env) => (key.startsWith("creem_test_") && live(env) ? "A test key in production: checkouts go to the sandbox and prompt screening refuses every request." : null),
  },
  {
    id: "scrapecreators",
    label: "ScrapeCreators (research, Sales)",
    key: (env) => value(env, "SCRAPECREATORS_API_KEY", "SCRAPE_CREATORS_API_KEY"),
    unset: "Set SCRAPECREATORS_API_KEY. Without it research and Sales scans cannot read anything.",
    probe: (key) => ({ url: "https://api.scrapecreators.com/v1/credit/balance", init: { headers: { "x-api-key": key } } }),
    judge: authFailed,
  },
  {
    id: "lurk",
    label: "LurkAPI (research, Sales; on trial instead of ScrapeCreators)",
    key: (env) => value(env, "LURK_API_KEY"),
    unset: "Optional. Set LURK_API_KEY to read through LurkAPI; Google search, Facebook group posts and X transcripts stay on ScrapeCreators.",
    probe: (key) => ({ url: "https://api.lurkapi.com/v1/account/credit-balance", init: { headers: { "x-api-key": key } } }),
    judge: authFailed,
  },
];

const NO_CREDIT = "The key works but the account has no credit, so every agent has stopped. Add credit at platform.claude.com/settings/billing, then reload this page.";
const INVALID = "The provider refused the key. Replace it, then reload this page.";

/**
 * One answer per provider and key, for CACHE_MS. Per provider, so a rotated key checks only its own provider again; with
 * the check in flight shared, so two page loads at once make one call (Creem keeps a record of every screening).
 */
const cache = new Map<ProviderRow["id"], { at: number; key: string; row: Promise<ProviderRow> }>();

async function check(spec: Spec, env: Env, fetcher: Fetcher): Promise<ProviderRow> {
  const base = { id: spec.id, label: spec.label };
  const key = spec.key(env);
  if (!key) return { ...base, state: "unset", detail: spec.unset };
  const test = spec.testKey?.(key, env);
  if (test) return { ...base, state: "test_key", detail: test };
  if (!spec.probe) return { ...base, state: "ok", detail: spec.okDetail?.(undefined) ?? "On." };
  const { state, status } = await probe(fetcher, spec.probe(key, env), spec.judge ?? authFailed);
  if (state === "invalid") return { ...base, state, detail: INVALID };
  if (state === "no_credit") return { ...base, state, detail: NO_CREDIT };
  if (state === "unreachable") return { ...base, state, detail: `The provider did not answer${status ? ` (status ${status})` : ""}. It may be down; check again later.` };
  return { ...base, state, detail: spec.okDetail?.(status) ?? "The key is accepted." };
}

export async function providerRows({ env = process.env, fetcher = fetch, now = Date.now() }: { env?: Env; fetcher?: Fetcher; now?: number } = {}): Promise<ProviderRow[]> {
  return Promise.all(
    SPECS.map((spec) => {
      // The key itself stays in this module's memory, as process.env does; it never reaches a row.
      const key = `${spec.key(env)}|${spec.testKey ? (live(env) ? "live" : "dev") : ""}`;
      const hit = cache.get(spec.id);
      const doubted = spec.id === "anthropic" && accountDown("anthropic", now);
      if (hit && hit.key === key && now - hit.at < CACHE_MS && !doubted) return hit.row;
      const row = check(spec, env, fetcher);
      cache.set(spec.id, { at: now, key, row });
      // The owner adds credit and reloads: that reload must ask again.
      void row.then((done) => {
        if (done.state === "no_credit" && cache.get(spec.id)?.row === row) cache.delete(spec.id);
      });
      return row;
    }),
  );
}

export const clearProviderCache = (): void => {
  cache.clear();
};

export const STATE_LABEL: Record<ProviderState, string> = {
  unset: "Not set",
  invalid: "Invalid key",
  test_key: "Test key in production",
  unreachable: "No answer",
  no_credit: "Out of credit",
  ok: "OK",
};
