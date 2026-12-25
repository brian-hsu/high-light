'use strict';
const test = require('node:test');
const assert = require('node:assert');
const matcher = require('../extension/lib/matcher.js');

test('找出所有出現位置', () => {
  assert.deepStrictEqual(matcher.findAll('台灣和台灣', '台灣'), [{ start: 0, end: 2 }, { start: 3, end: 5 }]);
});
