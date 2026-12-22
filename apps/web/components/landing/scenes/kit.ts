import { SOCIAL, type SocialKey } from "../icons";
import { gsap, prefersReducedMotion } from "../motion";

/**
 * What the home page's three CSS 3D scenes share. x is right, y is towards the viewer, z is up; the camera is a scale
 * and a tilt on `.ln-cam`. A scene as built is its finished state: motion only replays the story that leads to it, so
 * with reduced motion the finished picture stays.
 */

/** Below this stage width a scene uses its phone layout. The same number is in landing-home.css's container queries. */
export const WIDE = 700;

export function make(parent: Element, cls: string, css = "", html = ""): HTMLDivElement {
  const el = document.createElement("div");
  el.className = cls;
  el.style.cssText = css;
  el.innerHTML = html;
  parent.append(el);
  return el;
}

export type Box = { el: HTMLDivElement; front: HTMLDivElement };

/** A box standing on its parent's origin. The back is never seen, so it has four faces. */
export function box(parent: Element, w: number, d: number, h: number, color: string, radius?: number): Box {
  const el = make(parent, "ln-b", `--c:${color}${radius ? `;--rad:${radius}px` : ""}`);
  make(el, "ln-f ln-t", `width:${w}px;height:${d}px;left:${-w / 2}px;top:${-d / 2}px;transform:translateZ(${h}px)`);
  const side = (cls: string, width: number, turn: number, out: number) =>
    make(el, `ln-f ${cls}`, `width:${width}px;height:${h}px;left:${-width / 2}px;top:${-h}px;transform-origin:50% 100%;transform:rotateZ(${turn}deg) translateY(${out}px) rotateX(-90deg)`);
  side("ln-l", d, 90, w / 2);
  side("ln-r", d, -90, w / 2);
  return { el, front: side("ln-fr", w, 0, d / 2) };
}

/** An icon of the page's sprite (`IconSprite`). */
export const icon = (id: string): string => `<svg><use href="#ln-i-${id}"/></svg>`;
export const MAIL = icon("mail");
export const logo = (k: SocialKey): string => `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${SOCIAL[k].d}"/></svg>`;

export type Robot = { root: HTMLDivElement; who: HTMLDivElement; head: HTMLDivElement; eyes: Element[] };

/** A small robot in a ferret mask; with a `sign` it sits behind a desk that carries it. */
export function robot(parent: Element, color: string, sign?: string): Robot {
  const root = make(parent, "ln-bot");
  if (sign) make(root, "ln-shade", "transform:translateZ(1px)");
  const who = make(root, "ln-who");
  box(make(who, "ln-body", "transform:translate3d(0,-26px,0)"), 38, 26, 58, "#efe6d8");
  const head = make(make(who, "ln-neck", "transform:translate3d(0,-26px,58px)"), "ln-head3d");
  const skull = box(head, 64, 44, 46, "#efe6d8", 12);
  make(skull.front, "ln-mask", "", "<i></i><i></i>");
  make(skull.front, "ln-nose");
  for (const x of [-29, 12]) make(head, "ln-ear", `left:${x}px;top:-17px;transform-origin:50% 100%;transform:translateZ(45px) rotateX(-90deg)`);
  if (sign) make(box(root, 92, 34, 46, color).front, "ln-sign", "", sign);
  return { root, who, head, eyes: [...head.querySelectorAll("i")] };
}

export type LowSet = { tilt: HTMLDivElement; sway: HTMLDivElement; floor: HTMLDivElement[] };

/** The floor of a scene whose camera sits low, so things standing on it face the viewer and can be read. */
export function lowSet(cam: Element): LowSet {
  const tilt = make(cam, "ln-tilt");
  const sway = make(tilt, "ln-sway");
  const floor = [-14, -7, 0].map((z) => make(sway, z ? "ln-plate" : "ln-plate ln-top", `transform:translateZ(${z}px)`));
  return { tilt, sway, floor };
}

