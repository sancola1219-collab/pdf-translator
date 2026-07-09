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
