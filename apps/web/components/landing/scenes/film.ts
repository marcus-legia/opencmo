import { CHAPTERS } from "../film-chapters";
import { gsap } from "../motion";
import { box, make, robot, Stage } from "./kit";

/**
 * The film under the headline: Ferreto reads an agency's website, finds businesses in a small town, writes to one, the
 * agency presses Send, and the answers come back. One GSAP timeline, so its bar can jump to any chapter; everything a
 * tween cannot carry (typed letters, labels, the bar) is worked out from the film's time in `draw`.
 *
 * The town (CSS 3D boxes) and the desk (the windows in front of it) are two layers with one perspective each. How a
 * business is found is never shown or named (owner, 2026-12-22): the town only lights up.
 */

/** The width the film is drawn for; a narrower stage scales it down. Below `WIDE` it uses the phone's framing. */
const DESIGN = 1160;
const PHONE = 400;
const WIDE = 700;

type Shop = { x: number; y: number; w: number; h: number; name: string; why: string; sign: string; color: string };
/** Made up. The same businesses as the inbox further down the page. */
const SHOPS: Shop[] = [
  { x: -175, y: 95, w: 128, h: 84, name: "Harbor Family Dental", why: "No page for their new clinic", sign: "DENTAL", color: "#2f8f83" },
  { x: 215, y: 100, w: 134, h: 74, name: "Cedar & Sons Roofing", why: "Eleven fields to get a quote", sign: "ROOFING", color: "#ef4a1a" },
  { x: -395, y: -95, w: 120, h: 92, name: "Juniper Physio", why: "No therapist profiles", sign: "PHYSIO", color: "#7b4bb3" },
  { x: 385, y: -110, w: 126, h: 88, name: "Summit HVAC", why: "Six towns share one page", sign: "HEATING", color: "#d08a1d" },
  { x: 45, y: -265, w: 124, h: 118, name: "Lumen Eye Care", why: "Dry eye clinic in one sentence", sign: "EYES", color: "#2557d6" },
];
/** The rest of the town: x, y, width, depth, height. */
const HOUSES: [number, number, number, number, number][] = [
  [-560, 95, 96, 80, 66], [-430, 100, 88, 84, 118], [-310, 90, 78, 80, 58], [-45, 262, 104, 74, 52], [92, 262, 88, 74, 80],
  [355, 95, 92, 82, 128], [475, 100, 96, 80, 62], [580, 90, 78, 82, 92], [-545, -100, 104, 84, 134], [-270, -105, 84, 82, 72],
  [265, -105, 82, 82, 146], [505, -110, 92, 84, 60], [600, -100, 70, 80, 110], [-540, -270, 100, 80, 82], [-410, -270, 92, 82, 160],
  [-290, -265, 86, 80, 96], [-150, -270, 100, 80, 176], [190, -270, 90, 80, 86], [310, -265, 96, 80, 190], [440, -270, 90, 80, 120],
  [560, -265, 92, 80, 78], [-430, 265, 100, 76, 60], [-310, 262, 84, 76, 88], [-190, 265, 92, 74, 56], [235, 265, 100, 76, 58], [370, 262, 92, 74, 92], [500, 265, 96, 74, 54],
];
const TREES: [number, number][] = [[-85, 60], [70, 60], [-85, -65], [85, -65], [-60, 118], [112, 118], [-490, 160], [300, 160], [-240, 185], [430, 185], [-330, -170], [130, -170], [505, -185], [-480, -190], [-600, 190], [610, 185]];
const ROOFS = ["#3d4877", "#36406c", "#45507f", "#323b64"];

const EMAIL = "Hi there,\n\nYour site lists the new Round Rock clinic in the footer, but it has no page of its own, so there's no way to book there without calling.\n\nI build websites for dental clinics. Would it help if I sketched what that page could look like?";

/** Seconds. Each chapter starts where the last one ends. */
const [READ, FIND, WHY, WRITE, SEND, KEEP] = CHAPTERS.map((c) => c.at) as [number, number, number, number, number, number];
const END = 37;
const TYPED = { from: WRITE + 0.9, to: WRITE + 6.4 };
const CLICK = SEND + 1.3;
const LAND = SEND + 3.5;

