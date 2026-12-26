import { chapterAt, POSTS_FILM } from "../film-chapters";
import type { SocialKey } from "../icons";
import { gsap } from "../motion";
import { make, robot, Stage, tile } from "./kit";

/**
 * The film of the Post agents: one idea opens into five posts, each drawn as its own network draws it. They come to the
 * front one by one to be approved, then drop into the week. Where a card stands is worked out from four numbers the
 * timeline moves (`fan`, `turn`, `board` and each card's `drop`), so any second of the film can be drawn on its own.
 */

/** The widths the film is drawn for, as in `film.ts`. */
const DESIGN = 1160;
const PHONE = 400;
const WIDE = 700;

type Post = { k: SocialKey; c: string; fg: string; dim: string; name: string; sub: string; say: string; ask: string; done: string };
/** One made-up story, five ways. X, LinkedIn, Threads and Facebook go out by themselves once approved; Reddit does not. */
const POSTS: Post[] = [
  { k: "x", c: "#000", fg: "#f3f3ee", dim: "#8b8f98", name: "Sam Reyes", sub: "@reyeswebstudio", ask: "Approve", done: "Mon 08:15", say: "Three clinics asked me the same thing this month:\n\n“Why does nobody book from our site?”\n\nAll three had the booking link in the footer." },
  { k: "linkedin", c: "#fff", fg: "#14151a", dim: "#5e6066", name: "Sam Reyes", sub: "Websites for clinics and home trades", ask: "Approve", done: "Tue 07:40", say: "A clinic owner asked me why nobody books from their site.\n\nWe opened it on my phone and looked for the button together. It took us a while.\n\nHere’s where I’d put it, and why…" },
  { k: "threads", c: "#fff", fg: "#14151a", dim: "#6b6c71", name: "reyeswebstudio", sub: "2h", ask: "Approve", done: "Wed 08:15", say: "Open your own site on your phone.\n\nNow try to book an appointment with one thumb.\n\nHow far did you get?" },
  { k: "facebook", c: "#fff", fg: "#14151a", dim: "#606369", name: "Reyes Web Studio", sub: "Page", ask: "Approve", done: "Thu 12:00", say: "Do you run a clinic in Austin?\n\nCheck one thing today: can someone book from your home page without scrolling?\n\nIf not, that’s the first fix we’d make." },
  { k: "reddit", c: "#fff", fg: "#14151a", dim: "#5c6c74", name: "r/smallbusiness", sub: "Rules read first", ask: "Copy", done: "You paste it", say: "<b>Checked three clinic sites. Same problem on each.</b>The booking link was in the footer. Has anyone here moved theirs up? Curious what changed for you." },
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

const [, FAN, APPROVE, WEEK] = POSTS_FILM.chapters.map((c) => c.at) as [number, number, number, number];
const END = POSTS_FILM.end;
/** Seconds each post stays in front, and when in that time it is approved. */
const EACH = (WEEK - APPROVE) / POSTS.length;
const approvedAt = (i: number) => APPROVE + i * EACH + EACH * 0.55;

type Pose = [x: number, y: number, z: number, turn: number, size: number];
const mix = (a: Pose, b: Pose, k: number) => a.map((v, i) => v + (b[i]! - v) * k) as Pose;

export function mount(root: HTMLElement): () => void {
  const s = new Stage(root, POSTS_FILM);
  const back = make(s.stage, "ln-layer3d");
  const front = make(s.stage, "ln-layer3d");
  // The cards share no 3D space: where two of them cross, Chrome cuts both. Each has its own perspective instead, and
  // `z-index` says which is in front.
  const desk = make(front, "ln-desk ln-flat");

  const week = make(desk, "ln-win ln-week", "", DAYS.map((d) => `<span>${d}</span><i></i>`).join(""));
  const heads = [...week.querySelectorAll<HTMLElement>("span")];
  const cells = [...week.querySelectorAll<HTMLElement>("i")];
  const perch = make(back, "ln-town");
  const bot = robot(perch);
  const idea = make(desk, "ln-win ln-idea", "", '<p class="ln-dim">Monday’s idea</p><p class="ln-h">Clinics ask why nobody books from their site</p><p class="ln-dim" style="margin-top:14px">From the notes on your agency</p>');
  const cards = POSTS.map((p) => {
    const el = make(desk, "ln-win ln-post", `--c:${p.c};--fg:${p.fg};--dim:${p.dim}`, `<p class="ln-by"><i>S</i><span><b>${p.name}</b>${p.sub}</span>${tile(p.k)}</p><p class="ln-say">${p.say}</p>`);
    const ok = make(el, "ln-ok", "", `<b>${p.ask}</b>`);
    return { ...p, el, ok, label: ok.querySelector("b")! };
  });

  // The cursor that opens the idea and approves each post.
  const cursor = make(front, "ln-hand", "", '<svg viewBox="0 0 24 24"><path d="M5 2l14 11-6.5 1.2L16 21l-3 1.4-3.4-7L5 19z"/></svg>');

  gsap.set([week, idea], { transformPerspective: 1500 });

  /** How far below the middle everything stands, to leave room for the robot. */
  const low = 34;
  const at = { fan: 0, turn: 0, week: 0, hop: 0 };
  const drops = POSTS.map(() => ({ k: 0 }));
  const lean = { x: 0, y: 0 };
  let wide = true;
  let film: gsap.core.Timeline;

  /** The middle of day `i` on the week, and how big a post is there. A phone has three days above two. */
  const cell = (i: number): Pose => {
    if (wide) return [(i - 2) * 194, 10, 14, 0, 0.52];
    const second = i > 2;
    return [second ? (i - 3.5) * 120 : (i - 1) * 120, second ? 120 : -100, 14, 0, 0.35];
  };
  const placeWeek = () => {
    DAYS.forEach((_, i) => {
      const w = wide ? 180 : 112;
      const left = `${(wide ? 500 : 186) + cell(i)[0] - w / 2}px`;
      const top = wide || i < 3 ? 0 : 220;
      heads[i]!.style.cssText = `left:${left};top:${top + (wide ? 18 : 14)}px`;
      cells[i]!.style.cssText = `left:${left};top:${top + (wide ? 54 : 44)}px`;
    });
  };

  const draw = () => {
    const t = film.time();
    const view = `perspective(1500px) rotateY(${lean.x * 6}deg) rotateX(${-lean.y * 4}deg)`;
    desk.style.transform = `translateY(${low}px)`;
    cards.forEach((card, i) => {
      const d = i - at.turn;
      const k = Math.min(Math.abs(d), 1);
      const side = Math.sign(d);
      const stack: Pose = [0, 0, -40 - i * 6, 0, 0.6];
      // The one in front, then its neighbours turned towards it, further back the further they are.
      const fan: Pose = wide
        ? [side * (k * 300 + (Math.abs(d) - k) * 175), 0, 70 - k * 190 - (Math.abs(d) - k) * 150, -side * k * 34, 1]
        : [side * (k * 215 + (Math.abs(d) - k) * 90), 0, 10 - k * 210 - (Math.abs(d) - k) * 130, -side * k * 38, 1];
      const [x, y, z, turn, size] = mix(mix(stack, fan, at.fan), cell(i), drops[i]!.k);
      // A post rises a little on its way to its day.
      const lift = Math.sin(drops[i]!.k * Math.PI) * 120;
      card.el.style.visibility = at.fan > 0.02 ? "visible" : "hidden";
      card.el.style.transform = `${view} translate3d(${x}px,${y - lift * 0.5}px,${z + lift}px) rotateY(${turn}deg) scale(${size})`;
      card.el.style.zIndex = String(500 + Math.round(z + lift));
      const done = t >= approvedAt(i);
      if (card.ok.classList.contains("ln-done") !== done) {
        card.ok.classList.toggle("ln-done", done);
        card.label.textContent = done ? card.done : card.ask;
      }
      const press = Math.max(0, 1 - Math.abs(t - approvedAt(i)) / 0.14);
      card.ok.style.transform = `scale(${(1 - press * 0.14) * (1 + drops[i]!.k * (wide ? 0.25 : 0.5))})`;
    });
    // The cursor comes to the button of the card in front, presses, and draws back while the next one turns in.
    const button = 188 + (wide ? 4 : -8);
    const next = POSTS.findIndex((_, i) => t < approvedAt(i) + 0.3);
    const target = t < FAN + 0.2 ? { at: FAN - 0.1, x: 40, y: 40 } : { at: next < 0 ? END : approvedAt(next), x: 22, y: button };
    const near = gsap.parseEase("power3.out")(gsap.utils.clamp(0, 1, 1 - (target.at - t) / 0.9));
    const hit = Math.max(0, 1 - Math.abs(t - target.at) / 0.14);
    const shown = t < FAN + 0.2 ? gsap.utils.clamp(0, 1, (t - FAN + 1.2) * 4) : next < 0 ? 0 : gsap.utils.clamp(0, 1, (t - APPROVE) * 4);
    cursor.style.opacity = String(shown);
    cursor.style.transform = `translate(${target.x + (1 - near) * 110}px,${low + target.y - (1 - near) * 70}px) scale(${1 - hit * 0.2})`;
    // The robot stands on top of whatever is in the middle.
    perch.style.transform = `translate3d(0,${low - 182 + (1 - at.fan) * 68 - at.week * (wide ? -18 : 170) - Math.abs(Math.sin(at.hop * Math.PI)) * 20}px,0) rotateX(82deg) rotateZ(${lean.x * 24 + Math.sin(t * 0.9) * 10}deg)`;
    s.progress(t);
  };

  const build = (): gsap.core.Timeline => {
    Object.assign(at, { fan: 0, turn: 0, week: 0, hop: 0 });
    for (const drop of drops) drop.k = 0;
    const tl = gsap.timeline({ repeat: -1, paused: true, onUpdate: () => draw() });
    // 1. One idea.
    tl.set(week, { autoAlpha: 0 }, 0)
      .fromTo(idea, { autoAlpha: 0, y: 200, z: -300, rotationX: 40, rotationY: -28, scale: 1 }, { autoAlpha: 1, y: 0, z: 0, rotationX: 6, rotationY: -12, duration: 1.1, ease: "power3.out" }, 0.05)
      .to(idea, { rotationY: 8, duration: 2.5, ease: "sine.inOut" }, 1.1)
      .to(at, { hop: 2, duration: 1.1, ease: "none" }, 1.5)
      // 2. It turns over, and the five posts come out from behind it.
      .to(idea, { rotationY: 90, autoAlpha: 0, scale: 0.8, duration: 0.55, ease: "power2.in" }, FAN)
      .to(at, { turn: 2, duration: 0.01 }, FAN)
      .to(at, { fan: 1, duration: 1.3, ease: "back.out(1.15)" }, FAN + 0.35)
      .to(at, { turn: 0, duration: 1.5, ease: "power2.inOut" }, FAN + 1.8);
    // 3. Each one comes to the front and is approved.
    for (let i = 1; i < POSTS.length; i++) tl.to(at, { turn: i, duration: 0.75, ease: "power3.inOut" }, APPROVE + i * EACH - 0.35);
    POSTS.forEach((_, i) => tl.to(at, { hop: `+=1`, duration: 0.45, ease: "none" }, approvedAt(i) + 0.05));
    // 4. The week, and each post into its day.
    tl.fromTo(week, { autoAlpha: 0, y: 260, z: -500, rotationX: 50 }, { autoAlpha: 1, y: 0, z: 0, rotationX: 0, duration: 1, ease: "power3.out", immediateRender: false }, WEEK)
      .to(at, { week: 1, duration: 0.8, ease: "power2.inOut" }, WEEK);
    drops.forEach((drop, i) => tl.to(drop, { k: 1, duration: 0.8, ease: "power2.inOut" }, WEEK + 0.45 + i * 0.22));
    tl.to(at, { hop: "+=2", duration: 1, ease: "none" }, WEEK + 2.4)
      .to(week, { autoAlpha: 0, duration: 0.4 }, END - 0.4)
      .to(at, { fan: 0, duration: 0.4 }, END - 0.4)
      .set({}, {}, END);
    return tl;
  };

  const layout = () => {
    for (const layer of [back, front]) layer.style.transform = `scale(${s.width / (wide ? DESIGN : PHONE)})`;
    s.stage.classList.toggle("ln-narrow", !wide);
    placeWeek();
  };
  const isWide = () => s.width >= WIDE;
  wide = isWide();
  layout();
  film = build();
  // Without motion: the filled week.
  s.play(film, draw, chapterAt(POSTS_FILM, END));
  s.onResize(() => {
    wide = isWide();
    layout();
    draw();
  });

  if (s.moves) {
    const x = gsap.quickTo(lean, "x", { duration: 0.9, ease: "power2.out" });
    const y = gsap.quickTo(lean, "y", { duration: 0.9, ease: "power2.out" });
    s.on(s.stage, "pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = s.stage.getBoundingClientRect();
      x((e.clientX - r.left) / r.width - 0.5);
      y((e.clientY - r.top) / r.height - 0.5);
    });
    s.on(s.stage, "pointerleave", () => { x(0); y(0); });
  }
  gsap.set(bot.root, { scaleX: 1.15, scaleY: 1.15 });

  return () => {
    film.kill();
    gsap.killTweensOf(lean);
    s.dispose();
  };
}
