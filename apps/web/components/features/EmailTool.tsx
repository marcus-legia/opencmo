"use client";

import { useMemo, useState } from "react";

import { checkColdEmail, type Finding } from "@/lib/tools/cold-email";

const SUBJECT = "Quick intro";
const BODY = "Hi {{first_name}},\n\nI hope this email finds you well. My name is Maya and I'm the founder of Pipewise. We are a seamless onboarding platform and our customers love us.\n\nWe help SaaS teams onboard faster. I'd love to show you what we built: https://pipewise.example";
const LEVEL: Record<Finding["level"], string> = { fix: "Fix", look: "Look at", ok: "Good" };

/** The free cold email checker. Everything runs here, in the browser: the email is never sent. */
export function EmailTool() {
  const [subject, setSubject] = useState(SUBJECT);
  const [body, setBody] = useState(BODY);
  const findings = useMemo(() => checkColdEmail({ subject, body }), [subject, body]);
  const open = findings.filter((f) => f.level !== "ok").length;

  return (
    <div className="ln-tool ln-panel">
      <div className="ln-write">
        <div className="ln-toolhead"><label htmlFor="email-subject">Subject</label><button type="button" onClick={() => { setSubject(""); setBody(""); }}>Clear</button></div>
        <input id="email-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="What the email is about" />
        <label htmlFor="email-body">Email</label>
        <textarea id="email-body" rows={12} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Paste your cold email" />
        <p className="ln-fine">Stays in your browser. We start you off with a bad one.</p>
      </div>
      <div className="ln-result">
        <p className="ln-count" role="status">{findings.length === 0 ? "Paste an email to check it" : open === 0 ? "Nothing to fix here" : `${open} ${open === 1 ? "thing" : "things"} to look at`}</p>
        <ul className="ln-finds">
          {findings.map((f) => <li key={f.id} className={`ln-${f.level}`}><em>{LEVEL[f.level]}</em><div><b>{f.title}</b><p>{f.detail}</p></div></li>)}
        </ul>
      </div>
    </div>
  );
}
