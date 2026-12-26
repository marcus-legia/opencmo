/**
 * The emails on the guide pages. Every business is made up. Blanks are in [square brackets], and a check
 * (`lib/guides.check.ts`) holds each email to what the pages tell the reader: short, one question, no link.
 */
export type Template = { id: string; name: string; when: string; blank: Mail; filled: Mail };
export type Mail = { subject: string; body: string };

export const TEMPLATES: { id: string; label: string; items: Template[] }[] = [
  {
    id: "web",
    label: "Websites",
    items: [
      {
        id: "missing-page",
        name: "The missing page",
        when: "They offer something, or work somewhere, that has no page of its own.",
        blank: { subject: "Your [service or location] page", body: "Hi [name],\n\nYour site mentions [service or location] on the [page], but it has no page of its own. Someone looking for it has nowhere to [book, call or ask for a price].\n\nI build websites for [type of business]. For you I'd start with that one page: [two things it would show].\n\nIs [service or location] something you want more of this year?" },
        filled: { subject: "Your Pflugerville location", body: "Hi Dana,\n\nYour site mentions the Pflugerville garage in the footer, but it has no page of its own. Someone looking for it has nowhere to see the hours or book a slot.\n\nI build websites for garages. For you I'd start with that one page: opening hours, a map, and booking for that location only.\n\nIs Pflugerville something you want more of this year?" },
      },
      {
        id: "phone-test",
        name: "The phone test",
        when: "You tried to book or ask for a quote on your phone, and got stuck.",
        blank: { subject: "Booking on your site", body: "Hi [name],\n\nI tried to [book or ask for a quote] on your site from my phone. I got as far as [where you got stuck].\n\nI build websites for [type of business]. This is usually a small fix: [the fix, in one line].\n\nDo most of your customers call instead?" },
        filled: { subject: "Booking on your site", body: "Hi there,\n\nI tried to book a cut on your site from my phone. I got as far as the calendar, where the times run off the side of the screen.\n\nI build websites for salons. This is usually a small fix: a list of free times instead of a full month.\n\nDo most of your customers call instead?" },
      },
      {
        id: "old-gallery",
        name: "Good work, hidden",
        when: "Their work is better than the way the site shows it.",
        blank: { subject: "The [project] photos", body: "Hi [name],\n\nThe [project] is the best thing on your site, and it's [where it is hidden]. The first thing people see is [what they see instead].\n\nI build websites for [type of business]. I'd put [project] at the top, with [the detail buyers want] next to it.\n\nWould you like to see a quick mock-up?" },
        filled: { subject: "The barn conversion photos", body: "Hi Tom,\n\nThe barn conversion is the best thing on your site, and it's on the third page of the gallery. The first thing people see is a stock photo of a hard hat.\n\nI build websites for builders. I'd put the barn at the top, with the budget range and how long it took next to it.\n\nWould you like to see a quick mock-up?" },
      },
    ],
  },
  {
    id: "ads",
    label: "Ads",
    items: [
      {
        id: "offer",
        name: "The offer nobody sees",
        when: "They have an offer worth paying to show, and it's hard to find.",
        blank: { subject: "Your [offer]", body: "Hi [name],\n\n[Offer] is a good reason to pick you, and it's only on [where it is].\n\nI run ads for [type of business]. I'd put a small budget behind that one offer, shown to people within [distance] of you, and send them to a page about nothing else.\n\nHow many new [customers, patients or jobs] could you take on this month?" },
        filled: { subject: "Your free first class", body: "Hi Priya,\n\nThe free first class is a good reason to pick you, and it's only on your FAQ page.\n\nI run ads for gyms. I'd put a small budget behind that one offer, shown to people within three miles of you, and send them to a page about nothing else.\n\nHow many new members could you take on this month?" },
      },
      {
        id: "opening",
        name: "The new location",
        when: "They have just opened somewhere, or are about to.",
        blank: { subject: "Your new [town] [shop, clinic or office]", body: "Hi [name],\n\nYour site says [town] is [open or opening on date]. New places take a while to fill, because nobody nearby is looking for them by name yet.\n\nI run local ads for [type of business]. For [town] I'd start with [the one service that fills first], shown only to people close enough to come in.\n\nIs [town] filling up the way you hoped?" },
        filled: { subject: "Your new Otley shop", body: "Hi there,\n\nYour site says the Otley shop is open. New places take a while to fill, because nobody nearby is looking for them by name yet.\n\nI run local ads for pet groomers. For Otley I'd start with puppy first visits, shown only to people close enough to come in.\n\nIs Otley filling up the way you hoped?" },
      },
      {
        id: "quiet-season",
        name: "The quiet season",
        when: "Their trade has a slow stretch, and it's a month or two away.",
        blank: { subject: "[Month] bookings", body: "Hi [name],\n\nYou do both [busy-season service] and [quiet-season service], but your site only talks about the first one.\n\nI run ads for [type of business]. The time to start on [quiet-season service] is a few weeks before [month], while people are still comparing.\n\nIs [month] usually quiet for you?" },
        filled: { subject: "March bookings", body: "Hi Luis,\n\nYou do both heating repair and air conditioning installs, but your site only talks about the first one.\n\nI run ads for heating and cooling companies. The time to start on installs is a few weeks before March, while people are still comparing.\n\nIs March usually quiet for you?" },
      },
    ],
  },
  {
    id: "seo",
    label: "SEO",
    items: [
      {
        id: "towns",
        name: "One page, many towns",
        when: "They list every town they serve on a single page.",
        blank: { subject: "Your [number] service areas", body: "Hi [name],\n\nYou cover [number] towns, and they share one page with a line each. Someone in [town] looking for [service] has very little to land on.\n\nI do SEO for [type of business]. I'd write a proper page for each town, with [something true only of that town], and start with the one you want more work in.\n\nWhich town would you pick first?" },
        filled: { subject: "Your eight service areas", body: "Hi Karen,\n\nYou cover eight towns, and they share one page with a line each. Someone in Golden looking for a drain repair has very little to land on.\n\nI do SEO for plumbers. I'd write a proper page for each town, with jobs you've done there, and start with the one you want more work in.\n\nWhich town would you pick first?" },
      },
      {
        id: "answers",
        name: "The answers in a PDF",
        when: "They wrote something useful, and it's in a file or a long list.",
        blank: { subject: "Your [guide or price list]", body: "Hi [name],\n\nYour [guide or price list] answers what people ask before they [call, book or buy]. It's a [PDF, image or long page], so few of them will find it.\n\nI do SEO for [type of business]. I'd turn it into pages, one question each, and keep your words as they are.\n\nWho on your team wrote it?" },
        filled: { subject: "Your dental implant guide", body: "Hi there,\n\nYour implant guide answers what people ask before they book. It's a 12-page PDF, so few of them will find it.\n\nI do SEO for dentists. I'd turn it into pages, one question each, and keep your words as they are.\n\nWho on your team wrote it?" },
      },
      {
        id: "best-service",
        name: "The service they bury",
        when: "The thing that sets them apart gets one sentence.",
        blank: { subject: "Your [service]", body: "Hi [name],\n\n[Service] gets one sentence on your services page. It's also the thing the [competitors] near you don't offer.\n\nI do SEO for [type of business]. I'd give it its own page: who it's for, what it costs, and what happens on the day.\n\nDo you want more of that work, or is that side full?" },
        filled: { subject: "Your sash window repairs", body: "Hi Martin,\n\nSash window repair gets one sentence on your services page. It's also the thing the big window companies near you don't offer.\n\nI do SEO for home trades. I'd give it its own page: who it's for, what it costs, and what happens on the day.\n\nDo you want more of that work, or is that side full?" },
      },
    ],
  },
];

