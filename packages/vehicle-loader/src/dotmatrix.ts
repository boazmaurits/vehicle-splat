import { FONT_5X7, GLYPH_H, GLYPH_W } from './font5x7';

export interface Destination {
  route?: string;
  lines: string[];
}

/** Width in columns reserved for the (right-aligned, 2x) route number. */
export const ROUTE_BLOCK_COLS = 36;
const ROUTE_GAP = 4;
const SPACE_W = 3;

/** Fold accents to ASCII; anything outside the font becomes a space. */
function normalize(s: string): string {
  const folded = s.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return [...folded].map((c) => (FONT_5X7[c] ? c : ' ')).join('');
}

const glyphW = (c: string, scale: number) => (c === ' ' ? SPACE_W : GLYPH_W) * scale;
const textWidth = (t: string, scale: number, spacing: number) =>
  [...t].reduce((w, c) => w + glyphW(c, scale), 0) + Math.max(0, t.length - 1) * spacing * scale;

/** Condense (spacing 1 -> 0) if too wide, then truncate. Returns the text to draw and its spacing. */
function fit(text: string, maxW: number, scale: number): { text: string; spacing: number } {
  let t = text;
  if (textWidth(t, scale, 1) <= maxW) return { text: t, spacing: 1 };
  if (textWidth(t, scale, 0) <= maxW) return { text: t, spacing: 0 };
  while (t.length > 0 && textWidth(t, scale, 0) > maxW) t = t.slice(0, -1);
  return { text: t, spacing: 0 };
}

function blit(out: Uint8Array, cols: number, rows: number, t: string, x0: number, y0: number, scale: number, spacing: number) {
  let x = x0;
  for (const c of t) {
    const g = FONT_5X7[c];
    if (c !== ' ') {
      for (let r = 0; r < GLYPH_H; r++) {
        for (let b = 0; b < GLYPH_W; b++) {
          if (!((g[r] >> (GLYPH_W - 1 - b)) & 1)) continue;
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) {
              const px = x + b * scale + dx, py = y0 + r * scale + dy;
              if (px >= 0 && px < cols && py >= 0 && py < rows) out[py * cols + px] = 1;
            }
          }
        }
      }
    }
    x += glyphW(c, scale) + spacing * scale;
  }
}

/** Rasterize to cols*rows dots (row-major, 1 = lit). */
export function rasterizeDestination(d: Destination, cols: number, rows: number): Uint8Array {
  const out = new Uint8Array(cols * rows);
  const route = normalize(d.route ?? '').trim();
  const lines = d.lines.slice(0, 2).map(normalize);

  let textX = 0;
  if (route) {
    const scale = rows >= GLYPH_H * 2 ? 2 : 1;
    const f = fit(route, Math.min(ROUTE_BLOCK_COLS, cols), scale);
    const w = textWidth(f.text, scale, f.spacing);
    blit(out, cols, rows, f.text, Math.min(ROUTE_BLOCK_COLS, cols) - w, Math.floor((rows - GLYPH_H * scale) / 2), scale, f.spacing);
    textX = ROUTE_BLOCK_COLS + ROUTE_GAP;
  }
  const maxW = Math.max(0, cols - textX);
  const top = lines.length === 2 ? Math.floor((rows - GLYPH_H * 2) / 2) : Math.floor((rows - GLYPH_H) / 2);
  lines.forEach((line, i) => {
    const f = fit(line, maxW, 1);
    blit(out, cols, rows, f.text, textX, top + i * GLYPH_H, 1, f.spacing);
  });
  return out;
}
