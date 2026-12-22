"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/ds";

// The hero's backdrop: the register as a data matrix. Columns of register text
// stream down, and every few seconds one record decodes out of the noise into
// a readable card. The homepage passes the newest companies; other pages show
// trades and towns.
//
// The picture depends only on the time within LOOP, and everything in it turns
// a whole number of times per LOOP, so the last frame runs into the first.
//
// It draws under the page's words, so it keeps clear of the middle column. With
// reduced motion it is a still picture.

export interface FieldRecord {
  title: string;
  /** Each starts its own line on the card, and may run on to more. */
  details: string[];
}

const TRADES: FieldRecord[] = [
  { title: "Software development", details: ["SIC 62012 · Manchester"] },
  { title: "Electrical installation", details: ["SIC 43210 · Leeds"] },
  { title: "Licensed restaurants", details: ["SIC 56101 · Bristol"] },
  { title: "Accounting and auditing", details: ["SIC 69201 · London"] },
  { title: "House building", details: ["SIC 41202 · Glasgow"] },
  { title: "Employment agencies", details: ["SIC 78109 · Cardiff"] },
  { title: "Online retail", details: ["SIC 47910 · Liverpool"] },
  { title: "Estate agencies", details: ["SIC 68310 · Sheffield"] },
];

const LOOP = 24_000; // ms
const COL = 15;
const ROW = 18;
const TRAIL = 20; // rows a stream leaves lit behind it
const GLYPHS = "0123456789ABCDEFGHKLMNPRSTUVXYZ";
const SHADES = 24;

// Cards take turns, left then right. Two on the same side never overlap in time.
const CARDS = 8;
const CARD_MS = 5400;
const LINE_H = 16;
const HEIGHTS = [0.2, 0.34, 0.64, 0.7, 0.4, 0.14, 0.82, 0.5];

