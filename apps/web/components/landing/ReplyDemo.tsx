"use client";

import { useRef, useState } from "react";

import { type Step, usePilot } from "./Pilot";

/** An example of the Replies tab: each answer, what the agency can do with it, and where it then stands. */
type Reply = { id: string; who: string; said: string; now: string; draft?: string; note?: string; act: { label: string; then: string; tone: string }[] };
const REPLIES: Reply[] = [
  { id: "harbor", who: "Harbor Family Dental", said: "Can you send two examples?", now: "Reply drafted", draft: "Sure. Here are two clinic sites with a page for each location. Shall I sketch what yours could look like?", act: [{ label: "Send reply", then: "Answered", tone: "ln-hot" }] },
  { id: "summit", who: "Summit HVAC", said: "Busy season. Try me in the spring.", now: "Not now", note: "When should they come back to the top of your list?", act: [{ label: "In 1 month", then: "Back in 1 month", tone: "ln-hot" }, { label: "In 3 months", then: "Back in 3 months", tone: "ln-hot" }] },
  { id: "oakline", who: "Oakline Kitchens", said: "Signed. When do we start?", now: "Reply drafted", draft: "Great news. I can start on Monday. I’ll send the first questions tomorrow morning.", act: [{ label: "Won", then: "Won", tone: "ln-won" }] },
  { id: "stonebridge", who: "Stonebridge Law", said: "No thanks.", now: "Left alone", note: "They said no, so they won’t be written to again. There is nothing for you to do.", act: [] },
];

const TOUR: Step[] = [
  { on: "[data-act]", rest: 1500 },
  { on: '[data-reply="summit"]', rest: 1200 },
  { on: "[data-act]:nth-of-type(2)", rest: 1500 },
  { on: '[data-reply="oakline"]', rest: 1200 },
  { on: "[data-act]", rest: 1500 },
];

export function ReplyDemo() {
  const [openId, setOpenId] = useState(REPLIES[0]!.id);
  const [done, setDone] = useState<Record<string, Reply["act"][number]>>({});
  const open = REPLIES.find((r) => r.id === openId)!;
  const root = useRef<HTMLDivElement>(null);
  const pilot = usePilot(root, TOUR, () => { setDone({}); setOpenId(REPLIES[0]!.id); });

  return (
    <div className="ln-inbox" ref={root}>
      {pilot.cursor}
      <ul>
        {REPLIES.map((r) => (
          <li key={r.id}>
            <button type="button" data-reply={r.id} aria-pressed={r.id === openId} onClick={() => setOpenId(r.id)}>
              <b>{r.who}</b><span>{r.said}</span><em className={done[r.id]?.tone}>{done[r.id]?.then ?? r.now}</em>
            </button>
          </li>
        ))}
      </ul>
      <div className="ln-answer" key={open.id}>
        <p>{open.draft ? <><b>Your reply, drafted</b>{open.draft}</> : <><b>{open.who}</b>{open.note}</>}</p>
        <div>
          {open.act.map((a) => (
            <button key={a.label} type="button" data-act="" className="ln-btn" aria-pressed={done[open.id]?.label === a.label} onClick={() => setDone((d) => ({ ...d, [open.id]: a }))}>{a.label}</button>
          ))}
          {pilot.control}
        </div>
      </div>
    </div>
  );
}
