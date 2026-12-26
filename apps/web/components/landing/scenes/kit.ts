import { chapterAt, chapterEnd, type Film } from "../film-chapters";
import { SOCIAL, type SocialKey } from "../icons";
import { gsap, prefersReducedMotion } from "../motion";

/**
 * What the home page's CSS 3D film is built from. In its town x is right, y is towards the viewer and z is up.
 */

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

/** A network's logo on its colour. */
export const tile = (k: SocialKey): string => `<i class="ln-tile" style="background:${SOCIAL[k].color}"><svg viewBox="0 0 24 24"><path d="${SOCIAL[k].d}"/></svg></i>`;

/** Ferreto's small robot in a ferret mask. */
export function robot(parent: Element): { root: HTMLDivElement; head: HTMLDivElement } {
  const root = make(parent, "ln-bot");
  box(make(root, "ln-body"), 38, 26, 44, "#efe6d8", 8);
  const head = make(make(root, "ln-neck", "transform:translateZ(44px)"), "ln-head3d");
  const skull = box(head, 64, 44, 46, "#efe6d8", 12);
  make(skull.front, "ln-mask", "", "<i></i><i></i>");
  make(skull.front, "ln-nose");
  for (const x of [-29, 12]) make(head, "ln-ear", `left:${x}px;top:-17px;transform-origin:50% 100%;transform:translateZ(45px) rotateX(-90deg)`);
  return { root, head };
}

/** The mounted film: its elements, whether it moves by itself, and everything it must undo when the page is left. */
export class Stage {
  readonly stage: HTMLElement;
  readonly moves = !prefersReducedMotion();
  private readonly listeners = new AbortController();
  private readonly observers: { disconnect(): void }[] = [];
  private paused = !this.moves;
  private visible = false;
  private film: gsap.core.Timeline | undefined;
  private readonly bar: HTMLButtonElement[];
  private readonly button: HTMLButtonElement;

  constructor(readonly root: HTMLElement, private readonly plan: Film) {
    this.stage = this.find("stage");
    this.button = this.find<HTMLButtonElement>("pause");
    this.bar = [...root.querySelectorAll<HTMLButtonElement>("[data-chapter]")];
    this.stage.replaceChildren();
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

  /** Shows on the bar how far the film is. */
  progress(t: number): void {
    const now = chapterAt(this.plan, t);
    this.bar.forEach((button, i) => {
      const from = this.plan.chapters[i]!.at;
      button.style.setProperty("--done", String(gsap.utils.clamp(0, 1, (t - from) / (chapterEnd(this.plan, i) - from))));
      if (i === now) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    });
  }

  /**
   * The film runs only while the stage is on screen and not paused by its button; the bar jumps to a chapter. Without
   * motion it stands on the end of chapter `still`, and the bar turns its pages. `draw` puts on screen what the tweens
   * do not. Call `swap` with the new film when the layout needs another cut.
   */
  play(film: gsap.core.Timeline, draw: () => void, still: number): void {
    this.film = film;
    const go = (i: number) => {
      this.film?.time(this.moves ? this.plan.chapters[i]!.at + 0.01 : chapterEnd(this.plan, i) - 0.9);
      draw();
    };
    go(this.moves ? 0 : still);
    this.bar.forEach((button, i) => this.on(button, "click", () => go(i)));
    this.button.hidden = false;
    this.on(this.button, "click", () => this.setPaused(!this.paused));
    const watch = new IntersectionObserver((entries) => {
      this.visible = entries.at(-1)?.isIntersecting ?? false;
      this.sync();
    });
    watch.observe(this.stage);
    this.observers.push(watch);
    this.setPaused(this.paused);
  }

  /** Another cut of the same film goes on from the same second. */
  swap(film: gsap.core.Timeline, time: number): void {
    this.film = film;
    film.time(time);
    this.sync();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.button.setAttribute("aria-label", paused ? "Play" : "Pause");
    this.sync();
  }

  private sync(): void {
    this.film?.paused(this.paused || !this.visible);
  }

  onResize(run: () => void): void {
    const watch = new ResizeObserver(run);
    watch.observe(this.stage);
    this.observers.push(watch);
  }

  /** Call after killing the film. */
  dispose(): void {
    this.listeners.abort();
    for (const observer of this.observers) observer.disconnect();
    this.stage.replaceChildren();
    this.button.hidden = true;
  }
}
