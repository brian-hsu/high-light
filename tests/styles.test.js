'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { DEFAULT_STYLE, resolve, declarations, appearanceName } = require('../extension/lib/styles.js');

const look = (color, style) => resolve(color, { ...DEFAULT_STYLE, ...style });

test('自動文字色與線條顏色依 F11', () => {
  // 有底色：文字依底色亮度選黑或白，線條跟文字相同
  assert.deepStrictEqual(look('#ffe066', { line: 'underline' }),
    { background: '#ffe066', color: '#000000', bold: false, line: 'underline', lineColor: '#000000' });
  assert.deepStrictEqual([look('#5f3dc4', { line: 'wavy' }).color, look('#5f3dc4', { line: 'wavy' }).lineColor],
    ['#ffffff', '#ffffff']);
  // 沒有底色：文字和線條都用標記色
  assert.deepStrictEqual(look('#D9480F', { background: false, line: 'strike' }),
    { background: null, color: '#d9480f', bold: false, line: 'strike', lineColor: '#d9480f' });
});

test('保持網頁原色與自訂顏色', () => {
  assert.strictEqual(look('#ffe066', { textColor: 'keep' }).color, null);
  assert.strictEqual(look('#ffe066', { textColor: 'keep', line: 'underline' }).lineColor, 'currentColor');
  assert.strictEqual(look('#ffe066', { background: false, textColor: 'keep', line: 'underline' }).lineColor, '#ffe066');
  assert.deepStrictEqual([look('#ffe066', { textColor: '#1971c2', line: 'underline' }).color,
    look('#ffe066', { textColor: '#1971c2', line: 'underline' }).lineColor], ['#1971c2', '#1971c2']);
  assert.strictEqual(look('#ffe066', { line: 'underline', lineColor: '#ff0000' }).lineColor, '#ff0000');
  assert.doesNotMatch(declarations('#ffe066', { ...DEFAULT_STYLE, textColor: 'keep' }), /(^|; )color:/);
});

test('外觀相同的組合共用名稱，不同的分開；字體大小不影響標記', () => {
  const name = (color, style) => appearanceName(color, { ...DEFAULT_STYLE, ...style });
  assert.strictEqual(name('#FFE066'), 'c-ffe066');
  assert.strictEqual(name('#ffe066', { fontScale: 2 }), 'c-ffe066');
  assert.strictEqual(name('#ffe066', { textColor: '#000000' }), 'c-ffe066');
  assert.strictEqual(name('#ffe066', { lineColor: '#ff0000' }), 'c-ffe066');
  const names = [{}, { bold: true }, { background: false }, { textColor: 'keep' }, { line: 'underline' },
    { line: 'wavy' }, { line: 'strike' }, { line: 'wavy', lineColor: '#ff0000' }].map((s) => name('#ffe066', s));
  assert.strictEqual(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^[a-z0-9-]+$/i);
});
