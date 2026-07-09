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
