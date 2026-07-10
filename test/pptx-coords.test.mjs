import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rgbToHex, pxBoxToInches } from '../js/pptx-coords.js';

test('rgbToHex converts rgb() strings', () => {
  assert.equal(rgbToHex('rgb(10,127,116)'), '0A7F74');
  assert.equal(rgbToHex('rgb(0, 0, 0)'), '000000');
  assert.equal(rgbToHex('rgb(255,255,255)'), 'FFFFFF');
});

test('rgbToHex passes through hex forms', () => {
  assert.equal(rgbToHex('#222'), '222222');
  assert.equal(rgbToHex('#0a7f74'), '0A7F74');
});

test('rgbToHex falls back to dark gray on garbage', () => {
  assert.equal(rgbToHex('weird'), '222222');
});

test('pxBoxToInches divides by scale*72 (canvas px → inches)', () => {
  // 144 px at scale 2 = 72 pt = 1 inch
  assert.deepEqual(pxBoxToInches({ x: 144, y: 288, w: 720, h: 72 }, 2),
    { x: 1, y: 2, w: 5, h: 0.5 });
});
