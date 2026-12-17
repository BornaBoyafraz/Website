import { BUILDING_BY_ID, SIGN_SLOTS, type SignSlot } from "@/lib/city";
import type { CityProject } from "@/lib/cityProjects";
import type { NameSpot } from "./shots";

/** Canvas pixels per photo unit for the sign artwork. */
const RES = 2.2;
const CAP = 0.72; // cap height of Bungee, in ems
const PLATE = "#12141f";

export type PlacedSign = {
  project: CityProject;
  slot: SignSlot;
  lines: string[];
  /** Clickable area in photo units */
  box: { x: number; y: number; w: number; h: number };
};

export function placeSigns(projects: CityProject[]): PlacedSign[] {
  const slots = new Map(SIGN_SLOTS.map((s) => [s.id, s]));
  return projects.flatMap((project) => {
    const slot = project.slot ? slots.get(project.slot) : undefined;
    if (!slot) return [];
    const lines =
      slot.oneLine || slot.mount === "blade"
        ? [project.sign.join(" ")]
        : project.sign;
    const h = slot.cap * (lines.length * 1.28 + 0.55);
    const box =
      slot.mount === "blade"
        ? { x: slot.x - slot.cap, y: slot.y - slot.w / 2, w: slot.cap * 2, h: slot.w }
        : { x: slot.x - slot.w / 2, y: slot.y - h / 2, w: slot.w, h };
    return [{ project, slot, lines, box }];
  });
}

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

/**
 * Paints every project's sign onto one transparent sheet that shares the
 * photo's coordinates, plus a small lookup sheet saying which plane and
 * building each sign belongs to, so nearer buildings can hide it.
 */
export function paintSigns(signs: PlacedSign[], family: string) {
  const art = canvas(1800 * RES, 1200 * RES);
  const ctx = art.getContext("2d")!;
  ctx.scale(RES, RES);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "center";

  const lookup = canvas(900, 600);
  const lk = lookup.getContext("2d", { willReadFrequently: true })!;
  lk.imageSmoothingEnabled = false;

  for (const { project, slot, lines, box } of signs) {
    const building = BUILDING_BY_ID.get(slot.id)!;
    const pad = 16;
    lk.fillStyle = `rgb(${building.layer * 80}, ${building.index * 10}, 0)`;
    lk.fillRect(
      Math.round((box.x - pad) / 2),
      Math.round((box.y - pad) / 2),
      Math.round((box.w + pad * 2) / 2),
      Math.round((box.h + pad * 2 + (slot.roof ? slot.roof - box.y - box.h : 0)) / 2)
    );

    if (slot.mount === "blade") {
      paintBlade(ctx, lines[0], project.color, slot, family);
      continue;
    }

    const measure = (size: number) => {
      ctx.font = `${size}px ${family}`;
      return Math.max(...lines.map((l) => ctx.measureText(l).width));
    };
    const inner = slot.mount === "face" ? slot.w - slot.cap * 0.9 : slot.w;
    const size = Math.min(slot.cap / CAP, (100 * inner) / measure(100));
    const cap = size * CAP;
    const gap = cap * 0.34;
    const width = measure(size);
    const total = lines.length * cap + (lines.length - 1) * gap;

    if (slot.mount === "face") {
      const px = cap * 0.62;
      const py = cap * 0.5;
      ctx.fillStyle = PLATE;
      ctx.fillRect(slot.x - width / 2 - px, slot.y - total / 2 - py, width + px * 2, total + py * 2);
      ctx.strokeStyle = project.color;
      ctx.lineWidth = 1;
      ctx.strokeRect(slot.x - width / 2 - px + 1.6, slot.y - total / 2 - py + 1.6, width + px * 2 - 3.2, total + py * 2 - 3.2);
    } else if (slot.roof) {
      // steel legs and rails behind free-standing letters
      ctx.strokeStyle = "#1b1e2b";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      const n = Math.max(3, Math.round(width / 22));
      for (let i = 0; i <= n; i++) {
        const x = slot.x - width / 2 + (width * i) / n;
        ctx.moveTo(x, slot.y - total / 2 + 1);
        ctx.lineTo(x, slot.roof + 2);
        if (i < n) ctx.lineTo(x + width / n, slot.y + total / 2);
      }
      for (const y of [slot.y - total / 4, slot.y + total / 2 + 1.5]) {
        ctx.moveTo(slot.x - width / 2 - 2, y);
        ctx.lineTo(slot.x + width / 2 + 2, y);
      }
      ctx.stroke();
    }

    lines.forEach((line, i) => {
      const y = slot.y - total / 2 + cap + i * (cap + gap);
      if (slot.mount === "roof") {
        ctx.lineJoin = "round";
        ctx.strokeStyle = PLATE;
        ctx.lineWidth = cap * 0.26;
        ctx.strokeText(line, slot.x + cap * 0.06, y + cap * 0.08);
      }
      ctx.fillStyle = project.color;
      ctx.fillText(line, slot.x, y);
    });
  }
  return { art, lookup };
}

