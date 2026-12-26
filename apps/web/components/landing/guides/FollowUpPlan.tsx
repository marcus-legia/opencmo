"use client";

import { useState } from "react";

import { Blanks } from "./Blanks";
import { CopyButton } from "./CopyButton";
import { FOLLOW_UPS } from "./emails";
import { DAYS, followUpDay } from "./follow-up-days";

/** Pick the day the first email went out; the two follow-ups land on theirs. */
export function FollowUpPlan({ days }: { days: readonly [number, number] }) {
  const [sentOn, setSentOn] = useState(2);
  const steps = [1, 2].map((step) => ({ ...FOLLOW_UPS.find((f) => f.step === step)!, on: followUpDay(sentOn, days[step - 1]!) }));

  return (
    <div className="ln-demo ln-plan">
      <div className="ln-demo-bar">
        <span id="plan-day">I sent the first email on a</span>
        <div className="ln-seg" role="group" aria-labelledby="plan-day">
          {[1, 2, 3, 4, 5].map((d) => <button key={d} type="button" aria-label={DAYS[d]} aria-pressed={d === sentOn} onClick={() => setSentOn(d)}>{DAYS[d]!.slice(0, 3)}</button>)}
        </div>
      </div>
      <ol>
        {steps.map((s) => (
          <li key={s.id}>
            <p className="ln-plan-day" aria-live="polite"><b>{s.on.day}</b><span>{s.on.after} days after your first email</span></p>
            <div>
              <h3>{s.name}</h3>
              <p className="ln-demo-text"><Blanks text={s.body} /></p>
              <CopyButton text={s.body} label="Copy" what={s.name} />
            </div>
          </li>
        ))}
        <li>
          <p className="ln-plan-day"><b>Stop</b><span>unless they write back</span></p>
          <div><p className="ln-demo-text">Send both as replies in the same thread, so your first email sits right under them. After the last note, leave them alone.</p></div>
        </li>
      </ol>
    </div>
  );
}
