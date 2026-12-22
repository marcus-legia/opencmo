"use client";

import { useMemo, useState } from "react";

import { foldLinkedIn, measurePost, type Network } from "@/lib/tools/post-length";

const EXAMPLE = "Our free plan cost us 40 support hours a month. It brought in 2 upgrades.\n\nWe killed it on Monday. I expected angry emails and got eleven. Nine of them were kind, and one person said they had been waiting for us to charge because they worried we'd go under.\n\nIf you're putting this off too, count your hours first 👋";
const n = (v: number) => v.toLocaleString("en-US");

/** The free character counter. Everything runs here, in the browser: the text is never sent. */
export function CounterTool() {
  const [text, setText] = useState(EXAMPLE);
  const [split, setSplit] = useState<Network>("x");
  const fits = useMemo(() => measurePost(text), [text]);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const cut = fits.filter((f) => f.parts);
  const thread = cut.find((f) => f.id === split) ?? cut[0];
  const chars = [...text.trim()].length;
  const fold = foldLinkedIn(text);

  return (
    <div className="ln-tool ln-panel">
      <div className="ln-write">
        <div className="ln-toolhead"><label htmlFor="counter-text">Your post</label><button type="button" onClick={() => setText("")}>Clear</button></div>
        <textarea id="counter-text" rows={11} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste or type your post" />
        <p className="ln-fine">{n(chars)} characters, {n(words)} {words === 1 ? "word" : "words"}. Stays in your browser.</p>
      </div>
      <div className="ln-result">
        <ul className="ln-fits">
          {fits.map((f) => (
            <li key={f.id} className={f.over ? "ln-over" : undefined}>
              <b>{f.name}</b><span>{n(f.used)} / {n(f.limit)}</span>
              <i aria-hidden="true"><i style={{ width: `${Math.min(100, (f.used / f.limit) * 100)}%` }} /></i>
              <small>{f.over ? `${n(f.over)} over. ` : ""}{f.note}</small>
            </li>
          ))}
        </ul>
      </div>
      {fold && (
        <div className="ln-wide">
          <h2>What LinkedIn shows first, on a phone</h2>
          <p className="ln-body">{fold.shown}…<span className="ln-cut">see more</span></p>
        </div>
      )}
      {thread?.parts && (
        <div className="ln-wide">
          <div className="ln-toolhead">
            <h2>As a thread of {thread.parts.length}</h2>
            {cut.length > 1 && <div className="ln-seg" role="group" aria-label="Split for">{cut.map((f) => <button key={f.id} type="button" aria-pressed={f.id === thread.id} onClick={() => setSplit(f.id)}>{f.name}</button>)}</div>}
          </div>
          <ol className="ln-parts">{thread.parts.map((part, i) => <Part key={`${i}-${part}`} text={part} n={i + 1} />)}</ol>
        </div>
      )}
    </div>
  );
}

function Part({ text, n: position }: { text: string; n: number }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard can be blocked; the text stays selectable.
    }
  };
  return <li><p className="ln-body">{text}</p><button type="button" onClick={copy} aria-label={`Copy post ${position}`}>{copied ? "Copied" : "Copy"}</button></li>;
}
