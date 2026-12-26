/**
 * The example inbox: what the Email agent hands a small agency in the morning, by what the agency sells.
 * Every business is made up and every address is on the reserved `.example` domain. The emails keep the agent's own
 * rules (`lib/cmo/jobs/outreach-draft.ts`): open with one true thing from their website, say what the agency does for a
 * business like theirs, end with one easy question, and never say how the business was found.
 */
export type DemoLead = { id: string; name: string; to: string; what: string; why: string; subject: string; body: string };
export type DemoOffer = { id: string; label: string; from: { name: string; agency: string; address: string }; leads: DemoLead[] };

export const DEMO: DemoOffer[] = [
  {
    id: "web",
    label: "Websites",
    from: { name: "Sam Reyes", agency: "Reyes Web Studio", address: "PO Box 12, Austin, TX 78701" },
    leads: [
      {
        id: "harbor", name: "Harbor Family Dental", to: "hello@harborfamily.example",
        what: "Family dentist with two clinics in Round Rock.",
        why: "Their second clinic has no page of its own, and booking is by phone only.",
        subject: "Your Round Rock clinic page",
        body: "Hi there,\n\nYour site lists the new Round Rock clinic in the footer, but it has no page of its own, so there's no map, no hours and no way to book there without calling.\n\nI build websites for dental clinics. For a practice with two locations that means a page for each one, with online booking on both.\n\nWould it help if I sketched what the Round Rock page could look like?",
      },
      {
        id: "cedar", name: "Cedar & Sons Roofing", to: "office@cedarsons.example",
        what: "Roof repair and replacement around Austin since 1998.",
        why: "Their gallery stops in 2021, and the quote form asks for eleven fields.",
        subject: "The quote form on your site",
        body: "Hi there,\n\nYour quote form asks for eleven things before someone with a leaking roof can press submit. The gallery next to it also stops in 2021.\n\nI build websites for roofers. The usual fix is a short form that works on a phone, and recent jobs right beside it.\n\nDo most of your quote requests come through the site today, or by phone?",
      },
      {
        id: "juniper", name: "Juniper Physio", to: "team@juniperphysio.example",
        what: "Sports physiotherapy clinic with four therapists.",
        why: "Four therapists are listed by first name only, with no profile to read.",
        subject: "Your therapists' profiles",
        body: "Hi there,\n\nYour team page names four therapists, but a runner with a bad knee can't tell which one to pick.\n\nI build websites for clinics like yours. I'd start with a short profile for each therapist: what they treat, and a button to book them.\n\nIs choosing a therapist something patients ask about at the front desk?",
      },
    ],
  },
  {
    id: "ads",
    label: "Ads",
    from: { name: "Priya Shah", agency: "Northline Ads", address: "Unit 4, 20 Mill Street, Leeds LS9 8AG" },
    leads: [
      {
        id: "bright", name: "Brightwell Aesthetics Ltd", to: "info@brightwell.example",
        what: "Skin clinic in Leeds offering laser and facials.",
        why: "Their spring offer sends people to the home page, where it isn't mentioned.",
        subject: "Your spring laser offer",
        body: "Hi there,\n\nYour spring laser offer has its own banner, but it links to the home page, and the offer isn't on it.\n\nI run ads for clinics. Before spending more, I'd give the offer one page with the price, the dates and a booking button.\n\nShall I send you a rough version of that page?",
      },
      {
        id: "oak", name: "Oakline Kitchens Ltd", to: "hello@oakline.example",
        what: "Fitted kitchens, with a showroom in Harrogate.",
        why: "They push free design visits, and only by contact form.",
        subject: "Free design visits",
        body: "Hi there,\n\nThe free design visit is the best thing on your site, and it sits behind a general contact form.\n\nI run ads for home improvement companies. A design visit is an easy thing to advertise, as long as people can pick a day themselves.\n\nHow many visits could your team handle in a normal week?",
      },
      {
        id: "paws", name: "Paws & Co Grooming Ltd", to: "bookings@pawsandco.example",
        what: "Dog grooming with three shops in West Yorkshire.",
        why: "They announce a third shop in Otley, but the booking page only offers the other two.",
        subject: "Your Otley shop",
        body: "Hi there,\n\nYour home page announces the new Otley shop, but the booking page still offers only the other two.\n\nI run local ads for shops like yours. Once Otley can be booked, I'd put a small budget behind that shop alone, for people a few miles around it.\n\nIs filling Otley the priority right now?",
      },
    ],
  },
  {
    id: "seo",
    label: "SEO",
    from: { name: "Dan Whitlock", agency: "Whitlock Search", address: "PO Box 88, Denver, CO 80202" },
    leads: [
      {
        id: "summit", name: "Summit HVAC", to: "service@summithvac.example",
        what: "Heating and cooling repair across six Denver suburbs.",
        why: "Six suburbs share one page, so each town gets a single line.",
        subject: "Your six service areas",
        body: "Hi there,\n\nYou cover six suburbs, and all six share one page with a line each. Someone in Arvada looking for furnace repair has nothing there to land on.\n\nI do SEO for home service companies. I'd write a proper page for each town, starting with the one you want more work in.\n\nWhich of the six would you pick first?",
      },
      {
        id: "lumen", name: "Lumen Eye Care", to: "frontdesk@lumeneyes.example",
        what: "Independent optometrist, with a dry eye clinic.",
        why: "The dry eye clinic is one sentence on their services page.",
        subject: "Your dry eye clinic",
        body: "Hi there,\n\nYour dry eye clinic gets one sentence on the services page. It's also the thing that sets you apart from the chains nearby.\n\nI do SEO for independent practices. I'd give the clinic its own page that answers what patients ask before they book.\n\nWould you like more dry eye patients, or is that side full?",
      },
      {
        id: "stone", name: "Stonebridge Law", to: "contact@stonebridge.example",
        what: "Two-lawyer firm for wills and estates.",
        why: "Good answers to common questions, all inside one long PDF.",
        subject: "The estate planning PDF",
        body: "Hi there,\n\nYour estate planning guide answers the questions people ask before they call a lawyer. It's a 14-page PDF, so few of them will find it.\n\nI do SEO for small law firms. I'd turn that guide into pages on your site, one question each, with your words kept as they are.\n\nWho on your team wrote it?",
      },
    ],
  },
];
