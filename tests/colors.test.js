'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PALETTE, isColor, textColor } = require('../extension/lib/colors.js');

test('色盤有 10 個不重複的合法顏色', () => {
  assert.strictEqual(new Set(PALETTE).size, 10);
  assert.ok(PALETTE.every(isColor));
});

test('文字色依背景亮度選黑或白', () => {
  assert.strictEqual(textColor('#ffffff'), '#000000');
  assert.strictEqual(textColor('#ffe066'), '#000000');
  assert.strictEqual(textColor('#000000'), '#ffffff');
  assert.strictEqual(textColor('#5f3dc4'), '#ffffff');
});
