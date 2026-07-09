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
  const r = fitText('word '.repeat(12).trim(), 100, 40, 20, 7, measurerAt);
  assert.ok(r.size < 20);
  assert.ok(r.size >= 7);
  const lineHeight = r.size * 1.15;
  assert.ok(r.lines.length * lineHeight <= 40 + 0.001);
});

test('fitText never goes below minimum size', () => {
  const r = fitText('x'.repeat(500), 50, 20, 20, 7, measurerAt);
  assert.equal(r.size, 7); // gives up shrinking at min
});
