import { BentoSteps } from "./Bento";
import { BRAND, STEPS } from "./data";
import { BossBento, PainBento } from "./Frames";

/** Who it is for, said plainly, including who should not sign up: a poor fit costs a refund and a churned account. */
export function FitSection() {
  return (
    <section id="fit" aria-labelledby="fit-title" className="lv-panel-section">
      <div className="lv-container lv-stack-40">
        <div className="lv-stack-18">
          <p data-rise="1" className="lv-eyebrow">Who it is for</p>
          <h2 id="fit-title" className="lv-h2 is-md">
            <span className="lv-mask"><span data-h="1">Let me</span></span>
            <span className="lv-mask"><span data-h="1" className="lv-key">guesssss</span></span>
          </h2>
        </div>
        <PainBento />
      </div>
    </section>
  );
}

/** The workflow, as bento frames. The id stays `departments`: MarketingNav links to it. */
export function StepsSection() {
  return (
    <section id="departments" aria-labelledby="steps-title" className="lv-panel-section">
      <div className="lv-container lv-stack-40">
        <div className="lv-stack-18">
          <p data-rise="1" className="lv-eyebrow">How it works</p>
          <h2 id="steps-title" className="lv-h2 is-md">
            <span className="lv-mask"><span data-h="1">Social listening, email finder</span></span>
            <span className="lv-mask"><span data-h="1">and post scheduler. <span className="lv-accent">One place.</span></span></span>
          </h2>
        </div>
        <BentoSteps />
      </div>
    </section>
  );
}

/**
 * The video editor, in its own section under a "Coming soon" label (owner, 2026-12-02): it is off in production, so it
 * is not a step in the bento above and never reaches Pricing. The clip is one the editor itself cut in October.
 */
export function EditorSection() {
  const video = STEPS[5]!;
  return (
    <section id="editor" aria-labelledby="editor-title" className="lv-panel-section">
      <div className="lv-container lv-editor-grid">
        <div className="lv-stack-18">
          <p data-rise="1" className="lv-eyebrow">Coming soon</p>
          <h2 id="editor-title" className="lv-h2 is-md">
            <span className="lv-mask"><span data-h="1">AI video editor</span></span>
            <span className="lv-mask"><span data-h="1" className="lv-accent">for founders</span></span>
          </h2>
          <p data-rise="1" className="lv-lede is-wide">
            I know your budget is thin, so the cheapest marketing you&rsquo;ve got is you, using your own product on
            camera. B2B buyers pay the founders they trust, and a short video of you builds that trust way faster than
            an ad.
          </p>
          <p data-rise="1" className="lv-lede is-wide">
            Hit record and talk. {BRAND} cuts the silence out, tightens the hook, writes the captions, lays in a
            background, b-roll and animation where the words need a picture, adds a voice-over if you want one, and cuts
            the whole thing vertical for shorts. Ready for X, LinkedIn and Threads.
          </p>
          <span className="lv-soon">Coming soon</span>
        </div>
        <div data-rise="1" className="lv-clip">
          <span className="lv-mock-label">06 · {video.title}</span>
          {/* Metadata only: the clip is 3.7 MB and must not slow the first paint. */}
          <video
            className="lv-clip-video"
            src="/editor-demo.mp4"
            poster="/editor-demo-poster.jpg"
            controls
            muted
            playsInline
            preload="metadata"
            width={1920}
            height={1080}
          />
          <div className="lv-clip-row">
            {["Silent cuts", "Hook", "Captions", "Background", "B-roll", "Animation", "Voice-over", "Vertical cut", "Shorts"].map((job) => (
              <span key={job}>{job}</span>
            ))}
          </div>
          <p className="lv-clip-note">Made with the editor in October. It is off in production right now.</p>
        </div>
      </div>
    </section>
  );
}

/** What the founder gets back, said where a buyer decides: the hours, the approval queue, the week's pipeline. */
export function BossSection() {
  return (
    <section id="boss" aria-labelledby="boss-title" className="lv-panel-section">
      <div className="lv-container lv-stack-40">
        <div className="lv-stack-18">
          <p data-rise="1" className="lv-eyebrow">What you get back</p>
          <h2 id="boss-title" className="lv-h2 is-md">
            <span className="lv-mask"><span data-h="1">You&rsquo;re the boss.</span></span>
            <span className="lv-mask"><span data-h="1" className="lv-key">{BRAND} does the grunt work.</span></span>
          </h2>
        </div>
        <BossBento />
      </div>
    </section>
  );
}
