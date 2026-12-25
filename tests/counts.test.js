'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { formatBadge, aggregate } = require('../extension/lib/counts.js');

test('圖示數字：零不顯示，超過 999 顯示 999+', () => {
  assert.deepStrictEqual([0, 1, 999, 1000, 12345].map(formatBadge), ['', '1', '999', '999+', '999+']);
});

test('彙整主頁面和 iframe 的數量', () => {
  const result = aggregate({
    a: { frameId: 0, total: 3, counts: { x: 2, y: 1 } },
    b: { frameId: 7, total: 2, counts: { x: 2 } },
  });
  assert.deepStrictEqual(result, { total: 5, topTotal: 3, frameTotal: 2, counts: { x: 4, y: 1 }, topCounts: { x: 2, y: 1 } });
});
