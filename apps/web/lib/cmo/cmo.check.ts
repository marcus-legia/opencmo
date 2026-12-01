/**
 * Kiểm phần thuần của W0 Onboarding: chặn SSRF, rút chữ HTML, cắt document,
 * bản giả của bước LLM. Không mạng, không database.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx lib/cmo/cmo.check.ts
 */
import assert from "node:assert/strict";

import { clampDocument, DOCUMENT_KINDS, OnboardingSchema, wasCut } from "./documents";
import { draftDocuments, firstContentPlan, firstContentPlan20261130, legacyFirstContentPlan } from "./generate";
import { keepFounderContentPlan } from "./onboard";
import { postProfile } from "./platforms";
import { extractPage, normalizeSite, privateAddress, readSite, SiteError } from "./site";
import { suggestFixes } from "./suggest";
import { checkPostFor } from "./writer/checks";
import { fakePost } from "./writer/draft";

async function main(): Promise<void> {
  // normalizeSite: chuẩn hoá ô nhập, chặn mọi thứ không phải tên miền công khai.
  assert.equal(normalizeSite("acme.com").toString(), "https://acme.com/");
  assert.equal(normalizeSite("  https://Acme.com/pricing?x=1 ").toString(), "https://acme.com/");
  assert.equal(normalizeSite("http://acme.io").toString(), "http://acme.io/");
  for (const bad of ["localhost", "127.0.0.1", "http://10.0.0.1", "http://[::1]/", "ftp://acme.com", "https://a:b@acme.com", "https://acme.com:8080", "intranet", "printer.local", "x", "javascript:alert(1)"]) {
    assert.throws(() => normalizeSite(bad), SiteError, `phải chặn: ${bad}`);
  }

  // privateAddress: dải riêng, loopback, link-local (metadata cloud), CGNAT, IPv6.
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "224.0.0.1"]) {
    assert.equal(privateAddress(ip), true, `phải coi là riêng: ${ip}`);
  }
  for (const ip of ["8.8.8.8", "172.32.0.1", "1.1.1.1", "2606:4700::1111"]) assert.equal(privateAddress(ip), false, `công khai: ${ip}`);

  // readSite không bao giờ đi tới địa chỉ nội bộ.
  await assert.rejects(readSite("http://localhost:3000"), SiteError);
  await assert.rejects(readSite("169.254.169.254"), SiteError);

  // extractPage: bỏ script/style, giải mã entity, lấy heading và mô tả.
  const page = extractPage(
    "https://acme.com/",
    `<html><head><title>Acme &amp; Co | Invoices</title><meta name="description" content="Send invoices in 10 seconds."><script>var secret = 1</script><style>.x{}</style></head>
     <body><nav>Menu</nav><h1>Get paid faster</h1><p>Acme sends&nbsp;invoices.</p><h2>For freelancers</h2></body></html>`,
  );
  assert.equal(page.title, "Acme & Co | Invoices");
  assert.equal(page.description, "Send invoices in 10 seconds.");
  assert.deepEqual(page.headings, ["Get paid faster", "For freelancers"]);
  assert.ok(page.text.includes("Acme sends invoices."));
  assert.ok(!page.text.includes("secret") && !page.text.includes("Menu"), "không lấy script và nav");

  // clampDocument: cắt chuỗi dài, bỏ dòng trống, giới hạn số nhóm, bỏ field lạ.
  const clamped = clampDocument("competitors", {
    competitors: Array.from({ length: 12 }, (_, i) => ({ name: ` C${i} `, website: "", difference: "x".repeat(5000), extra: 1 })),
    injected: "nope",
  }) as { competitors: { name: string; difference: string }[] };
  assert.equal(clamped.competitors.length, 8);
  assert.equal(clamped.competitors[0].name, "C0");
  assert.equal(clamped.competitors[0].difference.length, 1500);
  assert.ok(!("injected" in clamped) && !("extra" in clamped.competitors[0]));
  const product = clampDocument("product", { name: "A", problems: ["one", "  ", "", "two"] }) as { problems: string[]; pricing: string };
  assert.deepEqual(product.problems, ["one", "two"]);
  assert.equal(product.pricing, "");

  // The fake (CI/E2E) matches the schema and writes all five documents.
  process.env.OPENCMO_AGENT_FAKE = "1";
  const drafts = await draftDocuments({ url: "https://acme.com/", pages: [page] });
  OnboardingSchema.parse(drafts);
  for (const kind of DOCUMENT_KINDS) assert.ok(drafts[kind], `thiếu ${kind}`);
  assert.equal(drafts.product.name, "Acme & Co");
  // A4 (full template 2026-11-30): the onboarding writes a first content plan from the topics, with the mix, voice, hook
  // and what never to write, naming X News openly, and no daily count.
  const firstPlan = drafts.post_plan.content_plan ?? "";
  for (const part of ["Language: English.", "Weekly mix", "X News posts", "Conversation posts", "Product posts", "Voice:", "Hook:", "Never:"]) {
    assert.ok(firstPlan.includes(part), `the first plan has "${part}"`);
  }
  assert.ok(firstPlan.includes(`- ${drafts.post_plan.topics[0]}`), firstPlan);
  assert.ok(firstPlan.length <= 6000, "within the content plan limit");
  assert.ok(!/\b\d+ posts? a day\b/i.test(firstPlan), "the count stays on the posting plan");
  // Reading the website again keeps a content plan the founder changed, and rewrites one still as onboarding wrote it.
  const mine = "Each day: one post about invoices. Never: pricing.";
  assert.equal(keepFounderContentPlan(drafts, { ...drafts.post_plan, content_plan: mine }).post_plan.content_plan, mine);
  const untouched = { topics: ["Old topic"], rhythm: "", content_plan: firstContentPlan({ topics: ["Old topic"], rhythm: "" }) };
  assert.equal(keepFounderContentPlan(drafts, untouched).post_plan.content_plan, firstPlan, "an untouched first plan follows the new topics");
  const legacy = { ...untouched, content_plan: legacyFirstContentPlan({ topics: ["Old topic"], rhythm: "" }) };
  assert.equal(keepFounderContentPlan(drafts, legacy).post_plan.content_plan, firstPlan, "an untouched plan of the old template gets the new one");
  const sharp = { ...untouched, content_plan: firstContentPlan20261130({ topics: ["Old topic"], rhythm: "" }) };
  assert.equal(keepFounderContentPlan(drafts, sharp).post_plan.content_plan, firstPlan, "an untouched plan of the 2026-11-30 template gets the new one");
  assert.ok(!/sharp claim/.test(firstPlan), "the first line asks for the plainest true thing, not a sharp claim");
  assert.equal(keepFounderContentPlan(drafts, null).post_plan.content_plan, firstPlan);
  // As saved: a long rhythm is cut, and the saved first plan still reads as untouched (it is built after the cut).
  assert.equal(keepFounderContentPlan(drafts, drafts.post_plan).post_plan.content_plan, firstPlan, "the saved first plan is the onboarding's");
  assert.equal(firstPlan, firstContentPlan(drafts.post_plan), "built from the fields as saved");

  // The e2e's site (`paylane.test`): its title is "paylane: invoicing that chases late payments". The fake week plan
  // turns the product name into the first post idea, and the fake post repeats the idea; a name that kept the tagline
  // carried its colon into every draft, the no-ai-slop gate (colon reveal) dropped all three, and the free first run
  // had no draft (e2e ui-v2-activation, red since 2026-11-12).
  const paylane = await draftDocuments(await readSite("paylane.test"));
  assert.equal(paylane.product.name, "paylane", "a title's tagline after a colon is not the product name");
  const idea = paylane.post_plan.topics[0]!;
  for (const version of fakePost(idea, paylane.product.name).versions) {
    assert.deepEqual(checkPostFor(version.text, postProfile("X", ["x"]), { avoid: [], known: new Set(), names: [paylane.product.name] }), [],
      `the fake first draft passes the post checks: ${version.text}`);
  }

  // suggestFixes: chỉ gợi ý chỗ thật sự thiếu, đúng thứ tự ảnh hưởng, trỏ đúng thẻ.
  const thin = suggestFixes({
    product: { createdBy: "agent", version: 1, body: { name: "A", category: "", one_liner: "Short", audience: "Not stated on the website", pricing: "$9" } },
    strategy: { createdBy: "agent", version: 1, body: { icp: "", pains: ["late payments", "awkward emails"], voice: "Plain and friendly, a bit dry." } },
  });
  assert.deepEqual(thin.map((s) => s.label), ["Describe your ideal customer", "Add who buys it", "Sharpen your one-liner"]);
  assert.equal(thin[0].href, "/app?doc=strategy");
  assert.deepEqual(suggestFixes({}), [], "chưa có document thì không gợi ý gì");
  assert.equal(suggestFixes({ product: drafts.product ? { createdBy: "agent", version: 1, body: drafts.product as Record<string, unknown> } : undefined }, 10).some((s) => s.label === "Add a category"), true);

  console.log("cmo.check — onboarding: SSRF, rút chữ, cắt document, bản giả, gợi ý sửa đều đúng.");
}

