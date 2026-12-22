import { SOCIAL } from "../icons";
import { gsap } from "../motion";
import { box, logo, MAIL, make, robot, Stage, WIDE } from "./kit";

/** The laptop's distance from the middle of the floor. */
const DESK_Y = 20;
const WORK = ["Finding buyers", "Writing", "Writing", "Writing", "Writing", "Reading the rules"];
const READY = ["Ready to send", "Goes out 07:40", "Goes out 08:15", "Goes out 08:15", "Goes out 12:00", "Ready to paste"];
/** Colour and sign of each desk, in the order of `AGENTS` in ../data.ts. */
const DESKS: [string, string][] = [
  ["#ef4a1a", MAIL],
  ...(["linkedin", "x", "threads", "facebook", "reddit"] as const).map((k): [string, string] => [SOCIAL[k].color, logo(k)]),
];

/** The hero: six robots work through the night and send their drafts to the laptop, which opens in the morning. */
export function mount(root: HTMLElement): () => void {
  const s = new Stage(root);
  const clock = s.find("clock");
  const dawn = s.find("dawn");
  const stars = s.find("stars");
  const rows = [...s.find("crew").children] as HTMLElement[];
  const notes = rows.map((row) => row.querySelector("small")!);

  const tilt = make(s.cam, "ln-tilt");
  const sway = make(tilt, "ln-sway");
  const plates = [-18, -12, -6, 0].map((z) => make(sway, z ? "ln-plate" : "ln-plate ln-top", `transform:translateZ(${z}px)`));
  sway.insertAdjacentHTML("beforeend", `<svg class="ln-wire" aria-hidden="true">${'<path pathLength="1" stroke-dasharray="1"/>'.repeat(6)}</svg>`);
  const wires = [...sway.querySelectorAll(".ln-wire path")];
  const bots = DESKS.map(([color, sign]) => robot(sway, color, sign));

  const desk = make(sway, "ln-desk", `transform:translate3d(0,${DESK_Y}px,0)`);
  make(desk, "ln-shade", "width:300px;height:220px;left:-150px;top:-110px;transform:translateZ(1px)");
  box(desk, 210, 138, 9, "#c9ccd6", 8);
  make(desk, "ln-keys", "transform:translateZ(10px)");
  const lid = make(make(desk, "ln-hinge", "transform:translateZ(11px)"), "ln-lid", "transform:rotateX(104deg)");
  make(lid, "ln-outer", "", "<i></i>");
  const screen = make(lid, "ln-inner", "", "<b>Good morning</b><span>Sent</span>");
  const cards = DESKS.map(([color], i) => make(sway, i ? "ln-card" : "ln-card ln-mailcard", `--c:${color}`, i ? "" : MAIL));

  // Six desks on an arc behind the laptop: wide and shallow on a desktop, narrow and deep on a phone.
  let spots: { x: number; y: number }[] = [];
  const layout = () => {
    const wide = s.width >= WIDE;
    const [rx, ry, y0, w, h] = wide ? [440, 265, 70, 1080, 520] : [235, 400, 90, 640, 680];
    for (const plate of plates) Object.assign(plate.style, { width: `${w}px`, height: `${h}px`, left: `${-w / 2}px`, top: `${wide ? -300 : -400}px` });
    spots = DESKS.map((_, i) => {
      const a = Math.PI * (1 - i / 5);
      // The two middle desks move apart, or the laptop hides them.
      const spread = i === 2 || i === 3 ? (wide ? 1.55 : 1.9) : 1;
      return { x: Math.cos(a) * rx * spread, y: y0 - Math.sin(a) * ry };
    });
    spots.forEach(({ x, y }, i) => {
      bots[i]!.root.style.transform = `translate3d(${x}px,${y}px,0) rotateZ(${(x / rx) * 28}deg)`;
      wires[i]!.setAttribute("d", `M0 ${DESK_Y}Q${x * 0.35} ${y} ${x} ${y}`);
    });
    s.cam.style.transform = `scale(${Math.min(1.12, s.width / (w + (wide ? 40 : 10)))}) rotateX(56deg)`;
    s.cam.style.top = wide ? "61%" : "62%";
  };
  layout();
  if (!s.moves) {
    s.onResize(layout);
    return () => s.dispose();
  }

  const say = (i: number, text: string) => { notes[i]!.textContent = text; };
  const finished = notes.map((note) => note.textContent ?? "");
  // Minutes since 23:00.
  const t = { m: 0 };
  const tick = () => {
    const m = Math.round(t.m) + 23 * 60;
    clock.textContent = `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  const eyes = bots.flatMap((b) => b.eyes);
  let night: gsap.core.Timeline | undefined;

  const build = () => {
    night?.kill();
    t.m = 0;
    gsap.set(cards, { opacity: 0 });
    const tl = (night = gsap.timeline({ repeat: -1 }));
    const clockTo = (m: number, duration: number, at: number) => tl.to(t, { m, duration, ease: "none", onUpdate: tick }, at);
    // Evening: the laptop closes, the lights go down, the crew wakes up one by one.
    tl.call(() => rows.forEach((_, i) => say(i, "Asleep")), undefined, 0)
      .fromTo(t, { m: 0 }, { m: 2, duration: 1, onUpdate: tick }, 0)
      .fromTo(lid, { rotationX: 104 }, { rotationX: 0, duration: 0.9, ease: "power2.in" }, 0)
      .fromTo(dawn, { opacity: 1 }, { opacity: 0, duration: 1.1 }, 0.2)
      .fromTo(stars, { opacity: 0 }, { opacity: 1, duration: 1 }, 0.5)
      .fromTo(eyes, { scaleY: 0.15 }, { scaleY: 1, duration: 0.2, stagger: 0.06 }, 1.1)
      .fromTo(wires, { strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, duration: 0.8, stagger: 0.09, ease: "power2.inOut" }, 1);
    clockTo(478, 5.6, 1.4);
    spots.forEach(({ x, y }, i) => {
      const card = cards[i]!;
      const bot = bots[i]!;
      const start = 1.5 + i * 0.12;
      const done = 3.5 + ((i * 2) % 5) * 0.42 + (i === 5 ? 0.3 : 0);
      tl.call(say, [i, WORK[i]!], start)
        .to(bot.head, { z: 5, rotationZ: i % 2 ? 7 : -7, duration: 0.22, repeat: 7, yoyo: true, ease: "sine.inOut" }, start + 0.1);
      if (i === 0) tl.call(say, [0, "Writing to Dana"], 2.6);
      // The draft pops up from the desk, then flies over to the laptop.
      tl.set(card, { x, y: y + 4, z: 40, rotationX: -62, rotationZ: 0, scale: 0.4, opacity: 0 }, done - 0.01)
        .to(card, { z: 128, y: y + 24, scale: 1.15, opacity: 1, duration: 0.4, ease: "back.out(1.8)" }, done)
        .to(bot.who, { z: 16, duration: 0.16, yoyo: true, repeat: 1, ease: "power2.out" }, done)
        .call(say, [i, READY[i]!], done + 0.2)
        .to(card, { x: (i - 2.5) * 5, y: DESK_Y + 22, duration: 0.8, ease: "power1.inOut" }, done + 0.65)
        .to(card, { z: 215, duration: 0.4, ease: "power2.out" }, done + 0.65)
        .to(card, { z: 16 + i * 3, rotationX: 0, rotationZ: (i - 2.5) * 9, scale: 1, duration: 0.4, ease: "power2.in" }, done + 1.05);
    });
    // Morning: the laptop opens on the batch; you press send.
    tl.call(() => { screen.innerHTML = "<b>6 drafts ready</b><span>Send</span>"; }, undefined, 5)
      .to(dawn, { opacity: 1, duration: 1.6 }, 6.5)
      .to(stars, { opacity: 0, duration: 1 }, 6.5)
      .to(wires, { opacity: 0, duration: 0.6 }, 6.8)
      .to(cards, { opacity: 0, scale: 0.5, duration: 0.3, stagger: 0.03 }, 7.1)
      .to(lid, { rotationX: 104, duration: 1, ease: "back.out(1.2)" }, 7.3);
    const fly = (i: number, at: number, text: string) =>
      tl.set(cards[i]!, { x: 0, y: DESK_Y - 40, z: 70, rotationX: -62, rotationZ: 0, scale: 0.5 }, at)
        .to(cards[i]!, { opacity: 1, scale: 1.2, z: 150, duration: 0.35, ease: "power2.out" }, at)
        .to(cards[i]!, { x: (i ? i - 2 : -2.4) * 190, y: -240, z: 520, rotationZ: (i - 2) * 8, duration: 0.9, ease: "power2.in" }, at + 0.35)
        .to(cards[i]!, { opacity: 0, duration: 0.25 }, at + 1)
        .call(say, [i, text], at + 0.2)
        .to(bots[i]!.who, { z: 26, duration: 0.2, yoyo: true, repeat: 3, ease: "power2.out" }, at + 0.2);
    tl.call(() => { screen.innerHTML = "<b>Good morning</b><span>Sent</span>"; }, undefined, 9.3);
    fly(0, 9.3, finished[0]!);
    clockTo(520, 0.5, 10);
    fly(1, 10.5, finished[1]!);
    clockTo(555, 0.5, 11.1);
    fly(2, 11.6, finished[2]!);
    fly(3, 11.75, finished[3]!);
    // Shift over: the crew dozes off, and the finished morning holds for a moment.
    tl.to(eyes, { scaleY: 0.15, duration: 0.25, stagger: 0.04 }, 13.2).to({}, { duration: 1.8 }, 13.8);
  };
  build();

  const drift = s.camera(tilt, sway, -7, 7, 7, 16, 7);
  // Point at a name and that agent waves.
  rows.forEach((row, i) =>
    s.on(row, "pointerenter", () => gsap.fromTo(bots[i]!.root.lastElementChild, { z: 0 }, { z: 14, duration: 0.18, yoyo: true, repeat: 3 })));
  s.play(() => [night, drift]);
  s.onResize(() => { layout(); build(); });

  return () => {
    night?.kill();
    drift.kill();
    gsap.set([dawn, stars], { clearProps: "opacity" });
    finished.forEach((text, i) => say(i, text));
    s.dispose();
  };
}