/** Follow-ups by what happened last. `step` is where the first two sit in the plan. */
export const FOLLOW_UPS: { id: string; name: string; when: string; step?: 1 | 2; body: string }[] = [
  { id: "first", step: 1, name: "First follow-up", when: "Three days, no answer.", body: "Hi [name],\n\nOne thing I left out of my last email: [a second true detail from their site, or the first step you'd take].\n\nIs this worth a look, or is it not a priority right now?" },
  { id: "last", step: 2, name: "Last note", when: "A week after the first email, still no answer.", body: "Hi [name],\n\nThis is my last note about [the thing you wrote about]. If the timing's wrong, that's fine, and I won't write again.\n\nIf it comes up later, a reply to this email reaches me." },
  { id: "interested", name: "They asked for examples, then went quiet", when: "You answered three or four days ago.", body: "Hi [name],\n\nOf the examples I sent, [example] is the closest to what you'd need, because [reason].\n\nShall I put a price on that version for you?" },
  { id: "quote", name: "After a quote", when: "The price went out about a week ago.", body: "Hi [name],\n\nAny questions about the quote for [project]? If it's more than you planned to spend, I can split it and start with [first part] on its own.\n\nWould that be easier?" },
  { id: "call", name: "After a call", when: "You spoke, and it's your turn or theirs.", body: "Hi [name],\n\nYou said on the call that [their problem, in their words]. I've written down what I'd do first: [one line].\n\nDoes that match what you had in mind?" },
  { id: "not-now", name: "They said “not now”", when: "On the date they gave you, or a month or two later.", body: "Hi [name],\n\nIn [month] you asked me to try again in [month]. Since then I see you've [what changed on their site, if anything].\n\nIs now a better time to talk about [the thing you wrote about]?" },
];

export const SUBJECTS: { name: string; when: string; lines: string[] }[] = [
  { name: "About a page on their site", when: "The safest kind. It says what the email is about, and only they could get it.", lines: ["Your Round Rock clinic page", "The quote form on your site", "Your eight service areas", "The estate planning PDF", "Your kitchen gallery", "Booking on your site"] },
  { name: "About something new", when: "For a new location, an offer or a service they've just added.", lines: ["Your new Otley shop", "Your spring laser offer", "The second clinic", "Saturday appointments", "Your new heat pump service", "Your free first class"] },
  { name: "About their place or season", when: "Local, and useful when you write to one trade in one town.", lines: ["Roof repairs in Round Rock", "March bookings", "Leeds clinics and online booking", "Before the summer rush", "Weddings at the barn", "Dog grooming in Otley"] },
  { name: "As a question", when: "Only when the email asks the same thing. The studies below disagree on these.", lines: ["Who updates your website?", "More dry eye patients?", "Is the Tuesday class full?", "Do people book by phone?", "Taking on new patients?", "Which town comes first?"] },
];
