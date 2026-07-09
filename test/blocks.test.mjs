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
