/**
 * What each search page says. One entry is one keyword, with its own example, its own facts and its own questions: a
 * page that only swaps the keyword of another is not worth a visit, and Google drops it.
 *
 * Rules for adding one: the feature is live; numbers about another product are ones several sources agree on, and the
 * page says when they were checked; no prices (they live in the catalogue and on the home page).
 */
import type { ReactNode } from "react";

import { PostsScene } from "@/components/landing/LandingSections";

import type { FeatureSlug } from "./list";
import { CounterTool } from "./CounterTool";
import { EmailTool } from "./EmailTool";
import { ChainVisual, FoldVisual, RulesVisual } from "./visuals";

export type FeaturePage = {
  /** Under 60 characters: Google cuts a longer one. */
  title: string;
  description: string;
  h1: ReactNode;
  lede: string;
  /** What sits under the headline: an example of the output, or the tool itself. */
  visual: ReactNode;
  steps?: { title: string; items: { name: string; text: string }[] };
  sections: { title: string; body: ReactNode }[];
  faqs: { q: string; a: string }[];
  /** Blog posts worth reading next; a slug that does not exist fails the build. */
  posts: string[];
  closing: { title: string; lede: string };
};

const Key = ({ children }: { children: ReactNode }) => <span className="ln-key">{children}</span>;
/** Focusable, so a keyboard can scroll it where a phone's width cuts it. */
const Table = ({ label, children }: { label: string; children: ReactNode }) => <div className="ln-table" role="region" aria-label={label} tabIndex={0}><table>{children}</table></div>;

