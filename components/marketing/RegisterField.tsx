"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ds";

// The hero's backdrop: the register as a field of dots. A line sweeps across
// and the dots behind it resolve into records, then settle back. The homepage
// passes the newest companies; other pages show trades and towns.
//
// It draws under the page's words, so it keeps clear of the middle column. The
// homepage repeats and can be paused; elsewhere it runs once, in under five
// seconds. With reduced motion it is a still picture.

const TRADES = [
  "62012 SOFTWARE DEVELOPMENT  MANCHESTER",
  "43210 ELECTRICAL INSTALLATION  LEEDS",
  "56101 LICENSED RESTAURANTS  BRISTOL",
  "69201 ACCOUNTING AND AUDITING  LONDON",
  "88100 SOCIAL WORK  BIRMINGHAM",
  "41202 HOUSE BUILDING  GLASGOW",
  "78109 EMPLOYMENT AGENCIES  CARDIFF",
  "47910 ONLINE RETAIL  LIVERPOOL",
  "68310 ESTATE AGENCIES  SHEFFIELD",
  "73110 ADVERTISING AGENCIES  BELFAST",
];

const COL = 11;
const ROW = 18;
const GAP = "      ";
const hash = (a: number, b: number) => {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
const ease = (v: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

export function RegisterField({ lines, repeat = false }: { lines?: string[]; repeat?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const wake = useRef<() => void>(() => {});
  const text = (lines?.length ? lines : TRADES).join("\n");

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const rows = text.split("\n");
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const sweep = repeat ? 9000 : 3000; // ms for the line to cross
    const fade = repeat ? 3200 : 600; // ms for a record to settle
    const total = sweep + fade * (repeat ? 1 : 3); // the next pass starts as the last one fades
    const dots = document.createElement("canvas");
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, clock = still ? sweep * 0.8 : 0;
    let seen = true, font = "";

    // How much of the pattern shows at a point: more towards the foot, none behind the words.
    const shows = (x: number, y: number) => {
      // On a phone the words fill the width, so only the strip under them is used.
      if (w < 720) return 0.6 * (repeat ? ease(y / h, 0.55, 0.9) : ease(y, h - 44, h - 8));
      return ease(y / h, 0.08, 0.9) * ease(Math.abs(x - w / 2), 330, 520);
    };

    const size = () => {
      const box = canvas.getBoundingClientRect();
      w = box.width; h = box.height;
      dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = dots.width = Math.round(w * dpr);
      canvas.height = dots.height = Math.round(h * dpr);
      font = `500 11px ${getComputedStyle(canvas).fontFamily}`;
      const d = dots.getContext("2d");
      if (!d || !w || !h) return;
      d.scale(dpr, dpr);
      for (let y = ROW / 2; y < h; y += ROW / 2) {
        for (let x = COL / 2; x < w; x += COL) {
          const on = shows(x, y);
          if (on < 0.03) continue;
          d.fillStyle = `rgba(255,255,255,${on * 0.9})`;
          d.beginPath();
          d.arc(x, y, 1.6, 0, 7);
          d.fill();
        }
      }
      draw();
    };

    const draw = () => {
      const pass = Math.floor(clock / total);
      const line = ((clock % total) / sweep) * w;
      const speed = w / sweep;
      const rest = 1 - ease(clock % total, sweep, total); // settles to dots before the next pass
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(dots, 0, 0);
      ctx.scale(dpr, dpr);
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const from = Math.max(0, Math.floor((line - fade * 3 * speed) / COL));
      const to = Math.min(Math.ceil(w / COL), Math.ceil(line / COL));
      for (let r = 0; r * ROW < h; r++) {
        if (hash(r, pass + 3) < 0.3) continue;
        const y = r * ROW + ROW / 2;
        const words = rows[(r * 3 + pass) % rows.length] + GAP + rows[(r * 5 + pass + 1) % rows.length] + GAP;
        const shift = Math.floor(hash(r, pass) * words.length);
        for (let c = from; c < to; c++) {
          const ch = words[(c + shift) % words.length];
          if (ch === " ") continue;
          const x = c * COL + COL / 2;
          const age = (line - x) / speed / fade;
          const glow = Math.exp(-age);
          if (glow < 0.06 + hash(c, r) * 0.3) continue;
          const a = shows(x, y) * glow * rest;
          if (a < 0.03) continue;
          ctx.fillStyle = `rgba(35,71,174,${Math.min(0.85, a)})`;
          ctx.fillText(ch, x, y);
        }
      }
      if (!still && line < w) {
        const top = w < 720 ? (repeat ? h * 0.6 : h - 44) : 0;
        const edge = ctx.createLinearGradient(0, top, 0, h);
        edge.addColorStop(0, "rgba(47,91,216,0)");
        edge.addColorStop(1, `rgba(47,91,216,${0.45 * shows(line, h)})`);
        ctx.fillStyle = edge;
        ctx.fillRect(line, top, 1, h - top);
      }
    };

    const tick = (now: number) => {
      raf = 0;
      if (now - last >= 32) {
        clock += Math.min(64, now - last);
        last = now;
        draw();
      }
      run();
    };
    const run = () => {
      if (raf || still || !seen || pausedRef.current || (!repeat && clock >= total - 1)) return;
      raf = requestAnimationFrame(tick);
    };
    wake.current = run;

    const watch = new ResizeObserver(size);
    watch.observe(canvas);
    const view = new IntersectionObserver(([e]) => {
      seen = e.isIntersecting;
      run();
    });
    view.observe(canvas);
    void document.fonts?.ready.then(() => { if (!raf) draw(); });
    canvas.dataset.ready = "";
    return () => {
      cancelAnimationFrame(raf);
      watch.disconnect();
      view.disconnect();
    };
  }, [text, repeat]);

  return (
    <>
      <canvas ref={ref} className="field" aria-hidden="true" />
      {repeat ? (
        <button
          type="button"
          className="field-pause"
          aria-label={paused ? "Play background motion" : "Pause background motion"}
          onClick={() => {
            pausedRef.current = !paused;
            setPaused(!paused);
            wake.current();
          }}
        >
          <Icon name={paused ? "play" : "pause"} size={15} />
        </button>
      ) : null}
    </>
  );
}
