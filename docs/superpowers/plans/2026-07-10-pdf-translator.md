# PDF In-Place Translation Web Tool — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A pure client-side web app on GitHub Pages where anyone (phone or desktop) picks source/target language among 6, drops in a PDF, and downloads a translated PDF with layout and charts visually unchanged.

**Architecture:** Single-page vanilla-JS app (no build step). pdf.js extracts positioned text and renders each page to canvas; pure-logic modules group text runs into blocks and fit translated text back into the original boxes; the canvas (original page with text regions covered in sampled background color and translated text drawn in place) is assembled into an output PDF with jsPDF. Translation goes through a provider chain (Google gtx free endpoint → MyMemory) with retry/backoff. Everything runs on the user's device; only text strings leave it.

**Tech Stack:** Vanilla ES modules, pdf.js 4.x, jsPDF 2.x, Node 24 built-in test runner (`node --test`) for pure-logic modules, GitHub Pages for hosting.

**Working directory:** `C:\Users\凱凱\Desktop\pdf-translator` (git repo already initialized, spec committed).

**Environment notes for the executor:**
- Windows; Git Bash available. `python` on PATH is a broken Windows-Store stub — do NOT use it. Real Node is v24.
- `gh` CLI is authenticated as `sancola1219-collab` with repo scope.
- Never touch the user's existing repo `taiwan-island-life`.

## File Structure

```
pdf-translator/
├── index.html              # UI shell (zh-TW labels), loads js/app.js as module
├── css/style.css           # Mobile-first styles
├── js/
│   ├── app.js              # UI state machine, wiring, progress, download
│   ├── translator.js       # Provider chain, chunking, lang codes  [unit-tested]
│   ├── blocks.js           # Group pdf.js text items → lines → blocks  [unit-tested]
│   ├── fit-text.js         # Wrap + shrink-to-fit text into a box  [unit-tested]
│   ├── pdf-engine.js       # pdf.js/canvas/jsPDF orchestration (browser-only)
│   └── vendor/
│       ├── pdf.min.mjs
│       ├── pdf.worker.min.mjs
│       └── jspdf.umd.min.js
├── test/
│   ├── blocks.test.mjs
│   ├── translator.test.mjs
│   └── fit-text.test.mjs
└── docs/superpowers/…      # spec + this plan
```

---

### Task 1: Scaffold + vendor libraries

**Files:**
- Create: `js/vendor/pdf.min.mjs`, `js/vendor/pdf.worker.min.mjs`, `js/vendor/jspdf.umd.min.js`
- Create: `.gitignore`

- [ ] **Step 1: Download vendor libs**

```bash
cd "C:/Users/凱凱/Desktop/pdf-translator"
mkdir -p js/vendor css test
curl -sL -o js/vendor/pdf.min.mjs https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs
curl -sL -o js/vendor/pdf.worker.min.mjs https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs
curl -sL -o js/vendor/jspdf.umd.min.js https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.2/jspdf.umd.min.js
ls -la js/vendor/
```
Expected: three files, each > 100 KB. If any is a small HTML error page (`head -1` shows `<!DOCTYPE`), retry from unpkg: `https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.min.mjs` etc., and `https://unpkg.com/jspdf@2.5.2/dist/jspdf.umd.min.js`.

- [ ] **Step 2: Create .gitignore**

