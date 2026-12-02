import { AUTHORS } from "@/content/blog/authors";

import { SocialTile } from "./Glyphs";

/**
 * The founder's own word, under the last call to action (owner, 2026-12-02). His paragraph, his X card: the people who
 * buy B2B software from a one-person company want to see the person. The avatar is the copy in `public/`, never an
 * image loaded from x.com.
 */
export function HelloSection() {
  const me = AUTHORS.marcus;
  return (
    <section id="hello" aria-labelledby="hello-title" className="lv-hello">
      <div className="lv-hello-inner">
        <span className="lv-mono-eyebrow">From the founder</span>
        <h2 id="hello-title">Hello world</h2>
        <p>
          We all think like developers doing business, when we should think like businessmen instead. In this AI era,
          building cool shit is easier than ever, so we have a bunch of repos sitting silent on GitHub making no money.
          So now I&rsquo;m calling you to be a businessman and think strategy for your startup. Make it serious, the way
          successful people do. So let me handle half of your work and carry the distraction for you.
        </p>
        <a href={me.url} target="_blank" rel="noopener" className="lv-hello-card">
          {/* eslint-disable-next-line @next/next/no-img-element -- a 15 KB local avatar needs no optimizer round trip */}
          <img src={me.avatar} width={52} height={52} alt="" />
          <span className="lv-hello-who">
            <b>{me.name}</b>
            <small>@{me.x} · {me.role}</small>
          </span>
          <SocialTile k="x" size={26} radius={6} title={false} />
        </a>
      </div>
    </section>
  );
}
