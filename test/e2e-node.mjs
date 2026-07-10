// Headless E2E: run the real page pipeline (pdfjs-dist + node canvas) with the
// real translation chain against test/fixtures/sample.pdf, save PNGs for visual QA,
// then build the editable PPTX and verify its structure.
// Usage: node test/e2e-node.mjs [dstLang] [maxPages] [outDir]
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { createCanvas, Path2D, DOMMatrix, ImageData } from '@napi-rs/canvas';
globalThis.Path2D = Path2D;
globalThis.DOMMatrix = DOMMatrix;
globalThis.ImageData = ImageData;
const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
import { groupItems, needsTranslation } from '../js/blocks.js';
import { blockGeometry, eraseBlock, drawTranslated } from '../js/paint.js';
import { rgbToHex, pxBoxToInches } from '../js/pptx-coords.js';
import { createTranslator } from '../js/translator.js';

const dst = process.argv[2] || 'en';
const maxPages = Number(process.argv[3] || 3);
const outDir = process.argv[4] || 'test/e2e-out';
mkdirSync(outDir, { recursive: true });

const SCALE = 2;
const FONT = 'sans-serif';

const data = new Uint8Array(await readFile('test/fixtures/sample.pdf'));
const pdf = await pdfjsLib.getDocument({ data, useSystemFonts: true }).promise;
console.log('pages:', pdf.numPages);
const translator = createTranslator({});

const pagesOut = [];
for (let i = 1; i <= Math.min(maxPages, pdf.numPages); i++) {
  const page = await pdf.getPage(i);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = createCanvas(viewport.width, viewport.height);
  const ctx = canvas.getContext('2d');
  await page.render({ canvasContext: ctx, viewport }).promise;

  const tc = await page.getTextContent();
  const pageW = page.view[2] - page.view[0];
  const pageH = page.view[3] - page.view[1];
  const blocks = groupItems(tc.items).filter((b) => needsTranslation(b.text));
  console.log(`page ${i}: ${blocks.length} translatable blocks`);

  let cleanImage;
  const textBoxes = [];
  if (blocks.length) {
    const translated = await translator.translateLines(blocks.map((b) => b.text), 'auto', dst);

    const geoms = blocks.map((b) => blockGeometry(b, pageH, SCALE));
    const colors = geoms.map((g) => eraseBlock(ctx, g, canvas.width, canvas.height));
    cleanImage = 'data:image/jpeg;base64,' + canvas.toBuffer('image/jpeg', 85).toString('base64');

    blocks.forEach((b, k) => {
      const text = translated[k] ?? b.text;
      const sizePx = drawTranslated(ctx, geoms[k], text, b.fontSize * SCALE, colors[k].textColor, FONT);
      textBoxes.push({
        text,
        ...pxBoxToInches(geoms[k], SCALE),
        sizePt: sizePx / SCALE,
        color: rgbToHex(colors[k].textColor),
      });
    });
    console.log('  sample:', JSON.stringify(blocks[0].text.slice(0, 40)), '→', JSON.stringify((translated[0] || '').slice(0, 60)));
  } else {
    cleanImage = 'data:image/jpeg;base64,' + canvas.toBuffer('image/jpeg', 85).toString('base64');
  }

  pagesOut.push({ canvas, wPt: pageW, hPt: pageH, cleanImage, textBoxes });
  writeFileSync(`${outDir}/page-${i}.png`, canvas.toBuffer('image/png'));
  console.log(`  saved ${outDir}/page-${i}.png`);
}

// ---- PPTX assertions ----
const { default: PptxGenJS } = await import('pptxgenjs');
const { buildPptx } = await import('../js/pptx-export.js');
const blob = await buildPptx(pagesOut, PptxGenJS);
const buf = Buffer.from(await blob.arrayBuffer());
writeFileSync(`${outDir}/out.pptx`, buf);

const { default: JSZip } = await import('jszip');
const zip = await JSZip.loadAsync(buf);
const slide1 = await zip.file('ppt/slides/slide1.xml').async('string');
if (!slide1.includes('<p:pic')) throw new Error('slide1 missing background image');
const firstText = pagesOut[0].textBoxes[0]?.text.slice(0, 12);
if (firstText && !slide1.includes(firstText.replace(/&/g, '&amp;').slice(0, 8)))
  throw new Error('slide1 missing translated text box content');
const slideCount = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length;
if (slideCount !== pagesOut.length) throw new Error(`expected ${pagesOut.length} slides, got ${slideCount}`);
console.log(`PPTX OK: ${slideCount} slides, text boxes present, saved ${outDir}/out.pptx`);
console.log('E2E DONE');
