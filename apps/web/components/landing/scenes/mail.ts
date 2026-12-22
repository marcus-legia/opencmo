import { gsap } from "../motion";
import { box, lowSet, MAIL, make, robot, setFloor, Stage, stand, WIDE } from "./kit";

type Person = { name: string; company: string; why: string; color: string; unsure?: boolean };
type Mail = { to: string; subject: string; text: string };

/** Made up, on the reserved `.example` domain so no address here can belong to anyone. */
const PEOPLE: Person[] = [
  { name: "Dana", company: "Acme Analytics", why: "Hiring a growth marketer", color: "#2557d6" },
  { name: "Priya", company: "Ledgerly", why: "Asking how to cut churn", color: "#256b41" },
  { name: "Sam", company: "Pipewise", why: "Launched v2 this week", color: "#8a5508", unsure: true },
  { name: "Jonas", company: "Brightdesk", why: "Opened a new office", color: "#7b4bb3" },
  { name: "Mina", company: "Formloop", why: "Hiring two sales reps", color: "#c93a0f" },
];
/** The emails the agent writes on screen, to the first people of the list. */
const MAILS: Mail[] = [
  { to: "dana@acme.example", subject: "Your growth marketer job post", text: "Hi Dana,\n\nSaw you're hiring a growth marketer. Most of that job's first month is finding companies and writing first emails, which is the part Ferreto does every night.\n\nWorth a 15-minute look next week?" },
  { to: "priya@ledgerly.example", subject: "Your question about churn", text: "Hi Priya,\n\nYou asked how other teams cut churn in the first 30 days. We had the same problem, and one change to onboarding did most of the work.\n\nWant me to send you what we did?" },
];
/** Companies the radar passes over, in % of the dish. */
const DOTS = [[52, 14], [70, 24], [84, 47], [60, 62], [78, 76], [40, 86], [18, 72], [30, 40], [14, 36], [46, 33], [55, 90], [90, 60]];
/** Where the companies with a reason to buy show up on the dish. A phone has room for three. */
const SPOTS_WIDE: [number, number][] = [[-120, -112], [118, -58], [-150, 8], [126, 78], [-48, 142]];
const SPOTS_NARROW: [number, number][] = [[-62, -112], [76, -6], [-62, 108]];

