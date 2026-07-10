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
