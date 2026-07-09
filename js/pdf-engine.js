import * as pdfjsLib from './vendor/pdf.min.mjs';
import { groupItems, needsTranslation } from './blocks.js';
import { fitText } from './fit-text.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;

const SCALE = 2;
const FONT = '"Noto Sans TC","Microsoft JhengHei","PingFang TC","Hiragino Sans",Meiryo,sans-serif';

export async function loadPdf(arrayBuffer) {
  return pdfjsLib.getDocument({ data: arrayBuffer }).promise;
}

// Scanned/image PDF → almost no text layer in the first pages.
export async function isScanned(pdf) {
  const n = Math.min(3, pdf.numPages);
  let chars = 0;
  for (let i = 1; i <= n; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    chars += tc.items.reduce((s, it) => s + (it.str || '').trim().length, 0);
  }
  return chars < 20;
}

function sampleBackground(ctx, x, y, w, h, cw, chh) {
  // median color of sample points on a ring just outside the rect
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
  const med = (a) => a.sort((x1, x2) => x1 - x2)[a.length >> 1];
  return `rgb(${med(rs)},${med(gs)},${med(bs)})`;
}

function sampleTextColor(ctx, x, y, w, h, cw, chh) {
  // darkest-quartile average inside the rect (text pixels are the dark minority)
  const cx = Math.max(0, Math.round(x)), cy = Math.max(0, Math.round(y));
  const ww = Math.min(Math.round(w), cw - cx), hh = Math.min(Math.round(h), chh - cy);
  if (ww < 2 || hh < 2) return '#222';
  const data = ctx.getImageData(cx, cy, ww, hh).data;
  const px = [];
  for (let i = 0; i < data.length; i += 4 * 7) { // stride sampling
    px.push([data[i], data[i + 1], data[i + 2], data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114]);
  }
  px.sort((a, b) => a[3] - b[3]);
  const q = px.slice(0, Math.max(1, px.length >> 2));
  const avg = (k) => Math.round(q.reduce((s, p) => s + p[k], 0) / q.length);
  return `rgb(${avg(0)},${avg(1)},${avg(2)})`;
}

// Render one page, translate its blocks in place, return canvas + page size (pt).
export async function processPage(pdf, pageNo, translateLines, srcLang, dstLang) {
  const page = await pdf.getPage(pageNo);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = document.createElement('canvas');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;

  const tc = await page.getTextContent();
  const pageW = page.view[2] - page.view[0];
  const pageH = page.view[3] - page.view[1]; // PDF-space height
  const blocks = groupItems(tc.items).filter((b) => needsTranslation(b.text));

  if (blocks.length) {
    const translated = await translateLines(blocks.map((b) => b.text), srcLang, dstLang);
    blocks.forEach((b, i) => {
      // PDF space (y up, y=bottom) → canvas space (y down, y=top)
      const pad = 2;
      const x = b.x * SCALE - pad;
      const y = (pageH - b.y - b.h) * SCALE - pad;
      const w = b.w * SCALE + pad * 2;
      const h = b.h * SCALE + pad * 2;

      const textColor = sampleTextColor(ctx, x, y, w, h, canvas.width, canvas.height);
      ctx.fillStyle = sampleBackground(ctx, x, y, w, h, canvas.width, canvas.height);
      ctx.fillRect(x, y, w, h);

      const startSize = b.fontSize * SCALE;
      const measurerAt = (size) => { ctx.font = `${size}px ${FONT}`; return (s) => ctx.measureText(s).width; };
      const { size, lines } = fitText(translated[i] ?? b.text, w - pad * 2, h, startSize, 7, measurerAt);
      ctx.font = `${size}px ${FONT}`;
      ctx.fillStyle = textColor;
      ctx.textBaseline = 'top';
      lines.forEach((line, li) => ctx.fillText(line, x + pad, y + pad + li * size * 1.15));
    });
  }

  return { canvas, wPt: pageW, hPt: pageH };
}

// Assemble processed pages into a downloadable PDF blob.
export function assemblePdf(pages) {
  const { jsPDF } = window.jspdf;
  let doc = null;
  for (const p of pages) {
    const orient = p.wPt >= p.hPt ? 'l' : 'p';
    if (!doc) doc = new jsPDF({ unit: 'pt', format: [p.wPt, p.hPt], orientation: orient });
    else doc.addPage([p.wPt, p.hPt], orient);
    doc.addImage(p.canvas.toDataURL('image/jpeg', 0.85), 'JPEG', 0, 0, p.wPt, p.hPt);
  }
  return doc.output('blob');
}