type Cam = { x: number; y: number; z: number; yaw: number; tilt: number; zoom: number };
/** Something flat in the town that always faces the camera: a name tag, an answer, the envelope. */
type Sign = { el: HTMLElement; x: number; y: number; z: number; size: number };

export function mount(root: HTMLElement): () => void {
  const s = new Stage(root);
  const bar = [...root.querySelectorAll<HTMLButtonElement>("[data-chapter]")];

  const sky = make(s.stage, "ln-layer3d");
  const town = make(sky, "ln-town");
  // The same place as the town, drawn after it: a name is never cut by the building in front of it.
  const air = make(sky, "ln-town");
  const veil = make(s.stage, "ln-veil");
  const front = make(s.stage, "ln-layer3d");
  const desk = make(front, "ln-desk");

  // ------------------------------------------------------------------ the town
  make(town, "ln-ground", "", '<i class="ln-road ln-h" style="top:432px"></i><i class="ln-road ln-h" style="top:612px"></i><i class="ln-road ln-h" style="top:255px"></i><i class="ln-road ln-v" style="left:592px"></i><i class="ln-park"></i>');
  const beam = make(town, "ln-sweep");
  const rings = [0, 1].map(() => make(town, "ln-ring"));
  /** The front row, which ducks when the camera comes down to the street behind it. */
  const row: HTMLElement[] = [];
  HOUSES.forEach(([x, y, w, d, h], i) => {
    const at = make(town, "ln-at", `transform:translate3d(${x}px,${y}px,0) scaleZ(var(--up, 1))`);
    if (y > 200) row.push(at);
    const b = box(at, w, d, h, ROOFS[i % ROOFS.length]!, 3);
    b.el.classList.add("ln-house");
    b.el.style.setProperty("--shift", `${(i * 7) % 24}px`);
  });
  for (const [x, y] of TREES) box(box(make(town, "ln-at", `transform:translate3d(${x}px,${y}px,0)`), 5, 5, 12, "#5b4a45").el, 22, 22, 26, "#2f6b5a", 9).el.style.transform = "translateZ(10px)";
  const signs: Sign[] = [];
  const sign = (cls: string, x: number, y: number, z: number, html: string): Sign => {
    const it = { el: make(air, `ln-sign ${cls}`, "", html), x, y, z, size: 0 };
    signs.push(it);
    return it;
  };
  const shops = SHOPS.map((shop) => {
    const at = make(town, "ln-at", `transform:translate3d(${shop.x}px,${shop.y}px,0)`);
    const glow = make(at, "ln-glow", `--a:${shop.color}`);
    const b = box(at, shop.w, 84, shop.h, "#3d4877", 4);
    b.el.classList.add("ln-shop");
    b.el.style.setProperty("--a", shop.color);
    make(b.front, "ln-shopfront", "", `<b>${shop.sign}</b><i></i>`);
    return { ...shop, el: b.el, glow, tag: sign("ln-tag", shop.x, shop.y, shop.h + 16, `<i style="--a:${shop.color}"></i><span><b>${shop.name}</b>${shop.why}</span>`) };
  });
  const [dental, , , hvac, eyes] = shops as [typeof shops[number], typeof shops[number], typeof shops[number], typeof shops[number], typeof shops[number]];
  const post = make(town, "ln-at", "transform:translate3d(0,0,0)");
  box(post, 62, 62, 40, "#ef4a1a", 8);
  const bot = robot(make(post, "ln-at", "transform:translateZ(40px)"));
  const letter = sign("ln-letter", 0, 0, 0, '<svg><use href="#ln-i-mail"/></svg>');
  const sentTag = sign("ln-chip ln-good", dental.x, dental.y, dental.h + 18, "Delivered");
  const answers = [
    sign("ln-bubble", dental.x, dental.y, dental.h + 18, "<b>Harbor Family Dental</b>Can you send two examples?"),
    sign("ln-bubble", hvac.x, hvac.y, hvac.h + 18, "<b>Summit HVAC</b>Busy season. Try me in the spring."),
    sign("ln-bubble", eyes.x, eyes.y, eyes.h + 18, "<b>Lumen Eye Care</b>Yes please, send it over."),
  ];
  const back = sign("ln-chip", hvac.x, hvac.y, hvac.h + 104, "Back on March 24");

  // ------------------------------------------------------------------ the desk
  const site = make(desk, "ln-win ln-site", "", '<p class="ln-url"><i></i><i></i><i></i><span>reyeswebstudio.example</span></p><p class="ln-h">Websites for clinics<br>and home trades</p><p class="ln-p">Designed, built and looked after every month. Based in Austin, Texas.</p><ul><li></li><li></li><li></li></ul>');
  const scan = make(site, "ln-scan");
  const facts = ["Sells websites, monthly", "To clinics and trades", "Around Austin, Texas"].map((text, i) => make(site, `ln-fact ln-fact${i}`, "", text));
  const card = make(desk, "ln-win ln-lead", "", `<p class="ln-h">${dental.name}</p><p class="ln-dim">What they do</p><p>Family dentist with two clinics in Round Rock.</p><p class="ln-dim">Why them</p><p>Their second clinic has no page of its own, and booking is by phone only.</p>`);
  const mail = make(desk, "ln-win ln-mail", "", '<p class="ln-to">To <b>hello@harborfamily.example</b><em>Checked</em></p><p class="ln-to">Subject <b>Your Round Rock clinic page</b></p><p class="ln-words"></p><p class="ln-foot"><span class="ln-sendit">Send</span><span class="ln-dim">From your own Gmail</span></p>');
  const words = mail.querySelector<HTMLElement>(".ln-words")!;
  const send = mail.querySelector<HTMLElement>(".ln-sendit")!;
  const cursor = make(mail, "ln-cursor", "", '<svg viewBox="0 0 24 24"><path d="M5 2l14 11-6.5 1.2L16 21l-3 1.4-3.4-7L5 19z"/></svg>');

  const cam: Cam = { x: 0, y: 0, z: 0, yaw: 0, tilt: 60, zoom: 1 };
  const lean = { x: 0, y: 0 };
  let wide = true;
  let film: gsap.core.Timeline;

  /** Puts the camera and everything that follows the film's time where they belong. */
  const draw = () => {
    const t = film.time();
    const yaw = cam.yaw + lean.x * 4;
    const tilt = cam.tilt - lean.y * 3;
    town.style.transform = air.style.transform = `scale3d(${cam.zoom},${cam.zoom},${cam.zoom}) rotateX(${tilt}deg) rotateZ(${yaw}deg) translate3d(${-cam.x}px,${-cam.y}px,${-cam.z}px)`;
    // A tag keeps its size on screen however close the camera is, so its words stay readable.
    const tagScale = (wide ? 1 : 0.88) / cam.zoom;
    for (const it of signs) {
      it.el.style.visibility = it.size > 0.01 ? "visible" : "hidden";
      it.el.style.transform = `translate3d(${it.x}px,${it.y}px,${it.z}px) rotateZ(${-yaw}deg) rotateX(${-tilt}deg) scale(${it.size * tagScale})`;
    }
    desk.style.transform = `rotateY(${lean.x * 5}deg) rotateX(${-lean.y * 4}deg)`;
    const typed = gsap.utils.clamp(0, 1, (t - TYPED.from) / (TYPED.to - TYPED.from));
    const text = EMAIL.slice(0, Math.round(typed * EMAIL.length));
    if (words.textContent !== text) words.textContent = text;
    const sent = t >= CLICK + 0.1 ? "Sent" : "Send";
    if (send.textContent !== sent) send.textContent = sent;
    bar.forEach((button, i) => {
      const from = CHAPTERS[i]!.at;
      const to = CHAPTERS[i + 1]?.at ?? END;
      button.style.setProperty("--done", String(gsap.utils.clamp(0, 1, (t - from) / (to - from))));
      if (t >= from && t < to) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
  };

  const build = (): gsap.core.Timeline => {
    const phone = !wide;
    const tl = gsap.timeline({ repeat: -1, paused: true, onUpdate: () => draw(), defaults: { ease: "power3.inOut" } });
    const shot = (to: Partial<Cam>, at: number, duration: number, ease = "power2.inOut") => tl.to(cam, { ...to, duration, ease }, at);
    const pop = (it: Sign, at: number, size = 1) => tl.fromTo(it, { size: 0 }, { size, duration: 0.55, ease: "back.out(1.8)", immediateRender: false }, at);
    const hide = (it: Sign | Sign[], at: number) => tl.to(it, { size: 0, duration: 0.3, ease: "power2.in" }, at);

    Object.assign(cam, { x: 0, y: phone ? -120 : -40, z: 0, yaw: -24, tilt: 66, zoom: phone ? 0.62 : 1.02 });
    for (const it of signs) it.size = 0;
    // A phone shows the middle of the town: the names nearest its edges move in with it.
    dental.tag.x = dental.x + (phone ? 92 : 0);
    dental.tag.z = dental.h + (phone ? 40 : 16);
    answers[0]!.x = dental.x + (phone ? 72 : 0);
    answers[1]!.x = back.x = hvac.x - (phone ? 120 : 0);
    back.z = hvac.h + (phone ? 172 : 104);

    // 1. Read: the agency's own site, with the town asleep behind it.
    tl.set(veil, { opacity: 0.55 }, 0)
      .set([card, mail], { autoAlpha: 0 }, 0)
      .set(shops.map((x) => x.el), { "--lit": 0 }, 0)
      .set(shops.map((x) => x.glow), { opacity: 0 }, 0)
      .set([beam, ...rings], { opacity: 0 }, 0)
      .fromTo(site, { autoAlpha: 0, x: 0, y: 260, z: -420, rotationX: 38, rotationY: -30 }, { autoAlpha: 1, y: 0, z: 0, rotationX: 8, rotationY: -17, duration: 1.3, ease: "power3.out" }, 0.1)
      .to(site, { rotationY: 12, rotationX: 3, duration: 4.2, ease: "sine.inOut" }, 1.2)
      .fromTo(scan, { y: 0, opacity: 0 }, { y: phone ? 250 : 330, opacity: 1, duration: 1.9, ease: "sine.inOut" }, 1.1)
      .to(scan, { opacity: 0, duration: 0.25 }, 2.95);
    facts.forEach((fact, i) => tl.fromTo(fact, { autoAlpha: 0, z: 0, scale: 0.7 }, { autoAlpha: 1, z: 80 + i * 26, scale: 1, duration: 0.6, ease: "back.out(1.7)" }, 1.6 + i * 0.55));
    shot({ yaw: -14 }, 0, FIND, "none");

    // 2. Find: the site falls back into the town, the light goes round, and the ones that fit switch on.
    tl.to(site, { z: -900, y: 130, rotationX: 64, autoAlpha: 0, duration: 0.95, ease: "power2.in" }, FIND - 0.35)
      .to(veil, { opacity: 0, duration: 0.8 }, FIND)
      .to(beam, { opacity: 1, duration: 0.5 }, FIND + 0.35)
      .fromTo(beam, { rotation: -60 }, { rotation: 660, duration: 5.2, ease: "none" }, FIND + 0.35)
      .to(bot.head, { rotationZ: 22, duration: 1.2, repeat: 3, yoyo: true, ease: "sine.inOut" }, FIND + 0.4);
    rings.forEach((ring, i) => tl.fromTo(ring, { scale: 0.1, opacity: 0.8 }, { scale: 1, opacity: 0, duration: 2.6, ease: "power1.out", immediateRender: false }, FIND + 0.5 + i * 1.5));
    shot({ yaw: 20, tilt: 57, x: phone ? 15 : 0, y: phone ? -120 : -45, zoom: phone ? 0.56 : 0.94 }, FIND, WHY - FIND, "sine.inOut");
    [0, 4, 1, 3, 2].forEach((k, i) => {
      const shop = shops[k]!;
      const at = FIND + 1.1 + i * 0.75;
      tl.to(shop.el, { "--lit": 1, duration: 0.45, ease: "power2.out" }, at).to(shop.glow, { opacity: 1, duration: 0.45 }, at);
      // A phone has room for three names.
      if (wide || k === 0 || k === 1 || k === 4) pop(shop.tag, at + 0.1);
    });

    // 3. Why: down to street level, beside one of them.
    hide(shops.map((x) => x.tag), WHY - 0.1);
    shot(phone ? { x: dental.x, y: dental.y + 150, z: 0, yaw: -12, tilt: 70, zoom: 1.35 } : { x: dental.x + 140, y: dental.y, z: 42, yaw: -20, tilt: 74, zoom: 2.2 }, WHY, 1.9, "power3.inOut");
    tl.to(beam, { opacity: 0, duration: 0.4 }, WHY)
      .fromTo(row, { "--up": 1 }, { "--up": 0.1, duration: 1.1, stagger: 0.04, immediateRender: false }, WHY + 0.2)
      .to(row, { "--up": 1, duration: 1.2, stagger: 0.04 }, KEEP + 0.4)
      .fromTo(card, { autoAlpha: 0, x: phone ? 0 : 420, y: phone ? 330 : 20, z: -260, rotationY: phone ? 0 : -46, rotationX: phone ? 40 : 0 }, { autoAlpha: 1, x: phone ? 0 : 262, y: phone ? 118 : 0, z: 0, rotationY: phone ? 0 : -15, rotationX: phone ? 8 : 3, duration: 1.2, ease: "power3.out", immediateRender: false }, WHY + 1);
    shot({ yaw: phone ? -4 : -9 }, WHY + 1.9, WRITE - WHY - 1.9, "sine.inOut");
    tl.to(card, { rotationY: phone ? 0 : -8, duration: WRITE - WHY - 2.2, ease: "sine.inOut" }, WHY + 2.2);

    // 4. Write: the card steps back and the email types itself in front of it.
    tl.to(card, { x: phone ? 0 : -375, y: phone ? -190 : 0, z: phone ? -260 : -170, rotationY: phone ? 0 : 24, opacity: phone ? 0 : 0.92, duration: 1.1 }, WRITE - 0.2)
      .to(veil, { opacity: 0.5, duration: 0.9 }, WRITE - 0.2)
      .fromTo(mail, { autoAlpha: 0, x: phone ? 0 : 520, y: phone ? 380 : 40, z: 160, rotationY: phone ? 0 : -52, rotationX: phone ? 30 : 0, scale: 1 }, { autoAlpha: 1, x: phone ? 0 : 150, y: 0, z: 30, rotationY: phone ? 0 : -13, rotationX: 3, duration: 1.2, ease: "power3.out", immediateRender: false }, WRITE)
      .to(mail, { rotationY: phone ? 0 : -5, duration: 6, ease: "sine.inOut" }, WRITE + 1.2);
    shot({ yaw: phone ? 4 : 4 }, WRITE, SEND - WRITE, "none");

    // 5. Send: the agency's hand on the button, and the envelope goes to the door it was written for.
    tl.fromTo(cursor, { opacity: 0, x: 190, y: 90 }, { opacity: 1, x: 0, y: 0, duration: 1, ease: "power3.out", immediateRender: false }, SEND + 0.1)
      .to(cursor, { scale: 0.82, duration: 0.12, yoyo: true, repeat: 1 }, CLICK - 0.08)
      .to(send, { scale: 0.92, duration: 0.12, yoyo: true, repeat: 1 }, CLICK - 0.04)
      .to(send, { backgroundColor: "#256b41", duration: 0.2 }, CLICK + 0.1)
      .to(cursor, { opacity: 0, duration: 0.25 }, CLICK + 0.35)
      .to(mail, { z: -700, y: 60, x: phone ? 0 : -60, rotationX: 40, autoAlpha: 0, duration: 0.75, ease: "power2.in" }, CLICK + 0.45)
      .to(card, { autoAlpha: 0, z: -600, duration: 0.6, ease: "power2.in" }, CLICK + 0.4)
      .to(veil, { opacity: 0, duration: 0.7 }, CLICK + 0.5);
    shot({ x: dental.x + (phone ? 0 : 40), y: dental.y - 20, z: 30, yaw: 14, tilt: 64, zoom: phone ? 0.95 : 1.5 }, CLICK + 0.3, 2, "power2.inOut");
    tl.set(letter, { x: dental.x + 250, y: dental.y + 330, z: 210 }, CLICK + 0.6)
      .fromTo(letter, { size: 0 }, { size: 1.5, duration: 0.35, ease: "back.out(2)", immediateRender: false }, CLICK + 0.75)
      .to(letter, { x: dental.x, y: dental.y + 44, duration: LAND - CLICK - 1.1, ease: "sine.inOut" }, CLICK + 1.1)
      .to(letter, { z: 40, duration: LAND - CLICK - 1.1, ease: "power2.in" }, CLICK + 1.1)
      .to(letter, { size: 0, duration: 0.25, ease: "power2.in" }, LAND - 0.2)
      .fromTo(dental.glow, { scale: 1 }, { scale: 1.5, duration: 0.3, yoyo: true, repeat: 1, ease: "power2.out", immediateRender: false }, LAND);
    pop(sentTag, LAND + 0.05);

    // 6. Keep track: back over the town, where the answers come in.
    hide(sentTag, KEEP + 0.3);
    shot({ x: phone ? 60 : 0, y: phone ? -130 : -70, z: 30, yaw: -16, tilt: 58, zoom: phone ? 0.54 : 0.96 }, KEEP, 2.4, "power2.inOut");
    pop(answers[0]!, KEEP + 1.5);
    if (wide) pop(answers[2]!, KEEP + 2.4);
    pop(answers[1]!, KEEP + 3.2);
    pop(back, KEEP + 4.6);
    shot({ yaw: 4 }, KEEP + 2.4, END - KEEP - 2.9, "sine.inOut");
    hide([...answers, back], END - 0.55);
    tl.to(shops.map((x) => x.el), { "--lit": 0, duration: 0.5 }, END - 0.5).to(veil, { opacity: 0.55, duration: 0.5 }, END - 0.5);
    tl.set({}, {}, END);
    return tl;
  };

  const layout = () => {
    const k = s.width / (wide ? DESIGN : PHONE);
    for (const layer of [sky, front]) layer.style.transform = `scale(${k})`;
    s.stage.classList.toggle("ln-narrow", !wide);
  };
  const isWide = () => s.width >= WIDE;
  wide = isWide();
  layout();
  film = build();
  // Without motion the film stands on the written email, and its bar still turns the pages.
  const still = (i: number) => (CHAPTERS[i + 1]?.at ?? END) - 0.9;
  film.time(s.moves ? READ : still(3));
  draw();
  bar.forEach((button, i) => s.on(button, "click", () => { film.time(s.moves ? CHAPTERS[i]!.at + 0.01 : still(i)); draw(); }));
  s.play({ paused: (value) => film.paused(value) });
  s.onResize(() => {
    if (wide !== isWide()) {
      // The phone's framing is another cut of the film: build it again and go on from the same second.
      const [time, paused] = [film.time(), film.paused()];
      film.kill();
      gsap.set([site, card, mail, scan, cursor, send, ...facts], { clearProps: "transform,opacity,visibility,backgroundColor" });
      wide = !wide;
      layout();
      film = build();
      film.time(time).paused(paused);
    } else layout();
    draw();
  });

  const follow = s.moves ? { x: gsap.quickTo(lean, "x", { duration: 0.9, ease: "power2.out" }), y: gsap.quickTo(lean, "y", { duration: 0.9, ease: "power2.out" }) } : null;
  if (follow) {
    s.on(s.stage, "pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = s.stage.getBoundingClientRect();
      follow.x((e.clientX - r.left) / r.width - 0.5);
      follow.y((e.clientY - r.top) / r.height - 0.5);
    });
    s.on(s.stage, "pointerleave", () => { follow.x(0); follow.y(0); });
  }

  return () => {
    film.kill();
    gsap.killTweensOf(lean);
    s.dispose();
  };
}
