"use client";

import { useState } from "react";

import { DEMO } from "./demo-data";

/**
 * The example inbox, for the visitor to try: pick what the agency sells, open a business, read the email,
 * press Send. Nothing leaves the page. It shows the same card as the app's Drafts tab (what they do, why them, the email).
 */
export function InboxDemo() {
  const [offerId, setOfferId] = useState(DEMO[0]!.id);
  const offer = DEMO.find((o) => o.id === offerId)!;
  const [leadId, setLeadId] = useState(offer.leads[0]!.id);
  const lead = offer.leads.find((l) => l.id === leadId) ?? offer.leads[0]!;
  const [sent, setSent] = useState<string[]>([]);
  const isSent = sent.includes(lead.id);

  return (
    <div className="ln-demo">
      <div className="ln-demo-bar">
        <span id="demo-offer">My agency sells</span>
        <div className="ln-seg" role="group" aria-labelledby="demo-offer">
          {DEMO.map((o) => (
            <button key={o.id} type="button" aria-pressed={o.id === offer.id} onClick={() => { setOfferId(o.id); setLeadId(o.leads[0]!.id); }}>{o.label}</button>
          ))}
        </div>
      </div>
      <div className="ln-demo-body">
        <div className="ln-demo-list">
          <p>Ready this morning</p>
          <ul>
            {offer.leads.map((l) => (
              <li key={l.id}>
                <button type="button" aria-pressed={l.id === lead.id} onClick={() => setLeadId(l.id)}>
                  <b>{l.name}</b>
                  <span>{sent.includes(l.id) ? "Sent" : "Email written"}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <article className="ln-demo-card" key={lead.id} aria-label={lead.name}>
          <h3>{lead.name}</h3>
          <dl>
            <div><dt>What they do</dt><dd>{lead.what}</dd></div>
            <div><dt>Why them</dt><dd>{lead.why}</dd></div>
          </dl>
          <p className="ln-demo-to">To <b>{lead.to}</b><em>Checked</em></p>
          <p className="ln-demo-subject">{lead.subject}</p>
          <p className="ln-demo-text">{lead.body}</p>
          <p className="ln-demo-sign">{`${offer.from.name}, ${offer.from.agency}\n${offer.from.address}\nIf this isn't relevant, just reply "no" and I won't write again.`}</p>
          <div className="ln-demo-act">
            <button type="button" className="ln-btn ln-brand" disabled={isSent} onClick={() => setSent((ids) => [...ids, lead.id])}>{isSent ? "Sent" : "Send"}</button>
            <span role="status">{isSent ? "In the app, this leaves from your own Gmail. Here, nothing was sent." : "Nothing goes out until you press it."}</span>
          </div>
        </article>
      </div>
    </div>
  );
}