const hash = (a: number, b: number) => {
  const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
};
const ease = (v: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const shades = (rgb: string) => Array.from({ length: SHADES + 1 }, (_, i) => `rgba(${rgb},${(i / SHADES).toFixed(3)})`);
const TRAIL_INK = shades("30,74,186");
const HEAD_INK = shades("11,27,82");
const GLOW = shades("255,255,255");

/** `tall`: the homepage hero, which has room beside and below its card on a phone. */
export function RegisterField({ records, tall = false }: { records?: FieldRecord[]; tall?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const wake = useRef<() => void>(() => {});
  const data = JSON.stringify(records?.length ? records : TRADES);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const list: FieldRecord[] = JSON.parse(data);
    const streams = list.map((r) => `${r.title}${r.details.join("")}`.toUpperCase().replace(/[^A-Z0-9]/g, "") || GLYPHS);
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dots = document.createElement("canvas");
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, clock = 2600;
    let seen = true, still = calm, mono = "monospace";

    // How much of the pattern shows at a point: none behind the words.
    const shows = (x: number, y: number) => {
      // On a phone the words fill the width, so only the strip under them is used.
      if (w < 720) return tall ? 0.9 * ease(y / h, 0.5, 0.88) : 0.6 * ease(y, h - 44, h - 8);
      return (tall ? 0.4 + 0.6 * ease(y / h, 0, 0.4) : 0.25 + 0.75 * ease(y / h, 0, 0.55)) * ease(Math.abs(x - w / 2), 340, 470);
    };

    const size = () => {
      const box = canvas.getBoundingClientRect();
      w = box.width; h = box.height;
      still = calm || (w < 720 && !tall);
      dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = dots.width = Math.round(w * dpr);
      canvas.height = dots.height = Math.round(h * dpr);
      mono = getComputedStyle(canvas).fontFamily;
      const d = dots.getContext("2d");
      if (!d || !w || !h) return;
      d.scale(dpr, dpr);
      for (let y = ROW / 2; y < h; y += ROW) {
        for (let x = COL / 2; x < w; x += COL) {
          const on = shows(x, y);
          if (on < 0.03) continue;
          d.fillStyle = `rgba(255,255,255,${on * 0.85})`;
          d.beginPath();
          d.arc(x, y, 1.4, 0, 7);
          d.fill();
        }
      }
      draw();
      run();
    };

    const drawStreams = (turn: number) => {
      const span = Math.ceil(h / ROW) + TRAIL;
      ctx.font = `600 12px ${mono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (let c = 0; c * COL < w; c++) {
        const x = c * COL + COL / 2;
        if (shows(x, h) < 0.03) continue;
        const falls = 2 + Math.floor(hash(c, 3) * 3); // whole falls per loop
        const strength = 0.55 + hash(c, 5) * 0.45; // some columns sit further back
        const share = hash(c, 7) < 0.7 ? 2 : 1; // most columns carry two streams, half a fall apart
        for (let n = 0; n < share; n++) {
          const words = streams[Math.floor(hash(c, 1 + n * 20) * streams.length)];
          const start = Math.floor(hash(c, 2 + n * 20) * words.length);
          const reach = TRAIL * (0.5 + hash(c, 4 + n * 20) * 0.5);
          const head = ((hash(c, 6) + n / 2 + falls * turn) % 1) * span;
          for (let r = Math.max(0, Math.ceil(head - reach)); r <= head && r * ROW < h; r++) {
            const y = r * ROW + ROW / 2;
            const behind = head - r;
            const lit = shows(x, y) * strength * (1 - behind / reach) ** 1.1;
            if (lit < 0.03) continue;
            // One cell in four keeps changing, as if still being read.
            const churn = hash(c, r + 50) < 0.25 ? Math.floor(((turn + hash(r, c)) % 1) * 48) : 0;
            const ch = churn ? GLYPHS[Math.floor(hash(c * 31 + r, churn) * GLYPHS.length)] : words[(start + r) % words.length];
            // The leading cells glow, dying away over three rows.
            const glow = lit * Math.max(0, 1 - behind / 3);
            if (glow > 0.03) {
              ctx.fillStyle = GLOW[Math.round(glow * SHADES)];
              ctx.fillRect(x - COL / 2, y - ROW / 2, COL, ROW);
            }
            ctx.fillStyle = (behind < 1.2 ? HEAD_INK : TRAIL_INK)[Math.round(lit * SHADES)];
            ctx.fillText(ch, x, y);
          }
        }
      }
    };

    const fit = (words: string, room: number) => {
      if (ctx.measureText(words).width <= room) return words;
      let cut = words.length;
      while (cut > 1 && ctx.measureText(`${words.slice(0, cut)}…`).width > room) cut--;
      return `${words.slice(0, cut).trimEnd()}…`;
    };
    // Broken between words, onto as many as three lines.
    const wrap = (words: string, room: number) => {
      const lines: string[] = [];
      for (const word of words.split(" ")) {
        const longer = lines.length ? `${lines[lines.length - 1]} ${word}` : word;
        if (lines.length && (lines.length === 3 || ctx.measureText(longer).width <= room)) lines[lines.length - 1] = longer;
        else lines.push(word);
      }
      return lines.map((line) => fit(line, room));
    };
    // Letters settle from the left; the ones still to come are noise.
    const decode = (words: string, done: number, seed: number) => {
      const settled = Math.floor(done * words.length);
      if (settled >= words.length) return words;
      const step = Math.floor(clock / 60);
      return words.slice(0, settled) + [...words.slice(settled)].map((ch, i) => (ch === " " ? ch : GLYPHS[Math.floor(hash(seed + i, step) * GLYPHS.length)])).join("");
    };

    const drawCards = () => {
      const side = w / 2 - 370; // clear space beside the page's words
      const floor = tall ? h * 0.48 : h - 72; // the homepage's search card starts just below this
      const room = Math.min(250, side - 40);
      if (room < 150) return;
      for (let i = 0; i < CARDS; i++) {
        const age = (clock - (i * LOOP) / CARDS + LOOP) % LOOP;
        if (age > CARD_MS) continue;
        const show = ease(age, 0, 350) * (1 - ease(age, CARD_MS - 600, CARD_MS));
        if (show <= 0) continue;
        const record = list[i % list.length];
        const titleFont = `600 12px ${mono}`;
        const detailFont = `500 11px ${mono}`;
        ctx.font = titleFont;
        const title = wrap(record.title, room - 42);
        const titleW = Math.max(...title.map((line) => ctx.measureText(line).width));
        ctx.font = detailFont;
        const lines = record.details.flatMap((d) => wrap(d, room - 42));
        const width = Math.max(titleW, ...lines.map((line) => ctx.measureText(line).width)) + 42;
        const height = 18 + (title.length + lines.length) * LINE_H;
        const slack = side - 40 - width;
        const inset = 20 + Math.max(0, slack) * hash(i, 9);
        const x = i % 2 ? w - inset - width : inset;
        const y = Math.max(16, Math.min(floor - height, (tall ? floor : h) * HEIGHTS[i] - height / 2)) + (1 - ease(age, 0, 350)) * 6;

        ctx.globalAlpha = show;
        ctx.shadowColor = "rgba(28,56,130,0.22)";
        ctx.shadowBlur = 18 * dpr;
        ctx.shadowOffsetY = 6 * dpr;
        ctx.fillStyle = "#FFFFFF";
        ctx.beginPath();
        ctx.roundRect(x, y, width, height, 9);
        ctx.fill();
        ctx.shadowColor = "transparent";

        // The marker pings once as the record is matched.
        const ping = ease(age, 900, 1700);
        if (ping > 0 && ping < 1) {
          ctx.strokeStyle = `rgba(36,87,214,${0.5 * (1 - ping)})`;
          ctx.beginPath();
          ctx.arc(x + 16, y + 18, 3.5 + ping * 8, 0, 7);
          ctx.stroke();
        }
        ctx.fillStyle = age < 900 ? "#A9BFF8" : "#2457D6";
        ctx.beginPath();
        ctx.arc(x + 16, y + 18, 3.5, 0, 7);
        ctx.fill();

        ctx.textAlign = "left";
        ctx.font = titleFont;
        ctx.fillStyle = "#0B1730";
        title.forEach((line, n) => ctx.fillText(decode(line, (age - n * 120) / 900, i * 40 + n * 50), x + 28, y + 18 + n * LINE_H));
        ctx.font = detailFont;
        ctx.fillStyle = "#52617F";
        lines.forEach((line, n) => ctx.fillText(decode(line, (age - 250 - n * 120) / 900, i * 40 + 20 + n * 50), x + 28, y + 18 + (title.length + n) * LINE_H));
        ctx.globalAlpha = 1;
      }
    };

    const draw = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!w || !h) return;
      ctx.drawImage(dots, 0, 0);
      ctx.scale(dpr, dpr);
      drawStreams(clock / LOOP);
      drawCards();
    };

    const tick = (now: number) => {
      raf = 0;
      if (now - last >= 32) {
        clock = (clock + Math.min(64, now - last)) % LOOP;
        last = now;
        draw();
      }
      run();
    };
    const run = () => {
      if (raf || still || !seen || pausedRef.current) return;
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
  }, [data, tall]);

  return (
    <>
      <canvas ref={ref} className="field" aria-hidden="true" />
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
    </>
  );
}
