"use client";

import { useState } from "react";

import { checkSubject } from "./subject-rules";

const TRY = ["Quick question", "RE: Boost your sales NOW!!!", "Your Round Rock clinic page"];

/** Type a subject line and see what stands out. Nothing typed here leaves the page. */
export function SubjectChecker() {
  const [text, setText] = useState(TRY[0]!);
  const rules = checkSubject(text);
  const off = rules.filter((r) => !r.ok).length;
  const empty = !text.trim();

  return (
    <div className="ln-demo ln-checker">
      <div className="ln-checker-in">
        <label htmlFor="subject">Your subject line</label>
        <input id="subject" type="text" value={text} maxLength={120} autoComplete="off" onChange={(e) => setText(e.target.value)} placeholder="Your spring offer" />
        <div className="ln-checker-try">
          <span>Try</span>
          {TRY.map((t) => <button key={t} type="button" onClick={() => setText(t)}>{t}</button>)}
        </div>
        {/* How it looks in the list it has to be picked from. */}
        <div className="ln-row" aria-hidden="true">
          <i>S</i><b>Sam Reyes</b><span><strong>{empty ? "(no subject)" : text}</strong> Hi there, your site lists the new clinic in the footer, but</span><em>9:12</em>
        </div>
      </div>
      <div className="ln-checker-out" role="status">
        <p>{empty ? "Type one to check it" : off === 0 ? "Good to send" : `${off} ${off === 1 ? "thing" : "things"} to fix`}</p>
        {empty ? null : <ul>{rules.map((r) => <li key={r.id} data-off={!r.ok || undefined}>{r.say}</li>)}</ul>}
      </div>
    </div>
  );
}