// The chat reports cut fields: reordered keys and filled blanks are not cuts, dropped text is.
{
  const before = { competitors: [{ name: "Buffer", difference: "Short.", website: "" }] };
  assert.equal(wasCut(before.competitors, clampDocument("competitors", before).competitors), false, "reordering is not a cut");
  const long = { rhythm: "x".repeat(2000) };
  assert.equal(wasCut(long.rhythm, clampDocument("post_plan", long).rhythm), true, "text over the limit is a cut");
  const many = { features: Array.from({ length: 20 }, (_, i) => `f${i}`) };
  assert.equal(wasCut(many.features, clampDocument("product", many).features), true, "dropped list items are a cut");
  const cadence = "Spend 10 minutes every morning in Approvals. Approve or edit the X post, approve the clips, and send one helpful Reddit reply. Let Ferreto draft; you decide what goes out.";
  assert.equal(clampDocument("post_plan", { rhythm: cadence }).rhythm, cadence, "a full weekly rhythm is not cut mid-sentence");
  // Documents v2 (wave 3 A4): channels keep only X, LinkedIn and Threads; colours only #rrggbb; samples up to 600 chars.
  assert.deepEqual(clampDocument("post_plan", { channels: ["x", "tiktok", "x", "threads"] }).channels, ["x", "threads"]);
  const brand = clampDocument("brand", { voice_samples: ["s".repeat(700), "", "b", "c", "d", "e", "f"], look: { colors: ["#ef4a1a", "red", "#FFF"], logo_url: "http://x.test/l.png" } });
  assert.equal((brand.voice_samples as string[])[0]!.length, 600);
  assert.equal((brand.voice_samples as string[]).length, 5);
  assert.deepEqual((brand.look as { colors: string[] }).colors, ["#ef4a1a"]);
  assert.equal((brand.look as { logo_url: string }).logo_url, "", "a logo not on https is dropped");
  // The content plan (owner, 2026-11-27): kept, first in the Post plan, cut at 6,000 characters, "" when absent.
  const plan = "Each day: one post on today's AI news, two on how we build.\n" + "x".repeat(3000);
  assert.equal(clampDocument("post_plan", { content_plan: plan }).content_plan, plan, "a 3,000-character plan is kept whole");
  const longPlan = clampDocument("post_plan", { content_plan: "y".repeat(7000) }).content_plan as string;
  assert.equal(longPlan.length, 6000);
  assert.equal(wasCut("y".repeat(7000), longPlan), true, "a plan over 6,000 characters is a cut the chat reports");
  assert.equal(clampDocument("post_plan", {}).content_plan, "");
  assert.equal(Object.keys(clampDocument("post_plan", {}))[0], "content_plan", "the content plan is the first field");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
