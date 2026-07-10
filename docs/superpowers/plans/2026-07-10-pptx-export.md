# Editable PPTX Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After translation, users can download an editable PPTX (erased-text page image as slide background + real text boxes with the translated text) alongside the existing image PDF.

**Architecture:** Split the per-block "erase + draw" in `processPage` into two phases: erase ALL blocks → snapshot `cleanImage` (JPEG dataURL) → draw translated text (for the PDF/thumbnails) while recording `textBoxes` (position/size/color/text). Shared canvas paint logic moves to a new `js/paint.js` used by both the browser engine and the Node E2E harness (removing today's duplication). A new `js/pptx-export.js` builds the PPTX with PptxGenJS.

**Tech Stack:** Existing stack + PptxGenJS 3.12 (vendored UMD for browser, npm dev-dep for Node E2E), jszip (dev-dep, to inspect generated pptx in tests).

**Working directory:** `C:\Users\凱凱\Desktop\pdf-translator` (deployed repo `sancola1219-collab/pdf-translator`, GitHub Pages on main).

**Environment notes:** Windows Git Bash; `python` on PATH is broken — use Node 24. `gh` CLI authenticated as `sancola1219-collab`.

## File Structure

```
js/pptx-coords.js    # NEW  pure: rgb→hex, canvas-px box→inches      [unit-tested]
js/paint.js          # NEW  canvas-agnostic: geometry, erase, draw    (used by engine + E2E)
js/pptx-export.js    # NEW  buildPptx(pages) → Promise<Blob>
js/pdf-engine.js     # MOD  two-phase processPage → {canvas,wPt,hPt,cleanImage,textBoxes}
js/app.js            # MOD  PPT download button handler
index.html           # MOD  button + pptxgen script tag
js/vendor/pptxgen.bundle.js  # NEW  vendored UMD
test/pptx-coords.test.mjs    # NEW
test/e2e-node.mjs    # MOD  use paint.js; also emit .pptx and assert its XML
```

---

### Task 1: pptx-coords module (pure logic, TDD)

**Files:**
- Create: `js/pptx-coords.js`
- Test: `test/pptx-coords.test.mjs`

- [ ] **Step 1: Write the failing tests**

`test/pptx-coords.test.mjs`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToHex, pxBoxToInches } from '../js/pptx-coords.js';

test('rgbToHex converts rgb() strings', () => {
  assert.equal(rgbToHex('rgb(10,127,116)'), '0A7F74');
  assert.equal(rgbToHex('rgb(0, 0, 0)'), '000000');
  assert.equal(rgbToHex('rgb(255,255,255)'), 'FFFFFF');
});

test('rgbToHex passes through hex forms', () => {
  assert.equal(rgbToHex('#222'), '222222');
  assert.equal(rgbToHex('#0a7f74'), '0A7F74');
});

test('rgbToHex falls back to dark gray on garbage', () => {
  assert.equal(rgbToHex('weird'), '222222');
});

test('pxBoxToInches divides by scale*72 (canvas px → inches)', () => {
  // 144 px at scale 2 = 72 pt = 1 inch
  assert.deepEqual(pxBoxToInches({ x: 144, y: 288, w: 720, h: 72 }, 2),
    { x: 1, y: 2, w: 5, h: 0.5 });
});
```

- [ ] **Step 2: Run tests, verify fail**

Run: `node --test test/pptx-coords.test.mjs` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `js/pptx-coords.js`**

```js
// 'rgb(r,g,b)' or '#abc'/'#aabbcc' → 'RRGGBB' (PptxGenJS color format, no '#').
export function rgbToHex(color) {
  const m = color.match(/rgb\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)\)/);
  if (m) {
    return m.slice(1, 4)
      .map((n) => Number(n).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
  }
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    return h.toUpperCase();
  }
  return '222222';
}

