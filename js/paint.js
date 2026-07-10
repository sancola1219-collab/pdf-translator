import { fitText } from './fit-text.js';

// Block (PDF pt, y-up bottom) → canvas-px rect (y-down top), inflated by pad.
export function blockGeometry(b, pageHPt, scale, pad = 2) {
  return {
    x: b.x * scale - pad,
    y: (pageHPt - b.y - b.h) * scale - pad,
    w: b.w * scale + pad * 2,
    h: b.h * scale + pad * 2,
    pad,
  };
}

export function sampleBackground(ctx, { x, y, w, h }, cw, ch) {
  const pts = [];
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, Math.round(v)));
  for (let i = 0; i <= 10; i++) {
    pts.push([x + (w * i) / 10, y - 3], [x + (w * i) / 10, y + h + 3]);
    pts.push([x - 3, y + (h * i) / 10], [x + w + 3, y + (h * i) / 10]);
  }
  const rs = [], gs = [], bs = [];
  for (const [px, py] of pts) {
    const d = ctx.getImageData(clamp(px, cw), clamp(py, ch), 1, 1).data;
    rs.push(d[0]); gs.push(d[1]); bs.push(d[2]);
  }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return `rgb(${med(rs)},${med(gs)},${med(bs)})`;
}

export function sampleTextColor(ctx, { x, y, w, h }, cw, ch) {
  const cx = Math.max(0, Math.round(x)), cy = Math.max(0, Math.round(y));
  const ww = Math.min(Math.round(w), cw - cx), hh = Math.min(Math.round(h), ch - cy);
  if (ww < 2 || hh < 2) return '#222';
  const data = ctx.getImageData(cx, cy, ww, hh).data;
  const px = [];
  for (let i = 0; i < data.length; i += 4 * 7)
    px.push([data[i], data[i + 1], data[i + 2], data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114]);
  px.sort((a, b) => a[3] - b[3]);
  const q = px.slice(0, Math.max(1, px.length >> 2));
  const avg = (k) => Math.round(q.reduce((s, p) => s + p[k], 0) / q.length);
  return `rgb(${avg(0)},${avg(1)},${avg(2)})`;
}

// Sample colors then cover the rect with background. Returns colors for phase 2.
export function eraseBlock(ctx, g, cw, ch) {
  const textColor = sampleTextColor(ctx, g, cw, ch);
  const bg = sampleBackground(ctx, g, cw, ch);
  ctx.fillStyle = bg;
  ctx.fillRect(g.x, g.y, g.w, g.h);
  return { textColor, bg };
}

// Draw translated text into an erased rect. Returns the fitted px font size.
export function drawTranslated(ctx, g, text, startSizePx, textColor, font) {
  const measurerAt = (size) => { ctx.font = `${size}px ${font}`; return (s) => ctx.measureText(s).width; };
  const { size, lines } = fitText(text, g.w - g.pad * 2, g.h, startSizePx, 7, measurerAt);
  ctx.font = `${size}px ${font}`;
  ctx.fillStyle = textColor;
  ctx.textBaseline = 'top';
  lines.forEach((line, li) => ctx.fillText(line, g.x + g.pad, g.y + g.pad + li * size * 1.15));
  return size;
}
