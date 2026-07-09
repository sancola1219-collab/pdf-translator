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
const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;
export function needsTranslation(text) {
  const t = text.trim();
  if (!t) return false;
  if (CJK.test(t)) return true;
  const words = t.match(/[A-Za-zÀ-ÿ]{2,}/g) || [];
  const UNIT = /^(mpa|kpa|kw|kwh|hz|mm|cm|um|nm|ml|mg|kg|hr|min|sec|ph|rpm|max|min|led|pid|air|vfd|sus|pph|sic)$/i;
  return words.some((w) => !UNIT.test(w) && !/^[WM]\d*$/i.test(w));
}
