import { Tile } from "@/components/landing/LandingSections";
import { splitPost, THREADS_LIMIT } from "@/lib/departments/publish/split";
import { foldLinkedIn, LINKEDIN_FOLD } from "@/lib/tools/post-length";

/** The examples under the headlines. People, companies and numbers in them are made up, and each one says so. */

const BURIED = "I’ve been thinking a lot lately about pricing, and about what it really means to build a sustainable company in a market that changes this quickly.\n\nLast month we shut down our free plan. It cost us 40 support hours a month and brought in 2 upgrades.";
const FIRST = "Our free plan cost us 40 support hours a month and brought in 2 upgrades. So we shut it down.\n\nI’d kept it for a year because it felt generous. Then I added up the hours, and it was a full working week, every month, for people who were never going to pay.";

function Fold({ label, text, good }: { label: string; text: string; good?: boolean }) {
  const { shown, hidden } = foldLinkedIn(text)!;
  return (
    <figure className={good ? "ln-fold ln-good" : "ln-fold"}>
      <figcaption>{label}</figcaption>
      <div className="ln-foldpost">
        <p className="ln-who"><i aria-hidden="true">M</i><span><b>Maya Ortiz</b>Founder at Pipewise</span><Tile k="linkedin" /></p>
        <p className="ln-body">{shown}…<span className="ln-cut">see more</span><span className="ln-rest">{hidden}</span></p>
      </div>
    </figure>
  );
}

/** The same LinkedIn post twice, cut where a phone cuts it. */
export function FoldVisual() {
  return (
    <>
      <div className="ln-folds"><Fold label="The point is below the fold" text={BURIED} /><Fold label="The point comes first" text={FIRST} good /></div>
      <p className="ln-fine ln-under">A made-up example. The grey text is what a phone hides, at about {LINKEDIN_FOLD} characters.</p>
    </>
  );
}

const STORY = "We turned off our free plan on Monday and I want to write down how it went, because I looked for a post like this for months and never found one.\n\nThe numbers first. 40 hours of support a month went to people on the free plan. In a year, two of them upgraded. I’d told myself it was marketing.\n\nWe gave everyone 60 days and a discount if they wanted to stay. I expected angry emails. I got eleven, and nine of them were kind. One person said they’d been waiting for us to charge because they were worried we’d go under.\n\nSupport was quiet this week. I spent Thursday on a feature that paying customers have asked for since spring. It’s a strange feeling, making the product smaller and having more time for it.\n\nIf you’re putting this off too, count your hours first. That was the part that settled it for me.";

/** A story over 500 characters, cut by the code that publishes chains. */
export function ChainVisual() {
  const parts = splitPost(STORY, THREADS_LIMIT);
  return (
    <>
      <ol className="ln-chain" aria-label={`One story as a chain of ${parts.length} posts`}>
        {parts.map((part, i) => (
          <li key={part}><i aria-hidden="true">M</i><div><p><b>mayaships</b> <span>{i + 1}/{parts.length}</span></p><p className="ln-body">{part}</p><small>{[...part].length} of {THREADS_LIMIT} characters</small></div></li>
        ))}
      </ol>
      <p className="ln-fine ln-under">A made-up story, cut by the same code that publishes your posts.</p>
    </>
  );
}

const RULES = [
  { rule: "“No self-promotion outside the weekly thread”", so: "Your product stays out of the post" },
  { rule: "“If you made it, say so”", so: "The post says it’s yours in the first lines" },
  { rule: "“No links in posts”", so: "No link, and none in the comments unless someone asks" },
  { rule: "“No AI-generated content”", so: "You get a warning, and notes to write from" },
];

/** What a community's rules change in the draft. */
export function RulesVisual() {
  return (
    <>
      <div className="ln-rules">
        <div className="ln-ruleshead"><Tile k="reddit" /><b>When the rules say</b><b>Your draft changes</b></div>
        <ul>{RULES.map((r) => <li key={r.rule}><span>{r.rule}</span><span>{r.so}</span></li>)}</ul>
      </div>
      <p className="ln-fine ln-under">Typical rules, reworded. Every community writes its own.</p>
    </>
  );
}