/** Cold email: a radar finds companies, their addresses are checked, the agent writes, you press send. */
export function mount(root: HTMLElement): () => void {
  const s = new Stage(root);
  const stepLabel = s.find("step");
  const set = lowSet(s.cam);
  const shadow = make(set.sway, "ln-shadow");

  // The radar: a dish that faces you while it scans, then lies down as the floor under the mail window.
  const dish = make(set.sway, "ln-dish", "transform:translateZ(4px)");
  make(dish, "ln-face", "", DOTS.map(([x, y]) => `<i style="left:${x}%;top:${y}%"></i>`).join(""));
  const beam = make(dish, "ln-beam", "transform:translateZ(2px)");
  const blips = PEOPLE.map((p) => {
    const at = make(dish, "ln-blip");
    return { root: at, ping: make(at, "ln-ping"), tag: make(at, "ln-tag", `--a:${p.color}`, `<i>${p.name[0]}</i><span><b>${p.company}</b>${p.why}</span>`) };
  });

  const win = make(set.sway, "ln-win");
  const slabs = make(win, "ln-slabs");
  const rows = PEOPLE.map((p, i) => `<li class="${i ? "" : "ln-on"}" style="--a:${p.color}"><i>${p.name[0]}</i><span><b>${p.name}, ${p.company}</b>${p.why}</span><em class="${p.unsure ? "ln-warn" : "ln-ok"}">${p.unsure ? "Not sure" : "Checked"}</em></li>`);
  const list = make(win, "ln-layer ln-list", "", `<ul>${rows.join("")}</ul>`);
  const draft = make(win, "ln-layer ln-draft", "", '<p class="ln-to"></p><p class="ln-words"></p><span class="ln-sendit">Send from Gmail</span><span class="ln-later">Follow-ups: day 3, day 7</span>');
  const letter = make(set.sway, "ln-card ln-mailcard", "", MAIL);
  const botLift = make(set.sway, "ln-bot-lift");
  const bot = robot(botLift, "#ef4a1a", MAIL);
  const people = [...list.querySelectorAll("li")];
  const to = draft.querySelector(".ln-to")!;
  const words = draft.querySelector(".ln-words")!;
  const send = draft.querySelector(".ln-sendit")!;
  const address = (m: Mail) => { to.innerHTML = `To <b>${m.to}</b><br>Subject <b>${m.subject}</b>`; };
  address(MAILS[0]!);
  words.textContent = MAILS[0]!.text;

  let wide = true;
  let spots = SPOTS_WIDE;
  let sendFrom = { x: 0, y: 0, z: 0 };
  const layout = () => {
    wide = s.width >= WIDE;
    s.stage.classList.toggle("ln-narrow", !wide);
    spots = wide ? SPOTS_WIDE : SPOTS_NARROW;
    spots.forEach(([x, y], i) => { blips[i]!.root.style.transform = `translate3d(${x}px,${y}px,10px)`; });
    const [w, h, x] = wide ? [900, 412, -60] : [412, 590, 0];
    slabs.replaceChildren();
    box(slabs, w, 16, h, "#dcdee6", 18);
    slabs.style.transform = `translate3d(${x}px,0,0)`;
    shadow.style.cssText = `width:${w * 1.15}px;left:${x - w * 0.575}px;transform:translateZ(1px)`;
    if (wide) {
      stand(list, x - 263, 34, 20);
      stand(draft, x + 172, 52, 20);
    } else {
      stand(list, 0, 30, 356);
      stand(draft, 0, 44, 12);
    }
    bot.root.style.transform = wide ? "translate3d(478px,70px,0) rotateZ(24deg) scale3d(1.25,1.25,1.25)" : "translate3d(10px,-14px,540px)";
    sendFrom = wide ? { x: x - 40, y: 100, z: 60 } : { x: -90, y: 90, z: 50 };
    setFloor(set, wide ? 1240 : 620, 420, 330);
    s.cam.style.transform = `scale(${wide ? Math.min(1, s.width / 1190) : Math.min(0.84, s.width / 446)}) rotateX(78deg)`;
    s.cam.style.top = wide ? "88%" : "94%";
  };
  layout();
  if (!s.moves) {
    s.onResize(layout);
    return () => s.dispose();
  }

  const finished = stepLabel.textContent;
  const step = (text: string) => { stepLabel.textContent = text; };
  const status = (i: number, cls: string, text: string) => {
    const badge = people[i]!.querySelector("em")!;
    badge.className = cls;
    badge.textContent = text;
  };
  const pick = (i: number) => people.forEach((li, k) => li.classList.toggle("ln-on", k === i));
  let story: gsap.core.Timeline | undefined;

  const build = () => {
    story?.kill();
    gsap.set(letter, { opacity: 0 });
    // What only the phone's version moves goes back to its place, for a window that was resized.
    gsap.set(botLift, { clearProps: "all" });
    const tl = (story = gsap.timeline({ repeat: -1, repeatDelay: 0.4 }));
    const x = wide ? -60 : 0;
    const UP = 6.1;
    const facing = { x, y: -30, z: wide ? 208 : 300, rotationX: -56, scale: wide ? 1 : 0.94 };
    const flat = { x, y: 0, z: 4, rotationX: 0, scale: 1 };

    // Find: the dish stands up, the beam goes round twice, and companies with a reason to buy light up as it passes.
    tl.call(() => {
      step("Looking for a reason to buy");
      pick(-1);
      to.innerHTML = "To<br>Subject";
      words.textContent = "";
    }, undefined, 0)
      .set(win, { visibility: "hidden", rotationX: 86 }, 0)
      .set(people, { opacity: 0 }, 0)
      .fromTo(dish, flat, { ...facing, duration: 0.8, ease: "back.out(1.3)" }, 0)
      .fromTo(beam, { rotation: 0, opacity: 1 }, { rotation: 720, duration: 4.4, ease: "none" }, 0.5)
      .to(bot.head, { rotationZ: 16, duration: 1.1, repeat: 3, yoyo: true, ease: "sine.inOut" }, 0.5);
    if (!wide) {
      // Out of sight while the window folds up through where it stood, then it peeks over the top.
      tl.set(botLift, { y: -150, z: -168, visibility: "visible" }, 0)
        .set(botLift, { visibility: "hidden", y: 0, z: -110 }, UP + 0.1)
        .set(botLift, { visibility: "visible" }, UP + 1.15)
        .to(botLift, { z: 0, duration: 0.5, ease: "back.out(1.6)" }, UP + 1.15);
    }
    spots.forEach(([bx, by], i) => {
      const turn = (Math.atan2(bx, -by) / (2 * Math.PI) + 1) % 1;
      const at = 0.5 + (turn + (i % 2)) * 2.2;
      tl.fromTo(blips[i]!.ping, { opacity: 1, scale: 0.3 }, { opacity: 0, scale: 2.4, duration: 0.8, ease: "power2.out", immediateRender: false }, at)
        .fromTo(blips[i]!.tag, { opacity: 0, scale: 0.3, rotationX: -34 }, { opacity: 1, scale: 1, duration: 0.4, ease: "back.out(1.9)" }, at);
    });

    // The dish lies down and the mail window folds up out of it.
    tl.call(step, [`${spots.length} companies found`], 4.9)
      .to(blips.map((b) => b.tag), { opacity: 0, scale: 0.4, duration: 0.25, stagger: 0.05 }, UP - 0.35)
      .to(dish, { ...flat, duration: 0.7, ease: "power2.inOut" }, UP)
      .to(beam, { rotation: 2520, duration: 16, ease: "none" }, 4.9)
      .to(beam, { opacity: 0.45, duration: 0.6 }, UP)
      .set(win, { visibility: "visible" }, UP + 0.25)
      .to(win, { rotationX: 0, duration: 0.85, ease: "back.out(1.1)" }, UP + 0.25)
      .call(() => {
        step("Checking each email address");
        PEOPLE.forEach((_, i) => status(i, "", "Checking"));
      }, undefined, UP + 0.3)
      .fromTo(people, { z: 160, opacity: 0 }, { z: 0, opacity: 1, duration: 0.5, stagger: 0.14, ease: "power3.out" }, UP + 0.7);
    PEOPLE.forEach((p, i) => tl.call(status, [i, p.unsure ? "ln-warn" : "ln-ok", p.unsure ? "Not sure" : "Checked"], UP + 1.6 + i * 0.2));

    MAILS.forEach((mail, i) => {
      const at = UP + 2.7 + i * 5.6;
      const typed = { k: 0 };
      tl.call(() => {
        step(`Writing to ${PEOPLE[i]!.name}`);
        pick(i);
        address(mail);
        words.textContent = "";
      }, undefined, at)
        .to(people[i]!, { z: 26, duration: 0.35, ease: "back.out(2)" }, at)
        .fromTo(typed, { k: 0 }, { k: mail.text.length, duration: 2.7, ease: "none", onUpdate: () => { words.textContent = mail.text.slice(0, Math.round(typed.k)); } }, at + 0.25)
        .to(bot.head, { z: 5, rotationZ: 7, duration: 0.19, repeat: 13, yoyo: true, ease: "sine.inOut" }, at + 0.25)
        .fromTo(send, { scale: 1 }, { scale: 0.9, duration: 0.14, yoyo: true, repeat: 1 }, at + 3.7)
        .call(() => {
          step("You press send");
          status(i, "ln-sent", "Sent");
        }, undefined, at + 3.7)
        .set(letter, { ...sendFrom, rotationX: -78, rotationZ: 0, scale: 0.5 }, at + 3.85)
        .to(letter, { opacity: 1, scale: 1.7, y: 190, z: sendFrom.z + 60, duration: 0.4, ease: "power2.out" }, at + 3.86)
        .to(letter, { x: sendFrom.x + 330, z: 640, rotationZ: 16, duration: 0.9, ease: "power2.in" }, at + 4.26)
        .to(letter, { opacity: 0, duration: 0.2 }, at + 4.96)
        .to(bot.who, { z: 24, duration: 0.18, yoyo: true, repeat: 3, ease: "power2.out" }, at + 4)
        .to(people[i]!, { z: 0, duration: 0.3 }, at + 4.9);
    });
    tl.to(win, { rotationX: 86, duration: 0.5, ease: "power2.in" }, "+=.3").set(win, { visibility: "hidden" });
    if (!wide) tl.to(botLift, { z: -110, duration: 0.2 }, "<-.7").set(botLift, { visibility: "hidden" });
  };
  build();

  const drift = s.camera(set.tilt, set.sway, 9, -7, 7, 14, 6);
  s.play(() => [story, drift]);
  s.onResize(() => { layout(); build(); });

  return () => {
    story?.kill();
    drift.kill();
    stepLabel.textContent = finished;
    s.dispose();
  };
}