```
node_modules/
*.log
```

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "chore: scaffold dirs and vendor pdf.js + jspdf"
```

---

### Task 2: fit-text module (pure logic, TDD)

**Files:**
- Create: `js/fit-text.js`
- Test: `test/fit-text.test.mjs`

- [ ] **Step 1: Write the failing tests**

`test/fit-text.test.mjs`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapText, fitText } from '../js/fit-text.js';

// fake measurer: every char is 0.6 * fontSize wide
const measurerAt = (size) => (s) => s.length * size * 0.6;

test('wrapText keeps short text on one line', () => {
  assert.deepEqual(wrapText('hello world', 1000, measurerAt(10)), ['hello world']);
});

test('wrapText wraps on word boundaries', () => {
  // width 40 at size 10 → ~6 chars per line
  assert.deepEqual(wrapText('aaa bbb ccc', 40, measurerAt(10)), ['aaa', 'bbb', 'ccc']);
});

test('wrapText breaks an over-long unbroken word by character', () => {
  const lines = wrapText('abcdefghij', 30, measurerAt(10)); // ~5 chars/line
  assert.ok(lines.length >= 2);
  assert.equal(lines.join(''), 'abcdefghij');
});

test('fitText returns start size when it fits', () => {
  const r = fitText('hi', 100, 50, 20, 7, measurerAt);
  assert.equal(r.size, 20);
  assert.deepEqual(r.lines, ['hi']);
});

test('fitText shrinks until text fits the box height', () => {
  // long text, narrow box → must shrink below 20
  const r = fitText('word '.repeat(30).trim(), 100, 40, 20, 7, measurerAt);
  assert.ok(r.size < 20);
  assert.ok(r.size >= 7);
  const lineHeight = r.size * 1.15;
  assert.ok(r.lines.length * lineHeight <= 40 + 0.001);
});

test('fitText never goes below minimum size', () => {
  const r = fitText('x'.repeat(500), 50, 20, 20, 7, measurerAt);
  assert.equal(r.size, 7); // gives up shrinking at min
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `node --test test/fit-text.test.mjs`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `js/fit-text.js`**

```js
// Wrap text to maxWidth using a measure(str)->px function.
// Splits on spaces; a single word wider than maxWidth is broken per character
// (handles CJK, which has no spaces).
export function wrapText(text, maxWidth, measure) {
  const words = text.split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  const push = () => { if (cur) { lines.push(cur); cur = ''; } };
  for (const word of words) {
    if (measure(word) > maxWidth) {
      push();
      let piece = '';
      for (const ch of word) {
        if (measure(piece + ch) > maxWidth && piece) { lines.push(piece); piece = ''; }
        piece += ch;
      }
      cur = piece;
      continue;
    }
    const candidate = cur ? cur + ' ' + word : word;
    if (measure(candidate) > maxWidth) { push(); cur = word; }
    else cur = candidate;
  }
  push();
  return lines.length ? lines : [''];
}

const LINE_HEIGHT = 1.15;

// Shrink font size from startSize until wrapped text fits boxW x boxH.
// measurerAt(size) returns a measure(str)->px function for that font size.
export function fitText(text, boxW, boxH, startSize, minSize, measurerAt) {
  let size = startSize;
  while (size > minSize) {
    const lines = wrapText(text, boxW, measurerAt(size));
    if (lines.length * size * LINE_HEIGHT <= boxH) return { size, lines };
    size -= Math.max(0.5, size * 0.08);
  }
  return { size: minSize, lines: wrapText(text, boxW, measurerAt(minSize)) };
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `node --test test/fit-text.test.mjs`
Expected: all 6 pass.

- [ ] **Step 5: Commit**

```bash
git add js/fit-text.js test/fit-text.test.mjs && git commit -m "feat: text wrap and shrink-to-fit module"
```

---

### Task 3: blocks module (pure logic, TDD)

**Files:**
- Create: `js/blocks.js`
- Test: `test/blocks.test.mjs`

pdf.js gives text items with `transform` (matrix; `[4]`=x, `[5]`=baseline-y in PDF space, y-axis points UP), `width`, `str`. This module normalizes them and groups: items → lines (same y) → blocks (adjacent lines). It also decides which blocks are worth translating (skip pure numbers/symbols like page numbers, "2.5", "≤0.8MPa").

- [ ] **Step 1: Write the failing tests**

`test/blocks.test.mjs`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeItem, groupItems, needsTranslation } from '../js/blocks.js';

const item = (str, x, y, size = 10, width = str.length * 6) =>
  ({ str, width, transform: [size, 0, 0, size, x, y] });

test('normalizeItem extracts position and font size', () => {
  const n = normalizeItem(item('hi', 50, 700, 12));
  assert.equal(n.x, 50);
  assert.equal(n.y, 700);
  assert.equal(n.fontSize, 12);
  assert.equal(n.str, 'hi');
});

test('normalizeItem flags rotated text', () => {
  const rot = { str: 'v', width: 6, transform: [0, 10, -10, 0, 5, 5] };
  assert.equal(normalizeItem(rot).rotated, true);
});

test('items on the same baseline join into one line, in x order', () => {
  const blocks = groupItems([item('world', 90, 700), item('hello', 50, 700)]);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].text, 'hello world');
});

test('adjacent lines merge into one block; distant lines split', () => {
  const blocks = groupItems([
    item('line one', 50, 700),
    item('line two', 50, 688),   // 12pt below → same paragraph
    item('far away', 50, 600),   // 88pt below → new block
  ]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].text, 'line one line two');
  assert.equal(blocks[1].text, 'far away');
});

test('block bbox covers all its lines', () => {
  const [b] = groupItems([item('aaaa', 50, 700), item('bb', 50, 688)]);
  assert.equal(b.x, 50);
  assert.ok(b.w >= 4 * 6);
  assert.ok(b.h >= 20); // spans two 10pt lines
});

