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
  let cur = [], len = 0; // len = length of cur joined with '\n'
  for (const line of lines) {
    const addition = (cur.length ? 1 : 0) + line.length;
    if (cur.length && len + addition > maxChars) {
      chunks.push(cur);
      cur = [line];
      len = line.length;
    } else {
      cur.push(line);
      len += addition;
    }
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
