"use client";

import { useState } from "react";

import { Blanks } from "./Blanks";
import { CopyButton } from "./CopyButton";
import { TEMPLATES } from "./emails";

/**
 * The nine templates: what the agency sells, then blank or filled in. Every template is in the page's HTML from the
 * start (the ones not chosen are `hidden`), so a search engine and a reader without scripts get them all.
 */
export function TemplatePicker() {
  const [offer, setOffer] = useState(TEMPLATES[0]!.id);
  const [filled, setFilled] = useState(false);

  return (
    <>
      <div className="ln-tools">
        <div className="ln-seg" role="group" aria-label="What your agency sells">
          {TEMPLATES.map((t) => <button key={t.id} type="button" aria-pressed={t.id === offer} onClick={() => setOffer(t.id)}>{t.label}</button>)}
        </div>
        <div className="ln-seg" role="group" aria-label="Which version">
          <button type="button" aria-pressed={!filled} onClick={() => setFilled(false)}>Blank</button>
          <button type="button" aria-pressed={filled} onClick={() => setFilled(true)}>Filled in</button>
        </div>
      </div>
      {TEMPLATES.map((group) => (
        <div key={group.id} hidden={group.id !== offer}>
          <h3 className="ln-sr">Cold email templates for agencies that sell {group.label === "SEO" ? "SEO" : group.label.toLowerCase()}</h3>
          <ol className="ln-mails">
            {group.items.map((t) => {
              const mail = filled ? t.filled : t.blank;
              return (
                <li key={t.id}>
                  <div className="ln-mail-why">
                    <h4>{t.name}</h4>
                    <p>{t.when}</p>
                    <CopyButton text={`${mail.subject}\n\n${mail.body}`} label="Copy this email" what={t.name} />
                  </div>
                  <article className="ln-letterhead" aria-label={`${t.name}, ${filled ? "filled in" : "blank"}`}>
                    <p className="ln-demo-subject"><Blanks text={mail.subject} /></p>
                    <p className="ln-demo-text"><Blanks text={mail.body} /></p>
                  </article>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
    </>
  );
}