export const FEATURE_PAGES: Record<FeatureSlug, FeaturePage> = {
  "social-media-scheduler": {
    title: "Social Media Scheduler That Writes the Posts | Ferreto",
    description: "A social media scheduler for B2B founders. It writes the week's posts for X, Threads, LinkedIn and Facebook, and publishes the ones you approve.",
    h1: <>A <Key>social media scheduler</Key> with the week already written</>,
    lede: "Most schedulers hand you an empty calendar. Ferreto fills it with posts about your field, written for each network. You approve, edit or skip.",
    visual: <PostsScene />,
    steps: {
      title: "From website to a full week",
      items: [
        { name: "It reads your website", text: "Ferreto writes down what you sell, who buys it and what they care about. You correct anything it got wrong." },
        { name: "It plans the week", text: "Each day gets a topic and a time. About one post in five is about your product. The rest help the people who might buy it." },
        { name: "You go through the drafts", text: "Approve, edit or skip. Drag a post to another day in the calendar if the timing is off." },
        { name: "Approved posts go out", text: "They publish to the accounts you connected, at your hours. Views and best times show up once a few posts have run." },
      ],
    },
    sections: [
      {
        title: "What happens on each network",
        body: (
          <>
            <Table label="What happens on each network">
              <thead><tr><th scope="col">Network</th><th scope="col">Most posts a day</th><th scope="col">How it goes out</th><th scope="col">Autopilot</th></tr></thead>
              <tbody>
                <tr><th scope="row">X</th><td>10</td><td>Published for you. Over 280 characters, it can go as a thread.</td><td>Optional</td></tr>
                <tr><th scope="row">Threads</th><td>3</td><td>Published for you. Over 500 characters, it goes as a chain.</td><td>Optional</td></tr>
                <tr><th scope="row">LinkedIn</th><td>3</td><td>Published for you.</td><td>Optional</td></tr>
                <tr><th scope="row">Facebook</th><td>3</td><td>Published to your Page.</td><td>No</td></tr>
                <tr><th scope="row">Reddit</th><td>Up to 3 a week in each community</td><td>You copy it and post it yourself.</td><td>No</td></tr>
              </tbody>
            </Table>
            <p>You set the number for each network, and zero is fine. One good post a day on one network does more for a new account than five thin ones on four.</p>
          </>
        ),
      },
      {
        title: "Is this the right scheduler for you?",
        body: (
          <>
            <p><strong>Yes, if writing is what stops you.</strong> You sell software to businesses, you know your subject, and the calendar has been empty since the week you bought the last tool.</p>
            <p><strong>No, if your posts are already written.</strong> A plain scheduler is cheaper and does that job well. The same goes if you need Instagram, TikTok or Pinterest, or several people signing off on each post: Ferreto does none of those.</p>
          </>
        ),
      },
    ],
    faqs: [
      { q: "Which networks does it publish to?", a: "X, Threads, LinkedIn and Facebook Pages. For Reddit, Ferreto writes the post and you paste it yourself." },
      { q: "Will it post something I haven't read?", a: "Only if you turn on autopilot, which exists for X, Threads and LinkedIn. You choose a review window of 6, 12 or 24 hours, and you can still stop a post during it. It is off until you turn it on." },
      { q: "Can I write my own posts?", a: "Yes. The composer checks length, links and tired phrases as you type, and your post goes into the same calendar." },
      { q: "Does the same text go to every network?", a: "The idea can be shared, but LinkedIn, X and Threads each get a version that fits. You can also have a network write its own posts from the plan." },
    ],
    posts: ["content-calendar", "content-pillars", "repurpose-blog-post"],
    closing: { title: "See your first week", lede: "Drop your website. Ferreto reads it and drafts the posts." },
  },

  "linkedin-post-scheduler": {
    title: "LinkedIn Post Scheduler That Writes the Draft | Ferreto",
    description: "A LinkedIn post scheduler for founders. It drafts posts with the point before \"see more\", then publishes the ones you approve at your hours.",
    h1: <>A <Key>LinkedIn post scheduler</Key> that writes for the first line</>,
    lede: "On a phone, LinkedIn shows about 140 characters before “see more”. Ferreto writes your post around those, and publishes it once you approve.",
    visual: <FoldVisual />,
    steps: {
      title: "How a LinkedIn post gets made",
      items: [
        { name: "One thing you know", text: "The topic comes from your field and what your customers ask about. You can hand it a brief of your own instead." },
        { name: "A first line that can stand alone", text: "The point goes before the fold. No “I'm excited to announce”, and no moral at the end." },
        { name: "Your pick and your edit", text: "Choose from up to five first lines, then add the detail only you have: the customer, the number, what went wrong." },
        { name: "Published at your hour", text: "To the LinkedIn account you connected, with the views back in Ferreto afterwards." },
      ],
    },
    sections: [
      {
        title: "Do you need a tool to schedule LinkedIn posts?",
        body: (
          <>
            <p>Often, no. LinkedIn has its own scheduler: write a post, press the clock icon, pick a time. It is free and goes up to three months ahead (checked December 2026). If you write a post a week and like doing it, use that.</p>
            <p>A tool earns its place when the writing is the slow part, or when the same idea should also run on X and Threads without you rewriting it three times.</p>
            <Table label="LinkedIn’s scheduler and Ferreto">
              <thead><tr><th scope="col">What you need</th><th scope="col">LinkedIn’s scheduler</th><th scope="col">Ferreto</th></tr></thead>
              <tbody>
                <tr><th scope="row">Schedule a post you wrote</th><td>Yes, free</td><td>Yes</td></tr>
                <tr><th scope="row">A draft to start from</th><td>You write it</td><td>Written from your website and your field</td></tr>
                <tr><th scope="row">The same idea on X and Threads</th><td>No</td><td>Yes, each in its own version</td></tr>
                <tr><th scope="row">The week on one calendar</th><td>A list of scheduled posts</td><td>Yes, all networks together</td></tr>
              </tbody>
            </Table>
          </>
        ),
      },
      {
        title: "Three first lines, before and after",
        body: (
          <ul className="ln-swaps">
            <li><s>I’m thrilled to share some learnings from our pricing journey.</s><b>We raised our price by 40% and lost two customers.</b></li>
            <li><s>Customer support is more important than ever for SaaS companies.</s><b>One help article cut our support tickets by a third.</b></li>
            <li><s>After months of hard work, our new onboarding is finally live!</s><b>New users used to need a call with me. Now most of them don’t.</b></li>
          </ul>
        ),
      },
    ],
    faqs: [
      { q: "How long can a LinkedIn post be?", a: "3,000 characters. Roughly the first 140 show on a phone and about 210 on a desktop before “see more”, so the point belongs at the top." },
      { q: "Is it safe to connect my LinkedIn account?", a: "You connect through LinkedIn's own permission page, so Ferreto never sees your password. It publishes the posts you approve. It does not like, comment, follow or send connection requests." },
      { q: "How often should a founder post on LinkedIn?", a: "At a pace you can keep for months. Two or three posts a week with a real detail in them is a sensible start. Ferreto can draft up to three a day, but few founders should publish that much." },
      { q: "Will people notice AI helped write it?", a: "They will if you publish it untouched and it says nothing specific. Drafts are checked for the usual tells. The rest is up to your edit: add something only you could know." },
    ],
    posts: ["founder-personal-brand", "content-pillars", "content-calendar"],
    closing: { title: "Get your first LinkedIn draft", lede: "Drop your website. You read every draft before it goes anywhere." },
  },

  "threads-scheduler": {
    title: "Threads Scheduler That Writes and Splits Posts | Ferreto",
    description: "A Threads scheduler for founders. It writes your posts, cuts anything over 500 characters into a chain, and publishes them when you say.",
    h1: <>A <Key>Threads scheduler</Key> that knows where to cut</>,
    lede: "Threads stops at 500 characters. Ferreto writes to fit, and when a story needs more room it becomes a chain, cut between sentences.",
    visual: <ChainVisual />,
    steps: {
      title: "What it does with a Threads post",
      items: [
        { name: "Writes it for Threads", text: "Looser than LinkedIn and warmer than X. Behind-the-scenes posts, small numbers, things that went wrong." },
        { name: "Cuts it if it’s long", text: "Between paragraphs first, then sentences. Every word you approved goes out, in order, and you see the parts beforehand." },
        { name: "Publishes at your hour", text: "Up to three posts a day, or one a week. Autopilot is there if you want it, and off until you turn it on." },
      ],
    },
    sections: [
      {
        title: "Threads can schedule posts itself. When is that enough?",
        body: (
          <>
            <p>Threads added scheduling in January 2025. You write the post, open the menu in the composer and pick a time, up to 75 days ahead. It works for new posts and not for replies (checked December 2026).</p>
            <p>That covers you if Threads is your one channel and you like writing on your phone. Ferreto is for when you also post on X and LinkedIn, and you’d rather edit a draft than face an empty box three times.</p>
          </>
        ),
      },
      {
        title: "The same news on X and on Threads",
        body: (
          <>
            <div className="ln-pair">
              <figure><figcaption>X</figcaption><p>Our free plan cost us 40 support hours a month. It brought in 2 upgrades. We killed it on Monday.</p></figure>
              <figure><figcaption>Threads</figcaption><p>So we finally turned off our free plan. I’d been putting it off for a year because it felt mean. Then I counted the support hours: 40 a month, for two people who ever paid. Monday was a bit scary. Tuesday was very quiet.</p></figure>
            </div>
            <p className="ln-fine">A made-up story, to show the difference in tone.</p>
          </>
        ),
      },
    ],
    faqs: [
      { q: "What is the character limit on Threads?", a: "500 characters per post. A chain is several posts in a row, and each one gets its own 500." },
      { q: "Can I check how my text will split first?", a: "Yes. The free character counter on this site cuts your text the same way Ferreto does, with no account." },
      { q: "Do I need an Instagram account?", a: "You need a Threads account to publish to. You connect it through the network's own permission page, and Ferreto never sees your password." },
      { q: "Does it reply to people for me?", a: "No. Ferreto publishes posts you approved and nothing else. The replies are the good part of Threads, and they're yours." },
    ],
    posts: ["write-x-thread", "repurpose-blog-post", "founder-personal-brand"],
    closing: { title: "Fill your Threads week", lede: "Drop your website and read the first drafts." },
  },

  "reddit-marketing-tool": {
    title: "Reddit Marketing Tool That Reads the Rules First | Ferreto",
    description: "A Reddit marketing tool for SaaS founders. It reads each community's rules, writes a post that fits them, and leaves the posting to you.",
    h1: <>A <Key>Reddit marketing tool</Key> that reads the rules first</>,
    lede: "Each subreddit decides what counts as promotion. Ferreto reads those rules, writes a post that fits, and hands it to you to paste.",
    visual: <RulesVisual />,
    steps: {
      title: "From five communities to one good post",
      items: [
        { name: "Pick up to five subreddits", text: "Ferreto suggests places where your buyers ask questions. Swap in the ones you already know." },
        { name: "It reads each one’s rules", text: "Can you name your product? Must you say it’s yours? Is promotion kept to one weekly thread? Are AI-written posts banned?" },
        { name: "It writes for that community", text: "A plain title, then the detail behind it. No links, no hashtags and no sales line at the end." },
        { name: "You post it", text: "Copy, read it once more, paste. Then stay and answer the comments, because that’s where Reddit pays off." },
      ],
    },
    sections: [
      {
        title: "How much of Reddit is already people selling?",
        body: (
          <>
            <p>We read 742 threads from 12 subreddits on 3 December 2026 and counted the ones where someone was promoting their own product.</p>
            <Table label="Promotion by community">
              <thead><tr><th scope="col">Community</th><th scope="col">Threads that were promotion</th><th scope="col">Worth knowing</th></tr></thead>
              <tbody>
                <tr><th scope="row">r/indiehackers</th><td>56%</td><td>One self-promo post allowed per person</td></tr>
                <tr><th scope="row">r/SaaS</th><td>27%</td><td>Removes AI-generated text and accounts that only promote</td></tr>
                <tr><th scope="row">r/Entrepreneur</th><td>14%</td><td>No promotion and no AI-generated posts; both can mean a ban</td></tr>
                <tr><th scope="row">r/smallbusiness</th><td>8%</td><td>Bans links and product recommendations</td></tr>
              </tbody>
            </Table>
            <p>The pattern is easy to see. Founder communities are full of founders selling to each other, and the places where buyers talk guard the door. The full count is in <a href="/blog/find-customers-on-reddit">our Reddit guide</a>.</p>
          </>
        ),
      },
      {
        title: "What it won’t do",
        body: (
          <>
            <p>It won’t post for you, run several accounts, buy upvotes or send bulk DMs. Those get accounts banned, and a ban costs you the community for good.</p>
            <p>It also can’t promise you’ll never lose a post. Moderators are people, and new accounts get filtered whatever they write. If your account is a week old, spend two more commenting before you post anything.</p>
          </>
        ),
      },
    ],
    faqs: [
      { q: "Can Ferreto post to Reddit automatically?", a: "No. It writes the post and you paste it yourself. That also means you've read it before the community does." },
      { q: "What if a subreddit bans AI-written posts?", a: "The draft carries a warning saying so. r/SaaS and r/Entrepreneur are two of them. Use the draft as notes and write the post yourself, or pick another community." },
      { q: "Can I mention my product?", a: "It depends on the community. Where the rules allow it, say it's yours. Where they don't, the draft leaves it out." },
      { q: "How often should I post?", a: "Less than you think. Many communities want one post a week or fewer from the same person, so Ferreto stops at three a week in each one, and at the community's own limit if that is lower." },
    ],
    posts: ["find-customers-on-reddit", "contact-potential-customers", "build-online-community"],
    closing: { title: "Find out what your subreddits allow", lede: "Drop your website. Ferreto suggests where to start." },
  },

  "social-media-character-counter": {
    title: "Social Media Character Counter & Thread Splitter | Ferreto",
    description: "Paste a post and see if it fits X, Threads, LinkedIn, Facebook and Reddit. Counts links and emoji as X does and cuts long posts into threads. Free.",
    h1: <>Social media <Key>character counter</Key></>,
    lede: "Paste a post. See where it fits, where LinkedIn folds it, and how it splits into a thread.",
    visual: <CounterTool />,
    sections: [
      {
        title: "Character limits by network",
        body: (
          <>
            <Table label="Character limits by network">
              <thead><tr><th scope="col">Network</th><th scope="col">Limit</th><th scope="col">What to know</th></tr></thead>
              <tbody>
                <tr><th scope="row">X, free account</th><td>280</td><td>Any link counts as 23. Emoji count as 2, and so do Chinese, Japanese and Korean characters.</td></tr>
                <tr><th scope="row">X Premium</th><td>25,000</td><td>The feed still shows only the start, with “Show more”.</td></tr>
                <tr><th scope="row">Threads</th><td>500</td><td>Each post in a chain gets its own 500.</td></tr>
                <tr><th scope="row">LinkedIn post</th><td>3,000</td><td>About 140 show on a phone before “see more”, about 210 on a desktop.</td></tr>
                <tr><th scope="row">Facebook post</th><td>63,206</td><td>The feed folds it after a few lines.</td></tr>
                <tr><th scope="row">Reddit title</th><td>300</td><td>The only part most people see.</td></tr>
                <tr><th scope="row">Reddit text post</th><td>40,000</td><td>Some communities set their own minimum or maximum.</td></tr>
              </tbody>
            </Table>
            <p className="ln-fine">Checked December 2026. Networks change these, and the “see more” cut also moves with screen size and line breaks.</p>
          </>
        ),
      },
      {
        title: "Fitting the limit is the easy bit",
        body: <p>A post that fits can still lose people in the first line. Read only what shows before the fold and ask if you’d tap. If the answer is no, the fix is usually to delete the opening sentence and start with the second.</p>,
      },
    ],
    faqs: [
      { q: "Why does X show a different count from my text editor?", a: "X counts every link as 23 characters whatever its length, and gives emoji and some alphabets a weight of 2. This counter does the same." },
      { q: "How does the thread splitter decide where to cut?", a: "It cuts between paragraphs first, then between sentences, and between words only when one sentence is longer than a post. Nothing is rewritten or dropped." },
      { q: "Is my text saved?", a: "No. The counting happens in your browser and the text is not sent anywhere." },
    ],
    posts: ["write-x-thread", "repurpose-blog-post", "content-calendar"],
    closing: { title: "Rather not write the post at all?", lede: "Drop your website. Ferreto drafts the week, sized for each network." },
  },

  "cold-email-checker": {
    title: "Free Cold Email Checker: Fix It Before You Send | Ferreto",
    description: "Paste a cold email and see what to fix before you send it: length, subject, links, stock phrases, leftover placeholders and a way to say no. Free.",
    h1: <>Free <Key>cold email checker</Key></>,
    lede: "Paste the email you’re about to send. It points at the lines worth fixing and tells you why.",
    visual: <EmailTool />,
    sections: [
      {
        title: "What it checks, and where the numbers come from",
        body: (
          <>
            <p><strong>Length.</strong> Studies disagree. Hunter looked at 34 million cold emails and found the best average reply rate at <a href="https://hunter.io/blog/cold-email-word-count" rel="noopener">20 to 39 words</a>. A study by Boomerang, quoted almost everywhere, says 50 to 125. So the checker only speaks up below 20 and above 125.</p>
            <p><strong>Subject.</strong> Here too the research points both ways, which is why you get a nudge above eight words and no grade. A fake “Re:” is always flagged.</p>
            <p><strong>The rest</strong> is plain reading: placeholders you forgot to fill, openers everyone uses, more than one link, no question, and more about you than about them.</p>
          </>
        ),
      },
      {
        title: "Why there’s no score out of 100",
        body: (
          <>
            <p>Because nobody can calculate one from the text. Who you write to and why matter more than word count, and a checker can’t see either. A perfect email to the wrong person gets no reply.</p>
            <p>It can’t tell you whether you’ll land in spam. That depends mostly on your domain, your sending history and how many people mark you as junk.</p>
          </>
        ),
      },
      {
        title: "An email that passes",
        body: (
          <blockquote className="ln-letter">
            <p><b>Your three-week onboarding</b></p>
            <p>Hi Dana,</p>
            <p>You posted that onboarding takes your team three weeks. We cut that to four days for two payroll tools your size, by reading the old settings file.</p>
            <p>Worth a look at how it would run on yours? If it’s not a problem right now, tell me and I won’t write again.</p>
          </blockquote>
        ),
      },
    ],
    faqs: [
      { q: "How long should a cold email be?", a: "Short enough to read without scrolling on a phone. Large studies put the best range anywhere from 20 to 125 words, so treat length as a check for padding and not as a target." },
      { q: "Is cold email legal?", a: "In the US, commercial email is allowed if the sender and subject are honest, it carries a postal address, and people can opt out. Many other countries are stricter, and some need consent first. Check the rules where your recipients are. This is not legal advice." },
      { q: "Is my email saved?", a: "No. The check runs in your browser and the text is not sent anywhere." },
    ],
    posts: ["why-cold-emails-get-ignored", "cold-email-and-dm-reply-rates", "follow-up-without-being-pushy"],
    closing: { title: "Your posts need writing too", lede: "Drop your website. Ferreto drafts a week of them for you to approve." },
  },
};
