import { SOCIAL, type SocialKey } from "../icons";
import { gsap } from "../motion";
import { box, icon, logo, lowSet, make, robot, setFloor, Stage, WIDE } from "./kit";

type Post = {
  /** The card's background and the colour of its edges; then the network's own text, quiet text, rule and reaction. */
  c: string; side: string; fg: string; dim: string; rule: string; hot: string;
  /** The icon that flies out of the post. */
  bit: "heart" | "thumb" | "up";
  html: string;
};

/** A number that counts up when its post comes to the front. */
const n = (value: number) => `<span class="ln-n" data-n="${value}"></span>`;
const tile = (k: SocialKey) => `<span class="ln-tile" style="background:${SOCIAL[k].color}">${logo(k)}</span>`;
const by = (k: SocialKey, sub: string, name = "Maya Ortiz") => `<header><i>M</i><span><b>${name}</b>${sub}</span>${tile(k)}</header>`;
const SHORT = "Our free plan cost us 40 support hours a month.\n\nIt brought in 2 upgrades.\n\nWe killed it on Monday.";

/**
 * One made-up story as each network draws it, in the order of `POST_PICKS` in ../data.ts. The page says under the
 * scene that the numbers are made up.
 */
const POSTS: Post[] = [
  {
    c: "#000", side: "#33353d", fg: "#f3f3ee", dim: "#8b8f98", rule: "#2f3336", hot: "#f91880", bit: "heart",
    html: `${by("x", "@mayaships")}<p class="ln-say" style="font-size:21px">${SHORT}</p><p class="ln-sum"><span>8:15 AM</span><span><b>${n(6_100_000)}</b> Views</span></p><footer><span>${icon("chat")}${n(4200)}</span><span>${icon("rt")}${n(19_800)}</span><span class="ln-hot">${icon("heart")}${n(184_600)}</span><span>${icon("share")}</span></footer>`,
  },
  {
    c: "#fff", side: "#0a66c2", fg: "#14151a", dim: "#5e6066", rule: "#dfdeda", hot: "#0a66c2", bit: "thumb",
    html: `${by("linkedin", "Founder at Pipewise<br>1h")}<p class="ln-say">I kept our free plan alive for a year because it felt generous.\n\nThen I added up the support hours: 40 a month, for 2 upgrades.\n\nSo on Monday we shut it down. Here's what I'd do differently…</p><p class="ln-sum"><span class="ln-hot">${icon("thumb")} ${n(48_210)}</span><span>${n(3914)} comments</span></p><footer><span class="ln-hot">${icon("thumb")}Like</span><span>${icon("chat")}Comment</span><span>${icon("rt")}${n(6870)}</span></footer>`,
  },
  {
    c: "#fff", side: "#14151a", fg: "#14151a", dim: "#6b6c71", rule: "#e6e6e6", hot: "#ff3040", bit: "heart",
    html: `${by("threads", "2h", "mayaships")}<p class="ln-say" style="font-size:21px">${SHORT}</p><p class="ln-sum"><span>${n(1_240_000)} views</span></p><footer><span class="ln-hot">${icon("heart")}${n(92_300)}</span><span>${icon("chat")}${n(5100)}</span><span>${icon("rt")}${n(12_400)}</span><span>${icon("share")}${n(8900)}</span></footer>`,
  },
  {
    c: "#fff", side: "#1877f2", fg: "#14151a", dim: "#606369", rule: "#dddfe3", hot: "#1877f2", bit: "thumb",
    html: `${by("facebook", "Page · 3h", "Pipewise")}<p class="ln-say">Big change this week: no more free plan.\n\nIt cost us 40 support hours a month, and that time should go to the people who rely on us every day.\n\nOn the free plan today? You have 60 days, and we'll help you move.</p><p class="ln-sum"><span class="ln-hot">${icon("thumb")} ${n(37_500)}</span><span>${n(6200)} comments</span></p><footer><span class="ln-hot">${icon("thumb")}Like</span><span>${icon("chat")}Comment</span><span>${icon("share")}${n(9400)}</span></footer>`,
  },
  {
    c: "#fff", side: "#ff4500", fg: "#14151a", dim: "#5c6c74", rule: "#e3e7ea", hot: "#d93a00", bit: "up",
    html: `${by("reddit", "u/mayaships · 5h", "r/SaaS")}<p class="ln-say"><b>What we learned killing our free tier</b>A year of numbers: 40 support hours a month, 2 upgrades.\n\nWhat surprised me is who complained, and who quietly paid. Happy to share the whole breakdown.</p><footer><span class="ln-hot ln-votes">${icon("up")}${n(28_700)}</span><span>${icon("chat")}${n(4300)}</span><span>${icon("share")}Share</span></footer>`,
  },
];
const COUNT = POSTS.length;
const CARD_W = 372;
const CARD_H = 416;

const show = (v: number) =>
  v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e4 ? `${(v / 1e3).toFixed(1)}K` : Math.round(v).toLocaleString("en-US");

