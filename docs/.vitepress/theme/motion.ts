import { animate, inView, stagger } from "motion";

// Every animation here is decoration: with reduced motion on, the page is simply shown as it is.
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const ease = [0.22, 1, 0.36, 1] as const;

/** Draws the wires, then loops one request into the Worker and its two deliveries out. Returns a stop function. */
export function playHeroFlow(svg: SVGSVGElement): () => void {
  if (reduced()) return () => {};
  // Motion writes SVG values as attributes, so the start state is set the same way (CSS would override them).
  const nodes = svg.querySelectorAll(".node");
  const wires = svg.querySelectorAll(".wires path");
  nodes.forEach((n) => n.setAttribute("opacity", "0"));
  wires.forEach((w) => w.setAttribute("stroke-dasharray", "0 1"));
  const loop = { repeat: Infinity, ease: "easeInOut" } as const;
  const controls = [
    animate(nodes, { opacity: [0, 1], scale: [0.94, 1] }, { delay: stagger(0.12, { startDelay: 0.3 }), duration: 0.5, ease }),
    animate(wires, { pathLength: [0, 1] }, { delay: stagger(0.15, { startDelay: 0.7 }), duration: 0.6, ease }),
    animate(svg.querySelector(".packet.in")!, { x: [128, 180], y: [150, 150], opacity: [0, 1, 1, 0] }, { ...loop, delay: 1.4, duration: 0.7, repeatDelay: 1.9 }),
    ...(["mail", "push"] as const).map((kind, i) => {
      const y = i === 0 ? 80 : 220;
      const start = i === 0 ? 140 : 160;
      return animate(
        svg.querySelector(`.packet.${kind}`)!,
        { x: [300, 330, 330, 352], y: [start, start, y, y], opacity: [0, 1, 1, 0] },
        { ...loop, delay: 2.2, duration: 1, repeatDelay: 1.6, times: [0, 0.3, 0.8, 1] },
      );
    }),
  ];
  return () => controls.forEach((c) => c.stop());
}

let stopReveals: Array<() => void> = [];

/** Runs on first load and after every client-side navigation. */
export function revealPage(): void {
  (window as { __nfMotion?: boolean }).__nfMotion = true;
  stopReveals.forEach((stop) => stop());
  stopReveals = [];
  if (reduced()) return;

  const hero = document.querySelectorAll(".VPHero .main > *, .VPHero .image");
  if (hero.length) animate(hero, { opacity: [0, 1], y: [16, 0] }, { delay: stagger(0.08), duration: 0.6, ease });

  const doc = document.querySelector(".VPDoc .content-container");
  if (doc) animate(doc, { opacity: [0, 1], y: [8, 0] }, { duration: 0.35, ease });

  // Home blocks below the fold rise in as they scroll into view; anything already visible is left alone.
  const blocks = [...document.querySelectorAll<HTMLElement>(".VPHome .vp-doc > div > div > *")].filter(
    (el) => el.getBoundingClientRect().top > innerHeight,
  );
  for (const el of blocks) {
    el.style.opacity = "0";
    stopReveals.push(inView(el, () => void animate(el, { opacity: [0, 1], y: [20, 0] }, { duration: 0.55, ease }), { amount: 0.2 }));
  }
}