// Canvas-pixel box (rendered at `scale`) → PowerPoint inches (72 pt per inch).
export function pxBoxToInches({ x, y, w, h }, scale) {
  const k = scale * 72;
  return { x: x / k, y: y / k, w: w / k, h: h / k };
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `node --test test/pptx-coords.test.mjs` — Expected: 4 pass.

- [ ] **Step 5: Commit**

```bash
git add js/pptx-coords.js test/pptx-coords.test.mjs && git commit -m "feat: pptx coordinate and color conversion helpers"
```

---

### Task 2: Extract shared paint module; two-phase processPage

**Files:**
- Create: `js/paint.js`
- Modify: `js/pdf-engine.js` (replace in-file samplers and per-block erase+draw)
- Modify: `test/e2e-node.mjs` (drop duplicated samplers, use paint.js, verify parity)

- [ ] **Step 1: Create `js/paint.js`** (moved from pdf-engine.js + e2e duplicate, unchanged math)

```js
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
```

- [ ] **Step 2: Rewrite `js/pdf-engine.js` to use paint.js with two phases**

Replace the whole file body of `processPage` and delete the now-moved sampler functions; imports at top become:

```js
import * as pdfjsLib from './vendor/pdf.min.mjs';
import { groupItems, needsTranslation } from './blocks.js';
import { blockGeometry, eraseBlock, drawTranslated } from './paint.js';
import { rgbToHex, pxBoxToInches } from './pptx-coords.js';
```

New `processPage` (loadPdf/isScanned/assemblePdf stay unchanged):

```js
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

  let cleanImage = null;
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
```

- [ ] **Step 3: Update `test/e2e-node.mjs` to reuse paint.js**

Replace its local `sampleBackground`/`sampleTextColor` and per-block loop with the same two-phase calls (imports `blockGeometry, eraseBlock, drawTranslated` from `../js/paint.js`, `rgbToHex, pxBoxToInches` from `../js/pptx-coords.js`), collecting `textBoxes` and `cleanImage` exactly as in Step 2 (node canvas instead of document.createElement). Keep the PNG output.

- [ ] **Step 4: Regression — unit suite + headless E2E**

Run: `node --test test/pptx-coords.test.mjs test/fit-text.test.mjs test/blocks.test.mjs test/translator.test.mjs`
Expected: all pass.
Run: `node test/e2e-node.mjs en 2`
Expected: completes; view `test/e2e-out/page-2.png` and confirm translated text still renders in place (parity with pre-refactor output).

- [ ] **Step 5: Commit**

```bash
git add js/paint.js js/pdf-engine.js test/e2e-node.mjs
git commit -m "refactor: shared paint module; two-phase erase/snapshot in processPage"
```

---

### Task 3: pptx-export module + vendor + UI wiring

**Files:**
- Create: `js/pptx-export.js`
- Create: `js/vendor/pptxgen.bundle.js`
- Modify: `index.html`, `js/app.js`

- [ ] **Step 1: Vendor PptxGenJS**

```bash
cd "C:/Users/凱凱/Desktop/pdf-translator"
curl -sL --retry 3 -o js/vendor/pptxgen.bundle.js https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js
head -c 80 js/vendor/pptxgen.bundle.js && ls -la js/vendor/pptxgen.bundle.js
```
Expected: file > 300 KB, header shows jszip/pptxgen banner (not an HTML error page). Fallback: `https://unpkg.com/pptxgenjs@3.12.0/dist/pptxgen.bundle.js`.

- [ ] **Step 2: Create `js/pptx-export.js`**

```js
// Build an editable PPTX: per page, the erased-text image as background and
// real text boxes with translated text. `PptxGenJSCtor` injectable for Node tests.
export async function buildPptx(pages, PptxGenJSCtor = window.PptxGenJS) {
  const pptx = new PptxGenJSCtor();
  const wIn = pages[0].wPt / 72, hIn = pages[0].hPt / 72;
  pptx.defineLayout({ name: 'PAGE', width: wIn, height: hIn });
  pptx.layout = 'PAGE';

  for (const p of pages) {
    const slide = pptx.addSlide();
    slide.addImage({ data: p.cleanImage, x: 0, y: 0, w: wIn, h: hIn });
    for (const tb of p.textBoxes) {
      slide.addText(tb.text, {
        x: tb.x, y: tb.y, w: tb.w, h: tb.h,
        fontSize: Math.max(4, Math.round(tb.sizePt)),
        color: tb.color,
        align: 'left', valign: 'top',
        fit: 'shrink', margin: 0, wrap: true,
      });
    }
  }
  return pptx.write('blob');
}
```
(Mixed page sizes: layout follows page 1; later pages stretch to it — uniform-size reports are the norm, noted in spec limits.)

- [ ] **Step 3: Wire UI**

`index.html` — result section gains a button after the PDF one, and the pptxgen script loads before app.js:
```html
    <button id="downloadBtn" class="primary">下載翻譯後 PDF</button>
    <button id="downloadPptBtn" class="primary">下載翻譯後 PPT（可編輯文字）</button>
```
```html
<script src="js/vendor/jspdf.umd.min.js"></script>
<script src="js/vendor/pptxgen.bundle.js"></script>
<script type="module" src="js/app.js"></script>
```
Also update the bottom note line to mention PPT:
```html
  <p class="note">支援：繁中／简中／English／日本語／한국어／Deutsch 互翻 ·
    可下載 PDF 與可編輯文字的 PPT · 建議 100 頁內 · 掃描版 PDF 暫不支援 ·
    譯文為機器翻譯，重要文件請人工複核</p>
```

`js/app.js` — add import and handler:
```js
import { buildPptx } from './pptx-export.js';
```
```js
$('downloadPptBtn').addEventListener('click', downloadPpt);
```
```js
async function downloadPpt() {
  const btn = $('downloadPptBtn');
  btn.disabled = true; btn.textContent = 'PPT 產生中…';
  try {
    const blob = await buildPptx(state.pages.filter(Boolean));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `translated_${dstSel.value}.pptx`;
    a.click();
    URL.revokeObjectURL(a.href);
  } catch (err) {
    console.error(err);
    alert('PPT 產生失敗，PDF 下載不受影響');
  } finally {
    btn.disabled = false; btn.textContent = '下載翻譯後 PPT（可編輯文字）';
  }
}
```

- [ ] **Step 4: Commit**

```bash
git add js/pptx-export.js js/vendor/pptxgen.bundle.js index.html js/app.js
git commit -m "feat: editable PPTX export with second download button"
```

---

### Task 4: Headless E2E for the generated PPTX

**Files:**
- Modify: `test/e2e-node.mjs` (append PPTX generation + XML assertions)
- Modify: `package.json` (dev-deps)

- [ ] **Step 1: Install dev-deps**

```bash
cd "C:/Users/凱凱/Desktop/pdf-translator" && npm i -D pptxgenjs@3.12.0 jszip
```

- [ ] **Step 2: Append PPTX build + verification to `test/e2e-node.mjs`**

After the page loop (which now collects `const pagesOut = []` of `{ canvas, wPt, hPt, cleanImage, textBoxes }` per page — push each page's result inside the loop), add:

```js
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
```

Note: `buildPptx` in Node returns a Blob (Node 24 has Blob); `pptx.write('blob')` works. If it throws about Blob support, switch `buildPptx` call in the harness to use `pptx.write('nodebuffer')` via a small option — but try 'blob' first.

- [ ] **Step 3: Run the E2E**

Run: `node test/e2e-node.mjs en 2`
Expected output ends with `PPTX OK: 2 slides, ...` and `E2E DONE`.

- [ ] **Step 4: Sanity-open check of the .pptx (LibreOffice available on this machine)**

```bash
"/c/Program Files/LibreOffice/program/soffice.exe" -env:UserInstallation=file:///C:/Users/凱凱/AppData/Local/Temp/lo_pptx_qa --headless --convert-to pdf --outdir test/e2e-out test/e2e-out/out.pptx
```
Expected: exit 0 and `test/e2e-out/out.pdf` created (proves the pptx parses in a real Office implementation). Render page 1 to PNG (PyMuPDF unavailable here — use LibreOffice PDF + existing viewer step is enough; just verify the pdf exists and is > 20 KB).

- [ ] **Step 5: Run full unit suite (regression)**

Run: `node --test test/pptx-coords.test.mjs test/fit-text.test.mjs test/blocks.test.mjs test/translator.test.mjs`
Expected: all pass.

- [ ] **Step 6: Commit**

```bash
git add test/e2e-node.mjs package.json package-lock.json
git commit -m "test: E2E validates generated pptx structure and Office compatibility"
```

---

### Task 5: Deploy + live verification

- [ ] **Step 1: Push**

```bash
cd "C:/Users/凱凱/Desktop/pdf-translator" && git push
```

- [ ] **Step 2: Wait for Pages rebuild and verify assets**

```bash
for i in 1 2 3 4 5 6 7 8; do st=$(gh api repos/sancola1219-collab/pdf-translator/pages --jq '.status'); echo "$i: $st"; [ "$st" = "built" ] && break; sleep 12; done
BASE="https://sancola1219-collab.github.io/pdf-translator"
for f in "js/pptx-export.js" "js/pptx-coords.js" "js/paint.js" "js/vendor/pptxgen.bundle.js"; do
  echo "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/$f")  /$f"; done
curl -s "$BASE/" | grep -c "downloadPptBtn"
```
Expected: all 200; grep count ≥ 1. Note: Pages `.status` may briefly show the previous build — poll until `built` appears after the push timestamp; the asset 200-checks are the real gate.

- [ ] **Step 3: Report to user**

Tell the user the live URL is updated, summarize the new PPT button behavior, and ask them to test on phone/desktop (browser-extension QA unavailable in this environment).

---

## Self-Review (done at planning time)

- **Spec coverage:** two-phase erase/snapshot (Task 2), textBoxes with pt→inch + color hex (Tasks 1–2), pptx-export with per-page background + editable boxes + shrink-fit (Task 3), second download button + error alert that PDF is unaffected (Task 3), memory via JPEG dataURL (Task 2), E2E structural validation + Office-open check (Task 4), deploy + live check (Task 5). Spec's "failed pages" line: identity-translate fallback path naturally produces cleanImage + original-text boxes — matches "與 PDF 行為一致"; spec's "無文字框" wording is superseded by this (still-editable) behavior, which is strictly better; noted here as the intended interpretation.
- **Placeholder scan:** none.
- **Type consistency:** `processPage` return `{canvas,wPt,hPt,cleanImage,textBoxes}` consumed by app.js download flow and `buildPptx(pages)`; textBox fields `{text,x,y,w,h,sizePt,color}` produced in Task 2 = consumed in Task 3; `blockGeometry/eraseBlock/drawTranslated` signatures identical between Task 2 usage and paint.js definitions.
