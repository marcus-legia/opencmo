import Link from "next/link";

import { GuidePage, Part, Pitch } from "@/components/landing/guides/GuidePage";
import { SOCIAL, type SocialKey } from "@/components/landing/icons";
import { Film, IconSprite } from "@/components/landing/LandingSections";
import { POSTS_FILM } from "@/components/landing/film-chapters";
import { priceText } from "@/lib/billing/credits";
import { priceList, topUpsOnSale } from "@/lib/billing-catalog";
import { TEXT_MAX } from "@/lib/cmo/posting-plan";
import { GUIDES, guideMetadata } from "@/lib/guides";

export const metadata = guideMetadata(GUIDES.scheduler);
/** Prices come from the database; an hour is as old as they get. */
export const revalidate = 3600;

const most = (n: number) => `Up to ${n} a day`;
const NETWORKS: { key: SocialKey; name: string; how: string; often: string; post: string }[] = [
  { key: "linkedin", name: "LinkedIn", how: "Goes out by itself", often: most(TEXT_MAX.linkedin), post: "100 to 200 words, short paragraphs" },
  { key: "x", name: "X", how: "Goes out by itself", often: most(TEXT_MAX.x), post: "280 characters, one point" },
  { key: "threads", name: "Threads", how: "Goes out by itself", often: most(TEXT_MAX.threads), post: "The same short post as X, or one of its own" },
  { key: "facebook", name: "Facebook", how: "Goes out by itself, to your Page", often: most(TEXT_MAX.facebook), post: "One of its own" },
  { key: "reddit", name: "Reddit", how: "You copy and paste it", often: "As often as each community allows", post: "Written after reading the community’s rules" },
];

const faqs = (from?: number, post?: string, account?: string) => [
  { q: "What is a social media scheduler?", a: "A tool that publishes your posts at times you set, so you can prepare a week in one sitting. Most start with an empty box you fill in. Ferreto writes the posts first, at the right length for each network, and schedules the ones you approve." },
  { q: "Is there a free social media scheduler?", a: `Yes, several tools have free plans, and if you like writing your own posts one of those may be all you need. Ferreto isn't free.${from ? ` It starts at $${from} of credits, with no subscription.` : ""} What you pay for is the writing.` },
  { q: "Which networks does it post to?", a: "LinkedIn, X, Threads and Facebook Pages go out by themselves at your hours once you approve them. Reddit posts are written for you to paste, because each community has its own rules. It doesn't post to Instagram, TikTok, YouTube or Pinterest." },
  { q: "Does it post without asking me?", a: "Posts wait until you approve them. You can turn on automatic posting for LinkedIn, X and Threads one at a time if you want to, and it's off until you do. It never likes, follows or comments for you." },
  { q: "Can I use it for my clients' accounts?", a: "Not well, for now. Ferreto writes from one business's website and notes, so it's built for your agency's own accounts. If you run many client accounts and need approvals from each client, a scheduler made for that will serve you better." },
  ...(post && account ? [{ q: "How much does the social media scheduler cost?", a: `Writing a post is ${post} credits and each connected account is ${account} credits a day. 1 credit is $1, and credits don't expire. The calculator on our home page adds up a month for you.` }] : []),
];

export default async function SchedulerPage() {
  const [topUps, prices] = await Promise.all([topUpsOnSale(), priceList()]);
  const price = (kind: string) => {
    const row = prices.find((p) => p.kind === kind);
    return row ? priceText(row.price) : undefined;
  };
  return (
    <GuidePage
      guide={GUIDES.scheduler}
      kicker="For small agencies that never get to their own posts"
      title={<>The <span className="ln-key">social media scheduler</span> that writes the posts too</>}
      answer="Ferreto writes your agency’s posts for LinkedIn, X, Threads, Facebook and Reddit, each at the length people read there. You approve the ones you like, and they go out at your hours."
      faqs={faqs(topUps[0]?.dollars, price("post_draft"), price("account_day"))}
      closing={{ title: "When did your agency last post?", line: "Leave your email and your website. We write when your access is open." }}
    >
      <section className="ln-guide-film"><div className="ln-wrap">
        <IconSprite />
        <Film name="posts" plan={POSTS_FILM} label="Example film: one idea becomes an X post, a LinkedIn post, a Threads post, a Facebook post and a Reddit post. The agency approves each one, and they fill the week." />
        <p className="ln-fine ln-under">Example posts from a made-up agency.</p>
      </div></section>

      <Part id="networks" title={<>Posts written for <span className="ln-key">the network they’re on</span></>} intro="A long LinkedIn post doesn’t fit on X, and an X post looks thin on LinkedIn. X and Threads can share a short one. The others get their own.">
        <div className="ln-table"><table>
          <thead><tr><th scope="col">Network</th><th scope="col">Once you approve it</th><th scope="col">How often</th><th scope="col">What it writes</th></tr></thead>
          <tbody>
            {NETWORKS.map((n) => (
              <tr key={n.key}><th scope="row"><svg viewBox="0 0 24 24" aria-hidden="true"><path d={SOCIAL[n.key].d} /></svg>{n.name}</th><td>{n.how}</td><td>{n.often}</td><td>{n.post}</td></tr>
            ))}
          </tbody>
        </table></div>
      </Part>

      <Part id="week" title="How a week works">
        <ol className="ln-steps ln-flush">
          <li><h3>It plans the week</h3><p>From your website, your notes and what you’ve posted before. You can change any idea, or add your own.</p></li>
          <li><h3>You go through the posts</h3><p>Approve, edit, or ask for another version. The more you edit, the more the next ones follow your way of writing.</p></li>
          <li><h3>They go out at your hours</h3><p>Every approved post has a place in the calendar. Move it, or take it back, any time before it’s published.</p></li>
        </ol>
      </Part>

      <Part id="fit" title="Is it the right scheduler for you?">
        <div className="ln-two">
          <div>
            <h3 className="ln-h3">A good fit if</h3>
            <ul className="ln-incl">
              <li>Your own accounts go quiet whenever client work is busy</li>
              <li>Writing the posts is what stops you, not the calendar</li>
              <li>You post on LinkedIn, X, Threads, Facebook or Reddit</li>
            </ul>
          </div>
          <div>
            <h3 className="ln-h3">Pick another one if</h3>
            <ul className="ln-incl ln-out">
              <li>You need Instagram, TikTok or YouTube</li>
              <li>You manage posts for many clients in one place</li>
              <li>You already have the posts and only need a timer</li>
            </ul>
          </div>
        </div>
      </Part>

      <Pitch title="The posts show you’re around. The emails start the conversation.">
        <p>The scheduler comes with Ferreto’s Email agent, on the same credits. It looks for local businesses that could use your work and writes a cold email to each one, for you to read and send.</p>
        <p>When one of them looks you up, there’s something recent to read.</p>
      </Pitch>

      <p className="ln-wrap ln-fine ln-after-pitch">Here for the emails? See the <Link href={GUIDES.writer.path}>AI email writer</Link>.</p>
    </GuidePage>
  );
}
