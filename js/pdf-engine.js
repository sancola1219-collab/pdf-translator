import * as pdfjsLib from './vendor/pdf.min.mjs';
import { groupItems, needsTranslation } from './blocks.js';
import { blockGeometry, eraseBlock, drawTranslated } from './paint.js';
import { rgbToHex, pxBoxToInches } from './pptx-coords.js';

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

// Render one page, translate its blocks in place.
// Returns { canvas, wPt, hPt, cleanImage, textBoxes }:
//   cleanImage — JPEG dataURL of the page with original text erased (PPTX background)
//   textBoxes  — [{ text, x, y, w, h (inches), sizePt, color }] for editable PPTX text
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
  const pageH = page.view[3] - page.view[1];
  const blocks = groupItems(tc.items).filter((b) => needsTranslation(b.text));

  let cleanImage;
  const textBoxes = [];
  if (blocks.length) {
    const translated = await translateLines(blocks.map((b) => b.text), srcLang, dstLang);

    // phase 1: erase every block, keep sampled colors
    const geoms = blocks.map((b) => blockGeometry(b, pageH, SCALE));
    const colors = geoms.map((g) => eraseBlock(ctx, g, canvas.width, canvas.height));

    // snapshot for PPTX background (text gone, translation not yet drawn)
    cleanImage = canvas.toDataURL('image/jpeg', 0.85);

    // phase 2: draw translated text; record editable text boxes
    blocks.forEach((b, i) => {
      const text = translated[i] ?? b.text;
      const sizePx = drawTranslated(ctx, geoms[i], text, b.fontSize * SCALE, colors[i].textColor, FONT);
      textBoxes.push({
        text,
        ...pxBoxToInches(geoms[i], SCALE),
        sizePt: sizePx / SCALE,
        color: rgbToHex(colors[i].textColor),
      });
    });
  } else {
    cleanImage = canvas.toDataURL('image/jpeg', 0.85);
  }

  return { canvas, wPt: pageW, hPt: pageH, cleanImage, textBoxes };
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