test('needsTranslation: real text yes, numbers/units/whitespace no', () => {
  assert.equal(needsTranslation('Hello world'), true);
  assert.equal(needsTranslation('磷酸鐵製程'), true);
  assert.equal(needsTranslation('2.5'), false);
  assert.equal(needsTranslation('≤0.8MPa 220V/380V'), false);
  assert.equal(needsTranslation('   '), false);
  assert.equal(needsTranslation('W1 W2 W3'), false);
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `node --test test/blocks.test.mjs` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `js/blocks.js`**

```js
// Normalize a pdf.js text item. PDF y-axis points up; y here is the baseline.
export function normalizeItem(it) {
  const [a, b, , d, e, f] = it.transform;
  return {
    str: it.str,
    x: e,
    y: f,
    w: it.width,
    fontSize: Math.abs(d) || Math.abs(a),
    rotated: Math.abs(b) > 0.01,
  };
}

// Group normalized items into visual lines, then lines into paragraph blocks.
// Returns blocks: { text, x, y (bottom, PDF space), w, h, fontSize }.
export function groupItems(rawItems) {
  const items = rawItems
    .map(normalizeItem)
    .filter((n) => n.str.trim() && !n.rotated);
  if (!items.length) return [];

  // 1) cluster into lines by baseline y
  items.sort((p, q) => q.y - p.y || p.x - q.x);
  const lines = [];
  for (const it of items) {
    const line = lines.find((L) => Math.abs(L.y - it.y) < 0.5 * Math.max(L.fontSize, it.fontSize));
    if (line) {
      line.items.push(it);
      line.fontSize = Math.max(line.fontSize, it.fontSize);
    } else {
      lines.push({ y: it.y, fontSize: it.fontSize, items: [it] });
    }
  }

  // 2) build line text and bbox
  for (const L of lines) {
    L.items.sort((p, q) => p.x - q.x);
    let text = '';
    let prevEnd = null;
    for (const it of L.items) {
      if (prevEnd !== null && it.x - prevEnd > 0.3 * L.fontSize) text += ' ';
      text += it.str;
      prevEnd = it.x + it.w;
    }
    L.text = text.replace(/\s+/g, ' ').trim();
    L.x0 = L.items[0].x;
    L.x1 = Math.max(...L.items.map((i) => i.x + i.w));
  }

  // 3) merge consecutive lines into blocks
  lines.sort((p, q) => q.y - p.y);
  const blocks = [];
  for (const L of lines) {
    const b = blocks[blocks.length - 1];
    const gapOk = b && b.lastY - L.y < 1.7 * Math.max(b.fontSize, L.fontSize);
    const overlapOk = b && L.x0 < b.x1 && L.x1 > b.x0;
    const sizeOk = b && Math.max(b.fontSize, L.fontSize) / Math.min(b.fontSize, L.fontSize) < 1.5;
    if (gapOk && overlapOk && sizeOk) {
      b.texts.push(L.text);
      b.lastY = L.y;
      b.x0 = Math.min(b.x0, L.x0);
      b.x1 = Math.max(b.x1, L.x1);
      b.yBottom = L.y;
    } else {
      blocks.push({
        texts: [L.text], fontSize: L.fontSize,
        x0: L.x0, x1: L.x1, yTop: L.y, yBottom: L.y, lastY: L.y,
      });
    }
  }

  return blocks.map((b) => ({
    text: b.texts.join(' '),
    x: b.x0,
    y: b.yBottom - 0.25 * b.fontSize,             // include descender
    w: b.x1 - b.x0,
    h: (b.yTop - b.yBottom) + 1.25 * b.fontSize,  // ascender + descender
    fontSize: b.fontSize,
  }));
}

// Translate only blocks with real words: CJK/kana/hangul, or a run of 2+ latin
// letters that is not a bare unit suffix (MPa, kW, m3, W1 …).
const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;
export function needsTranslation(text) {
  const t = text.trim();
  if (!t) return false;
  if (CJK.test(t)) return true;
  const words = t.match(/[A-Za-zÀ-ÿ]{2,}/g) || [];
  const UNIT = /^(mpa|kpa|kw|kwh|hz|mm|cm|um|nm|ml|mg|kg|hr|min|sec|ph|rpm|max|min|led|pid|air|vfd|sus|pph|sic)$/i;
  return words.some((w) => !UNIT.test(w) && !/^[WM]\d*$/i.test(w));
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `node --test test/blocks.test.mjs` — Expected: all 6 pass. If the unit-word heuristic fails a test, adjust the UNIT regex, not the tests.

- [ ] **Step 5: Commit**

```bash
git add js/blocks.js test/blocks.test.mjs && git commit -m "feat: text item grouping into lines and blocks"
```

---

### Task 4: translator module (provider chain, TDD with injected fetch)

**Files:**
- Create: `js/translator.js`
- Test: `test/translator.test.mjs`

Strategy: per page we translate an array of block texts. Primary provider is Google's free gtx endpoint — one GET per chunk with block texts joined by `\n` (validated by line count; on mismatch, fall back to per-line requests). Secondary provider is MyMemory (per line, needs a concrete source language → heuristic detection when "auto"). 429/5xx → exponential backoff, then provider switch.

- [ ] **Step 1: Write the failing tests**

`test/translator.test.mjs`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkLines, parseGtx, detectLangHeuristic, createTranslator } from '../js/translator.js';

test('chunkLines respects max char budget but never splits a line', () => {
  const chunks = chunkLines(['aaaa', 'bbbb', 'cccc'], 9);
  assert.deepEqual(chunks, [['aaaa', 'bbbb'], ['cccc']]);
});

test('parseGtx concatenates segments and preserves newlines', () => {
  const payload = [[['Hello\n', '你好\n', null], ['World', '世界', null]], null, 'zh-CN'];
  assert.deepEqual(parseGtx(payload), ['Hello', 'World']);
});

test('detectLangHeuristic distinguishes scripts', () => {
  assert.equal(detectLangHeuristic('磷酸鐵製程設計'), 'zh-TW');
  assert.equal(detectLangHeuristic('こんにちは世界'), 'ja');
  assert.equal(detectLangHeuristic('안녕하세요'), 'ko');
  assert.equal(detectLangHeuristic('Hello there'), 'en');
});

test('translator uses gtx and returns per-line translations', async () => {
  const fetchFn = async (url) => {
    assert.match(url, /translate\.googleapis\.com/);
    return { ok: true, status: 200, json: async () => [[['Hi\nBye', '嗨\n再見', null]], null, 'zh-TW'] };
  };
  const tr = createTranslator({ fetchFn, delayMs: 0 });
  const out = await tr.translateLines(['嗨', '再見'], 'auto', 'en');
  assert.deepEqual(out, ['Hi', 'Bye']);
});

test('translator falls back to MyMemory when gtx keeps failing', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.includes('googleapis')) return { ok: false, status: 429, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ responseData: { translatedText: 'Hi' } }) };
  };
  const tr = createTranslator({ fetchFn, delayMs: 0, maxRetries: 1 });
  const out = await tr.translateLines(['嗨'], 'auto', 'en');
  assert.deepEqual(out, ['Hi']);
  assert.ok(calls.some((u) => u.includes('mymemory')));
});

test('line-count mismatch falls back to per-line gtx requests', async () => {
  let n = 0;
  const fetchFn = async () => {
    n++;
    if (n === 1) // joined request returns wrong number of lines
      return { ok: true, status: 200, json: async () => [[['single', 'x', null]], null, 'en'] };
    return { ok: true, status: 200, json: async () => [[[`T${n}`, 'x', null]], null, 'en'] };
  };
  const tr = createTranslator({ fetchFn, delayMs: 0 });
  const out = await tr.translateLines(['a', 'b'], 'auto', 'en');
  assert.equal(out.length, 2);
});
```

- [ ] **Step 2: Run tests, verify they fail**

Run: `node --test test/translator.test.mjs` — Expected: FAIL (module not found).

- [ ] **Step 3: Implement `js/translator.js`**

```js
export const LANGS = [
  { code: 'auto',  label: '自動偵測 Auto' },
  { code: 'zh-TW', label: '繁體中文' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'en',    label: 'English' },
  { code: 'ja',    label: '日本語' },
  { code: 'ko',    label: '한국어' },
  { code: 'de',    label: 'Deutsch' },
];

export function chunkLines(lines, maxChars) {
  const chunks = [];
  let cur = [], len = 0;
  for (const line of lines) {
    if (cur.length && len + line.length + 1 > maxChars) { chunks.push(cur); cur = []; len = 0; }
    cur.push(line);
    len += line.length + 1;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

// gtx response: [[["trans","orig",…], …], …] — concatenate segment[0]s, split on \n.
export function parseGtx(data) {
  const joined = (data?.[0] || []).map((seg) => seg?.[0] ?? '').join('');
  return joined.replace(/\n$/, '').split('\n');
}

export function detectLangHeuristic(text) {
  if (/[぀-ヿ]/.test(text)) return 'ja';
  if (/[가-힯]/.test(text)) return 'ko';
  if (/[㐀-鿿]/.test(text)) return 'zh-TW';
  if (/[äöüß]/i.test(text)) return 'de';
  return 'en';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createTranslator({ fetchFn = globalThis.fetch, delayMs = 150, maxRetries = 3 } = {}) {
  async function gtxOnce(text, sl, tl) {
    const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t'
      + `&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(text)}`;
    const res = await fetchFn(url);
    if (!res.ok) { const e = new Error(`gtx HTTP ${res.status}`); e.status = res.status; throw e; }
    return parseGtx(await res.json());
  }

  async function gtxWithRetry(text, sl, tl) {
    let wait = 400;
    for (let i = 0; i <= maxRetries; i++) {
      try { return await gtxOnce(text, sl, tl); }
      catch (e) {
        if (i === maxRetries) throw e;
        await sleep(wait); wait *= 2;
      }
    }
  }

  async function myMemoryLine(line, sl, tl) {
    const src = sl === 'auto' ? detectLangHeuristic(line) : sl;
    const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(line)
      + `&langpair=${encodeURIComponent(src)}|${encodeURIComponent(tl)}`;
    const res = await fetchFn(url);
    if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
    const data = await res.json();
    const out = data?.responseData?.translatedText;
    if (!out) throw new Error('MyMemory empty result');
    return out;
  }

  // Translate an array of single-line strings; returns array of same length.
  async function translateLines(lines, sl, tl) {
    if (!lines.length) return [];
    const out = new Array(lines.length);
    const chunks = chunkLines(lines, 1500);
    let base = 0;
    for (const chunk of chunks) {
      let results;
      try {
        results = await gtxWithRetry(chunk.join('\n'), sl, tl);
        if (results.length !== chunk.length) {
          results = [];
          for (const line of chunk) {
            const single = await gtxWithRetry(line, sl, tl);
            results.push(single.join(' '));
            await sleep(delayMs);
          }
        }
      } catch {
        results = [];
        for (const line of chunk) {
          results.push(await myMemoryLine(line, sl, tl));
          await sleep(delayMs);
        }
      }
      for (let i = 0; i < chunk.length; i++) out[base + i] = results[i] ?? chunk[i];
      base += chunk.length;
      await sleep(delayMs);
    }
    return out;
  }

  return { translateLines };
}
```

- [ ] **Step 4: Run tests, verify pass**

Run: `node --test test/translator.test.mjs` — Expected: all 6 pass.

- [ ] **Step 5: Run the whole unit suite**

Run: `node --test test/` — Expected: all tests across 3 files pass.

- [ ] **Step 6: Commit**

```bash
git add js/translator.js test/translator.test.mjs && git commit -m "feat: translation provider chain with fallback and chunking"
```

---

### Task 5: pdf-engine (browser-only orchestration)

**Files:**
- Create: `js/pdf-engine.js`

No unit tests (needs canvas + pdf.js); verified in Task 7 browser QA. Keep every function small.

- [ ] **Step 1: Implement `js/pdf-engine.js`**

```js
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
  // median color of a 2px ring just outside the rect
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

  return { canvas, wPt: pageH && (page.view[2] - page.view[0]), hPt: pageH };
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
```

- [ ] **Step 2: Commit**

```bash
git add js/pdf-engine.js && git commit -m "feat: page pipeline - render, cover, refill, assemble"
```

---

### Task 6: UI (index.html, style.css, app.js)

**Files:**
- Create: `index.html`, `css/style.css`, `js/app.js`

- [ ] **Step 1: Create `index.html`**

```html
<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>PDF 原版面翻譯 PDF Translator</title>
<link rel="stylesheet" href="css/style.css">
</head>
<body>
<main class="card">
  <h1>PDF 原版面翻譯</h1>
  <p class="sub">版面與圖表不變，只翻譯文字 · 檔案不會上傳，全程在你的裝置內處理</p>

  <div class="langs">
    <label>原文 From
      <select id="srcLang"></select>
    </label>
    <span class="arrow">→</span>
    <label>翻譯成 To
      <select id="dstLang"></select>
    </label>
  </div>

  <div id="dropZone" class="dropzone">
    <input type="file" id="fileInput" accept="application/pdf" hidden>
    <p><strong>點這裡選擇 PDF</strong><br>或將檔案拖曳到此處</p>
  </div>

  <section id="progress" class="progress" hidden>
    <div class="bar"><div id="barFill"></div></div>
    <p id="progressText"></p>
    <button id="cancelBtn" class="ghost">取消</button>
  </section>

  <section id="result" hidden>
    <p id="resultText"></p>
    <button id="downloadBtn" class="primary">下載翻譯後 PDF</button>
    <button id="retryBtn" class="ghost" hidden>重試失敗頁</button>
    <button id="resetBtn" class="ghost">翻譯另一份</button>
  </section>

  <div id="preview" class="preview"></div>

  <p class="note">支援：繁中／简中／English／日本語／한국어／Deutsch 互翻 ·
    建議 100 頁內 · 掃描版 PDF 暫不支援 · 譯文為機器翻譯，重要文件請人工複核</p>
</main>
<script src="js/vendor/jspdf.umd.min.js"></script>
<script type="module" src="js/app.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create `css/style.css`**

```css
* { box-sizing: border-box; margin: 0; }
body {
  font-family: "Noto Sans TC", "Microsoft JhengHei", system-ui, sans-serif;
  background: #f4f6f8; color: #1c2733; min-height: 100vh;
  display: flex; justify-content: center; padding: 16px;
}
.card { width: 100%; max-width: 640px; background: #fff; border-radius: 16px;
  padding: 24px 20px; box-shadow: 0 4px 24px rgba(20,40,60,.08); height: fit-content; }
h1 { font-size: 1.5rem; margin-bottom: 4px; }
.sub { color: #5b6b7a; font-size: .85rem; margin-bottom: 20px; }
.langs { display: flex; align-items: end; gap: 10px; margin-bottom: 16px; }
.langs label { flex: 1; display: flex; flex-direction: column; font-size: .8rem; color: #5b6b7a; gap: 4px; }
.langs select { padding: 10px; font-size: 1rem; border: 1px solid #ccd6de; border-radius: 10px; background: #fff; }
.arrow { padding-bottom: 12px; color: #8195a5; }
.dropzone { border: 2px dashed #b7c6d1; border-radius: 14px; padding: 36px 16px;
  text-align: center; color: #46586a; cursor: pointer; transition: .15s; }
.dropzone:hover, .dropzone.drag { border-color: #0a7f74; background: #f0faf8; }
.progress { margin-top: 18px; }
.bar { height: 10px; background: #e4ebf0; border-radius: 6px; overflow: hidden; }
#barFill { height: 100%; width: 0; background: #0a7f74; transition: width .3s; }
#progressText { margin: 8px 0; font-size: .9rem; color: #46586a; }
#result { margin-top: 18px; display: flex; flex-direction: column; gap: 10px; }
button { padding: 12px 16px; font-size: 1rem; border-radius: 10px; border: none; cursor: pointer; }
.primary { background: #0a7f74; color: #fff; font-weight: 600; }
.primary:active { background: #086a61; }
.ghost { background: #eef2f5; color: #33475b; }
.preview { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
  gap: 8px; margin-top: 16px; }
.preview img { width: 100%; border: 1px solid #dde5ea; border-radius: 6px; }
.preview .failed { outline: 2px solid #d4534b; }
.note { margin-top: 20px; font-size: .75rem; color: #8195a5; line-height: 1.6; }
```

- [ ] **Step 3: Create `js/app.js`**

```js
import { LANGS, createTranslator } from './translator.js';
import { loadPdf, isScanned, processPage, assemblePdf } from './pdf-engine.js';

const $ = (id) => document.getElementById(id);
const srcSel = $('srcLang'), dstSel = $('dstLang');

for (const { code, label } of LANGS) {
  srcSel.add(new Option(label, code));
  if (code !== 'auto') dstSel.add(new Option(label, code));
}
srcSel.value = 'auto';
dstSel.value = 'zh-TW';

const translator = createTranslator({});
const state = { pdf: null, pages: [], failed: [], cancelled: false, busy: false };

const dz = $('dropZone');
dz.addEventListener('click', () => $('fileInput').click());
dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
dz.addEventListener('drop', (e) => {
  e.preventDefault(); dz.classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if (f) start(f);
});
$('fileInput').addEventListener('change', (e) => e.target.files[0] && start(e.target.files[0]));
$('cancelBtn').addEventListener('click', () => { state.cancelled = true; });
$('resetBtn').addEventListener('click', () => location.reload());
$('retryBtn').addEventListener('click', retryFailed);
$('downloadBtn').addEventListener('click', download);

function setProgress(done, total, failedCount) {
  $('barFill').style.width = `${Math.round((done / total) * 100)}%`;
  $('progressText').textContent =
    `第 ${Math.min(done + 1, total)} / ${total} 頁翻譯中…` + (failedCount ? `（${failedCount} 頁失敗）` : '');
}

function addThumb(pageNo, canvas, failed) {
  const img = new Image();
  img.src = canvas.toDataURL('image/jpeg', 0.4);
  img.title = `第 ${pageNo} 頁`;
  if (failed) img.classList.add('failed');
  $('preview').appendChild(img);
}

async function start(file) {
  if (state.busy) return;
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    alert('請選擇 PDF 檔案'); return;
  }
  if (file.size > 50 * 1024 * 1024 &&
      !confirm('檔案超過 50MB，手機可能記憶體不足或很慢，仍要繼續嗎？')) return;

  state.busy = true; state.cancelled = false; state.pages = []; state.failed = [];
  $('preview').innerHTML = ''; $('result').hidden = true;
  dz.style.display = 'none'; $('progress').hidden = false;

  try {
    state.pdf = await loadPdf(await file.arrayBuffer());
  } catch {
    alert('無法讀取此 PDF，檔案可能已損壞或加密'); location.reload(); return;
  }
  if (await isScanned(state.pdf)) {
    alert('此檔案是掃描版（整頁為圖片、沒有文字層），目前不支援，抱歉！');
    location.reload(); return;
  }
  const total = state.pdf.numPages;
  if (total > 100 && !confirm(`共 ${total} 頁，可能需要較久時間，仍要繼續嗎？`)) { location.reload(); return; }

  for (let i = 1; i <= total; i++) {
    if (state.cancelled) break;
    setProgress(i - 1, total, state.failed.length);
    try {
      const p = await processPage(state.pdf, i, translator.translateLines, srcSel.value, dstSel.value);
      state.pages[i - 1] = p;
      addThumb(i, p.canvas, false);
    } catch (err) {
      console.error(`page ${i}`, err);
      state.failed.push(i);
      const p = await processPage(state.pdf, i, async (lines) => lines, 'auto', dstSel.value)
        .catch(() => null); // keep original page if even render fails
      if (p) { state.pages[i - 1] = p; addThumb(i, p.canvas, true); }
    }
  }
  finish(total);
}

function finish(total) {
  $('progress').hidden = true;
  $('result').hidden = false;
  const done = state.pages.filter(Boolean).length;
  $('resultText').textContent = state.failed.length
    ? `完成 ${done} / ${total} 頁，第 ${state.failed.join('、')} 頁翻譯失敗（保留原文）`
    : `全部 ${total} 頁翻譯完成！`;
  $('retryBtn').hidden = !state.failed.length;
  state.busy = false;
}

async function retryFailed() {
  const targets = [...state.failed];
  state.failed = [];
  $('result').hidden = true; $('progress').hidden = false;
  for (const [idx, pageNo] of targets.entries()) {
    setProgress(idx, targets.length, state.failed.length);
    try {
      state.pages[pageNo - 1] =
        await processPage(state.pdf, pageNo, translator.translateLines, srcSel.value, dstSel.value);
    } catch { state.failed.push(pageNo); }
  }
  finish(state.pdf.numPages);
}

function download() {
  const blob = assemblePdf(state.pages.filter(Boolean));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `translated_${dstSel.value}.pdf`;
  a.click();
  URL.revokeObjectURL(a.href);
}
```

- [ ] **Step 4: Run full unit suite (regression)**

Run: `node --test test/` — Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add index.html css/style.css js/app.js && git commit -m "feat: mobile-first UI and app state flow"
```

---

### Task 7: Browser QA with a real PDF

**Files:**
- Create: `.claude/launch.json` (dev server config)

- [ ] **Step 1: Create `.claude/launch.json`**

```json
{
  "version": "0.0.1",
  "configurations": [
    { "name": "pdf-translator", "runtimeExecutable": "npx", "runtimeArgs": ["http-server", "-p", "8123", "-c-1"], "port": 8123 }
  ]
}
```

- [ ] **Step 2: Start preview server and open the app**

Use the browser preview tools (`preview_start` with name `pdf-translator`). Check the page loads with no console errors (`preview_console_logs` level=error). Expected: language selectors populated (7 source / 6 target options), drop zone visible.

- [ ] **Step 3: End-to-end test with the real report**

Test file: `C:\Users\凱凱\Desktop\雜事資料夾\廠長要修改PPT 20260707\台南柳營廠規劃_效果圖_V1.pdf` (copy it into the project as `test/fixtures/sample.pdf` first; add `test/fixtures/` to `.gitignore` — do not publish the user's report).

Drive the test by evaluating in the page (preview_eval): fetch the fixture, build a `File`, and call the same path the UI uses, e.g.
```js
(async () => {
  const buf = await (await fetch('test/fixtures/sample.pdf')).arrayBuffer();
  const dt = new DataTransfer();
  dt.items.add(new File([buf], 'sample.pdf', { type: 'application/pdf' }));
  const input = document.getElementById('fileInput');
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
})()
```
with 原文=auto, 翻譯成=en. Wait for completion (poll `document.getElementById('result').hidden === false`).

Verify:
- Progress bar advanced; thumbnails appeared per page.
- No uncaught console errors (translation-provider 4xx logged as warnings is OK if fallback succeeded).
- Take `preview_screenshot`: translated text sits in place, charts/layout intact.

- [ ] **Step 4: Language matrix spot-checks**

Repeat the eval flow for 中→日 and 英→繁中 (any small PDF; generating a tiny text PDF with LibreOffice from a txt is fine). Confirm output text is in the right language.

- [ ] **Step 5: Mobile + error paths**

- `preview_resize` to mobile (375×812): controls usable, no horizontal scroll.
- Select a non-PDF file → alert "請選擇 PDF 檔案".
- Fix any user-visible defects found (text overflow in boxes, wrong colors, broken progress); re-verify only affected parts. Stop after one fix-and-verify cycle unless a new user-visible defect appears.

- [ ] **Step 6: Commit**

```bash
git add .claude/launch.json .gitignore && git commit -m "test: dev server config and QA fixtures setup"
```

---

### Task 8: README + deploy to GitHub Pages

**Files:**
- Create: `README.md`

- [ ] **Step 1: Write `README.md`**

```markdown
# PDF 原版面翻譯 PDF Translator

免費線上工具：版面與圖表完全不變，只翻譯文字。手機、電腦瀏覽器直接使用，
檔案不會上傳到任何伺服器（僅文字內容送翻譯服務）。

**使用網址：** https://sancola1219-collab.github.io/pdf-translator/

## 使用方式
1. 選擇原文語言（可自動偵測）與目標語言（繁中／简中／English／日本語／한국어／Deutsch）
2. 點擊選擇或拖入 PDF 檔案
3. 等待逐頁翻譯完成，下載翻譯後 PDF

## 限制
- 輸出為圖像式 PDF（閱讀、列印正常；譯文無法反白複製）
- 掃描版 PDF 暫不支援
- 譯文為機器翻譯，重要文件請人工複核

## 開發
純靜態網站，無建置步驟。單元測試：`node --test test/`
```

- [ ] **Step 2: Create the repo and push（絕不觸碰 taiwan-island-life）**

```bash
cd "C:/Users/凱凱/Desktop/pdf-translator"
git add README.md && git commit -m "docs: README with usage and limits"
gh repo create sancola1219-collab/pdf-translator --public --source . --push
```
Expected: new repo created and main pushed. If the name is taken, STOP and ask the user for an alternative name — never push into an existing repo.

- [ ] **Step 3: Enable GitHub Pages**

```bash
gh api repos/sancola1219-collab/pdf-translator/pages -X POST \
  -f "source[branch]=main" -f "source[path]=/" 2>&1 || \
gh api repos/sancola1219-collab/pdf-translator/pages -X PUT \
  -f "source[branch]=main" -f "source[path]=/"
```
Expected: HTTP 201 (or 204 on PUT). Then poll until built:
```bash
gh api repos/sancola1219-collab/pdf-translator/pages --jq '.status,.html_url'
```
Expected eventually: `built` and `https://sancola1219-collab.github.io/pdf-translator/`.

- [ ] **Step 4: Verify the live site**

Fetch `https://sancola1219-collab.github.io/pdf-translator/` (WebFetch or curl) → HTTP 200, title contains "PDF". Then open the live URL in the preview browser and run one real translation end-to-end (same eval flow as Task 7 but upload via the page; a small local PDF via file input simulation is fine — CORS to translate endpoints must work from the live origin, which is the key thing being verified).

- [ ] **Step 5: Final commit and report**

```bash
git add -A && git commit -m "docs: final polish" --allow-empty
git push
```
Report the live URL to the user with a one-line usage summary and known limits.

---

## Self-Review (done at planning time)

- **Spec coverage:** engine choice (Task 4), 6 languages + auto (Task 4/6), in-place output (Task 5), scanned detection / per-page failure / size warnings / non-PDF errors (Task 6 app.js), retry failed pages (Task 6), mobile QA + real-file test + language matrix (Task 7), deployment + live verification (Task 8), privacy note in UI (Task 6 index.html). No gaps found.
- **Placeholder scan:** all code complete; no TBDs.
- **Type consistency:** `translateLines(lines, sl, tl)` used identically in translator/pdf-engine/app; `processPage(pdf, pageNo, translateFn, srcLang, dstLang)` consistent; `fitText(text, boxW, boxH, startSize, minSize, measurerAt)` matches tests and pdf-engine usage; blocks expose `{text,x,y,w,h,fontSize}` consumed by pdf-engine.
