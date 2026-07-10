import { LANGS, createTranslator } from './translator.js';
import { loadPdf, isScanned, processPage, assemblePdf } from './pdf-engine.js';
import { buildPptx } from './pptx-export.js';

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
$('downloadPptBtn').addEventListener('click', downloadPpt);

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