export function setFloor(set: LowSet, w: number, back: number, front: number): void {
  for (const plate of set.floor) Object.assign(plate.style, { width: `${w}px`, left: `${-w / 2}px`, top: `${-back}px`, height: `${back + front}px` });
}

/** Stands a flat panel on the floor by its bottom edge. */
export function stand(el: HTMLElement, x: number, y: number, z: number): void {
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  Object.assign(el.style, { left: `${-w / 2}px`, top: `${-h}px`, transformOrigin: "50% 100%", transform: `translate3d(${x}px,${y}px,${z}px) rotateX(-90deg)` });
}

type Playable = { paused(value: boolean): unknown } | undefined;

/** One mounted scene: its elements, whether it moves, and everything it must undo when the page is left. */
export class Stage {
  readonly stage: HTMLElement;
  readonly cam: HTMLElement;
  readonly moves = !prefersReducedMotion();
  private readonly listeners = new AbortController();
  private readonly observers: { disconnect(): void }[] = [];
  private paused = false;
  private visible = false;
  private playing: () => Playable[] = () => [];
  private button: HTMLButtonElement;

  constructor(readonly root: HTMLElement) {
    this.stage = this.find("stage");
    this.cam = this.find("cam");
    this.button = this.find<HTMLButtonElement>("pause");
    this.cam.replaceChildren();
  }

  /** The element marked `data-<name>` in the page's markup. */
  find<T extends HTMLElement = HTMLElement>(name: string): T {
    const el = this.root.querySelector<T>(`[data-${name}]`);
    if (!el) throw new Error(`landing scene: no [data-${name}]`);
    return el;
  }

  get width(): number {
    return this.stage.clientWidth;
  }

  on<K extends keyof HTMLElementEventMap>(el: HTMLElement, type: K, run: (e: HTMLElementEventMap[K]) => void): void {
    el.addEventListener(type, run, { signal: this.listeners.signal });
  }

  /** The animations run only while the stage is on screen and not paused by its button. */
  play(playing: () => Playable[]): void {
    this.playing = playing;
    this.button.hidden = false;
    this.on(this.button, "click", () => this.setPaused(!this.paused));
    const watch = new IntersectionObserver((entries) => {
      this.visible = entries.at(-1)?.isIntersecting ?? false;
      this.sync();
    });
    watch.observe(this.stage);
    this.observers.push(watch);
    this.sync();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.button.textContent = paused ? "Play" : "Pause";
    this.sync();
  }

  /** Applies the paused state to the current animations; call it after replacing one. */
  sync(): void {
    for (const animation of this.playing()) animation?.paused(this.paused || !this.visible);
  }

  onResize(run: () => void): void {
    let was = this.width;
    const watch = new ResizeObserver(() => {
      if (this.width === was) return;
      was = this.width;
      run();
      this.sync();
    });
    watch.observe(this.stage);
    this.observers.push(watch);
  }

  /** The camera drifts from side to side, and leans a little towards a mouse pointer. */
  camera(tilt: HTMLElement, sway: HTMLElement, from: number, to: number, seconds: number, turn: number, nod: number): gsap.core.Tween {
    const z = gsap.quickTo(tilt, "rotationZ", { duration: 0.8 });
    const x = gsap.quickTo(tilt, "rotationX", { duration: 0.8 });
    this.on(this.stage, "pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      const r = this.stage.getBoundingClientRect();
      z(((e.clientX - r.left) / r.width - 0.5) * -turn);
      x(((e.clientY - r.top) / r.height - 0.5) * -nod);
    });
    this.on(this.stage, "pointerleave", () => { z(0); x(0); });
    return gsap.fromTo(sway, { rotationZ: from }, { rotationZ: to, duration: seconds, repeat: -1, yoyo: true, ease: "sine.inOut" });
  }

  /** Call after killing the scene's timelines. */
  dispose(): void {
    this.listeners.abort();
    for (const observer of this.observers) observer.disconnect();
    gsap.killTweensOf(this.cam.querySelectorAll("*"));
    this.cam.replaceChildren();
    this.button.hidden = true;
    this.button.textContent = "Pause";
  }
}
