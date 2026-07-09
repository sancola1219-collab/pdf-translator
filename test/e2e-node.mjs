// Headless E2E: run the real page pipeline (pdfjs-dist + node canvas) with the
// real translation chain against test/fixtures/sample.pdf, save PNGs for visual QA.
// Usage: node test/e2e-node.mjs [dstLang] [maxPages] [outDir]
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createCanvas, Path2D, DOMMatrix, ImageData } from '@napi-rs/canvas';
globalThis.Path2D = Path2D;
globalThis.DOMMatrix = DOMMatrix;
globalThis.ImageData = ImageData;
const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
import { groupItems, needsTranslation } from '../js/blocks.js';
import { fitText } from '../js/fit-text.js';
import { createTranslator } from '../js/translator.js';

const dst = process.argv[2] || 'en';
const maxPages = Number(process.argv[3] || 3);
const outDir = process.argv[4] || 'test/e2e-out';
mkdirSync(outDir, { recursive: true });

const SCALE = 2;
const FONT = 'sans-serif';

// --- same math as js/pdf-engine.js, node-canvas flavored ---
function sampleBackground(ctx, x, y, w, h, cw, chh) {
  const pts = [];
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, Math.round(v)));
  for (let i = 0; i <= 10; i++) {
    pts.push([x + (w * i) / 10, y - 3], [x + (w * i) / 10, y + h + 3]);
    pts.push([x - 3, y + (h * i) / 10], [x + w + 3, y + (h * i) / 10]);
  }
  const rs = [], gs = [], bs = [];
  for (const [px, py] of pts) {
    const d = ctx.getImageData(clamp(px, cw), clamp(py, chh), 1, 1).data;
    rs.push(d[0]); gs.push(d[1]); bs.push(d[2]);
  }
  const med = (a) => a.sort((p, q) => p - q)[a.length >> 1];
  return `rgb(${med(rs)},${med(gs)},${med(bs)})`;
}
function sampleTextColor(ctx, x, y, w, h, cw, chh) {
  const cx = Math.max(0, Math.round(x)), cy = Math.max(0, Math.round(y));
  const ww = Math.min(Math.round(w), cw - cx), hh = Math.min(Math.round(h), chh - cy);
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

const data = new Uint8Array(await readFile('test/fixtures/sample.pdf'));
const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
console.log('pages:', pdf.numPages);
const translator = createTranslator({});

for (let i = 1; i <= Math.min(maxPages, pdf.numPages); i++) {
  const page = await pdf.getPage(i);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;

  const tc = await page.getTextContent();
  const pageH = page.view[3] - page.view[1];
  const blocks = groupItems(tc.items).filter((b) => needsTranslation(b.text));
  console.log(`page ${i}: ${blocks.length} translatable blocks`);
  if (blocks.length) {
    const translated = await translator.translateLines(blocks.map((b) => b.text), 'auto', dst);
    blocks.forEach((b, k) => {
      const pad = 2;
      const x = b.x * SCALE - pad;
      const y = (pageH - b.y - b.h) * SCALE - pad;
      const w = b.w * SCALE + pad * 2;
      const h = b.h * SCALE + pad * 2;
      const textColor = sampleTextColor(ctx, x, y, w, h, canvas.width, canvas.height);
      ctx.fillStyle = sampleBackground(ctx, x, y, w, h, canvas.width, canvas.height);
      ctx.fillRect(x, y, w, h);
      const measurerAt = (size) => { ctx.font = `${size}px ${FONT}`; return (s) => ctx.measureText(s).width; };
      const { size, lines } = fitText(translated[k] ?? b.text, w - pad * 2, h, b.fontSize * SCALE, 7, measurerAt);
      ctx.font = `${size}px ${FONT}`;
      ctx.fillStyle = textColor;
      ctx.textBaseline = 'top';
      lines.forEach((line, li) => ctx.fillText(line, x + pad, y + pad + li * size * 1.15));
    });
    console.log('  sample:', JSON.stringify(blocks[0].text.slice(0, 40)), '→', JSON.stringify((translated[0] || '').slice(0, 60)));
  }
  writeFileSync(`${outDir}/page-${i}.png`, canvas.toBuffer('image/png'));
  console.log(`  saved ${outDir}/page-${i}.png`);
}
console.log('E2E DONE');