/** Letters stacked down the side of a tower, like an old hotel sign. */
function paintBlade(
  ctx: CanvasRenderingContext2D,
  text: string,
  color: string,
  slot: SignSlot,
  family: string
) {
  const letters = Array.from(text);
  const step = slot.w / letters.length;
  const cap = Math.min(slot.cap, step * 0.8);
  ctx.font = `${cap / CAP}px ${family}`;
  const half = cap * 0.86;
  ctx.fillStyle = PLATE;
  ctx.fillRect(slot.x - half, slot.y - slot.w / 2, half * 2, slot.w);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(slot.x - half + 2, slot.y - slot.w / 2 + 2, half * 2 - 4, slot.w - 4);
  ctx.fillStyle = color;
  letters.forEach((letter, i) => {
    ctx.fillText(letter, slot.x, slot.y - slot.w / 2 + step * (i + 0.5) + cap / 2);
  });
}

export type NameArt = { art: HTMLCanvasElement; rect: [number, number, number, number] };

/**
 * The name, sized to stand behind the skyline. On wide screens the CN Tower
 * falls between first and last name; on phones the two lines stack to the left
 * of it, starting at `left`.
 */
export function paintName({ left, top }: NameSpot, family: string): NameArt {
  const tower = 1034;
  const probe = canvas(1, 1).getContext("2d")!;
  probe.font = `100px ${family}`;
  const width = (text: string) => probe.measureText(text).width / 100;

  let rect: NameArt["rect"];
  let lines: { text: string; size: number; x: number; y: number; align: CanvasTextAlign }[];
  if (left === null) {
    // On short screens it hangs lower and smaller, so it clears both the top
    // of the view and the towers.
    const full = Math.min(850 / width("BORNA B."), 560 / width("AFRAZ"));
    const size = Math.min(full, Math.max(full * 0.68, (318 - top) / CAP));
    const y = Math.max(262, top + size * CAP);
    rect = [40, y - 172, 1780, y + 58];
    lines = [
      { text: "BORNA B.", size, x: 926, y, align: "right" },
      { text: "AFRAZ", size, x: 1192, y, align: "left" },
    ];
  } else {
    const first = (tower - left) / width("BORNA B.");
    const second = (tower - left) / width("AFRAZ");
    const y = top + first * CAP;
    const y2 = y + second * CAP + first * 0.16;
    rect = [left - 30, top - 30, tower + 30, y2 + 40];
    lines = [
      { text: "BORNA B.", size: first, x: left, y, align: "left" },
      { text: "AFRAZ", size: second, x: left, y: y2, align: "left" },
    ];
  }

  const res = left === null ? 2 : 3;
  const art = canvas((rect[2] - rect[0]) * res, (rect[3] - rect[1]) * res);
  const ctx = art.getContext("2d")!;
  ctx.scale(res, res);
  ctx.translate(-rect[0], -rect[1]);
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "alphabetic";
  for (const line of lines) {
    ctx.font = `${line.size}px ${family}`;
    ctx.textAlign = line.align;
    ctx.fillText(line.text, line.x, line.y);
  }
  return { art, rect };
}