/** Posts: five cards on a carousel. One comes to the front, its numbers climb, reactions fly out, then the next. */
export function mount(root: HTMLElement): () => void {
  const s = new Stage(root);
  const picks = [...s.find("picks").children] as HTMLElement[];
  const set = lowSet(s.cam);
  const slots = POSTS.map((p, i) => {
    const slot = make(set.sway, "ln-slot");
    make(slot, "ln-shadow", `width:${CARD_W * 1.2}px;left:${-CARD_W * 0.6}px;transform:translateZ(1px)`);
    const lift = make(slot, "ln-lift");
    const slab = box(lift, CARD_W, 16, CARD_H, p.side, 16);
    const face = make(slab.front, "ln-post", `inset:0;background:${p.c};--fg:${p.fg};--dim:${p.dim};--rule:${p.rule};--hot:${p.hot}`, p.html);
    const bot = robot(make(lift, "ln-post-robot", `transform:translate3d(${i % 2 ? -96 : 96}px,-4px,${CARD_H - 62}px) scale3d(1.25,1.25,1.25)`), p.side);
    const nums = [...face.querySelectorAll<HTMLElement>(".ln-n")].map((el) => ({ el, value: Number(el.dataset.n) }));
    for (const { el, value } of nums) el.textContent = show(value);
    return { slot, lift, face, bot, nums };
  });
  const bits = Array.from({ length: 14 }, () => make(set.sway, "ln-bit"));

  let front = 0;
  let wide = true;
  // Where a post stands, by its distance from the front one: none, one or two steps to either side.
  const place = (i: number) => {
    const d = ((i - front + COUNT + 2) % COUNT) - 2;
    const k = Math.abs(d);
    const side = Math.sign(d);
    return { x: side * (wide ? [0, 385, 570] : [0, 300, 400])[k]!, y: [60, -170, -430][k]!, rotationZ: side * [0, 24, 34][k]! };
  };
  const layout = () => {
    wide = s.width >= WIDE;
    s.stage.classList.toggle("ln-narrow", !wide);
    slots.forEach(({ slot }, i) => {
      const p = place(i);
      slot.style.transform = `translate3d(${p.x}px,${p.y}px,0) rotateZ(${p.rotationZ}deg)`;
    });
    setFloor(set, wide ? 1300 : 760, 640, 260);
    s.cam.style.transform = `scale(${wide ? Math.min(1, s.width / 1080) : Math.min(0.92, s.width / 440)}) rotateX(79deg)`;
    s.cam.style.top = "87%";
    picks.forEach((b, i) => b.setAttribute("aria-pressed", String(i === front)));
  };
  layout();

  let choose = (i: number) => { front = i; layout(); };
  picks.forEach((b, i) => s.on(b, "click", () => choose(i)));
  slots.forEach(({ face }, i) => s.on(face, "click", () => choose(i)));
  if (!s.moves) {
    s.onResize(layout);
    return () => s.dispose();
  }

  let turn: gsap.core.Timeline | undefined;
  const bring = (i: number, move: boolean) => {
    turn?.kill();
    const before = slots.map((_, k) => place(k).x);
    front = i;
    picks.forEach((b, k) => b.setAttribute("aria-pressed", String(k === front)));
    gsap.set(bits, { opacity: 0 });
    for (const slot of slots) {
      gsap.set([slot.lift, slot.bot.who], { z: 0 });
      for (const { el, value } of slot.nums) el.textContent = show(value);
    }
    const slot = slots[i]!;
    const post = POSTS[i]!;
    const grown = { k: 0.002 };
    const count = () => { for (const { el, value } of slot.nums) el.textContent = show(value * grown.k); };
    count();
    const tl = (turn = gsap.timeline({ onComplete: () => { bring((i + 1) % COUNT, true); s.sync(); } }));
    const duration = move ? 0.9 : 0;
    slots.forEach((other, k) => {
      const to = place(k);
      tl.to(other.slot, { x: to.x, rotationZ: to.rotationZ, duration, ease: "power2.inOut" }, 0);
      // A post that changes sides goes round the back.
      if (move && Math.abs(to.x - before[k]!) > 700) {
        tl.to(other.slot, { y: -620, duration: 0.45, ease: "power1.out" }, 0).to(other.slot, { y: to.y, duration: 0.45, ease: "power1.in" }, 0.45);
      } else {
        tl.to(other.slot, { y: to.y, duration, ease: "power2.inOut" }, 0);
      }
    });
    tl.to(grown, { k: 1, duration: 2.2, ease: "power3.out", onUpdate: count }, 0.8)
      .to(slot.bot.who, { z: 34, duration: 0.2, repeat: 7, yoyo: true, ease: "power2.out" }, 0.9)
      .to(slot.lift, { z: 12, duration: 0.25, yoyo: true, repeat: 1 }, 0.9)
      .call(() => { for (const bit of bits) { bit.innerHTML = icon(post.bit); bit.style.color = post.hot; } }, undefined, 0.85);
    bits.forEach((bit, k) => {
      const at = 0.9 + k * 0.11;
      const x = Math.sin(k * 2.4) * (wide ? 250 : 165);
      tl.set(bit, { x: x * 0.5, y: 90, z: 40, rotationX: -79, rotationZ: 0, scale: 0.4 }, at)
        .to(bit, { opacity: 1, duration: 0.15 }, at)
        .to(bit, { x, y: 170 + (k % 3) * 50, z: 330 + (k % 4) * 45, scale: 1 + (k % 3) * 0.35, rotationZ: (k % 2 ? 1 : -1) * 18, duration: 1.3, ease: "power1.out" }, at)
        .to(bit, { opacity: 0, duration: 0.3 }, at + 1);
    });
    tl.to({}, { duration: 1.2 });
  };
  const settle = () => slots.forEach(({ slot }, i) => gsap.set(slot, place(i)));
  settle();
  bring(0, false);

  const drift = s.camera(set.tilt, set.sway, -4, 4, 6, 14, 6);
  s.play(() => [turn, drift]);
  choose = (i) => { bring(i, true); s.setPaused(false); };
  s.onResize(() => { layout(); settle(); bring(front, false); });

  return () => {
    turn?.kill();
    drift.kill();
    s.dispose();
  };
}
