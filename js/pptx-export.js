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
