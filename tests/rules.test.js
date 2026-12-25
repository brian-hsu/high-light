'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildSpecs } = require('../extension/lib/rules.js');
const { settings } = require('./chrome/helpers.js');

const data = settings([
  { name: 'all', keywords: ['a'] },
  { name: 'only', keywords: ['b'], siteMode: 'include', sites: ['example.com'] },
  { name: 'except', keywords: ['c'], siteMode: 'exclude', sites: ['example.com'] },
  { name: 'off', keywords: ['d'], enabled: false },
]);
const texts = (d, host) => buildSpecs(d, host).map((s) => s.text);

test('全部、只限、排除三種模式與群組開關', () => {
  assert.deepStrictEqual(texts(data, 'www.example.com'), ['a', 'b']);
  assert.deepStrictEqual(texts(data, 'notexample.com'), ['a', 'c']);
});

test('總開關與停用網站優先於所有群組', () => {
  assert.deepStrictEqual(texts({ ...data, enabled: false }, 'example.com'), []);
  assert.deepStrictEqual(texts({ ...data, disabledSites: ['example.com'] }, 'a.example.com'), []);
});

test('群組順序決定優先序，關鍵字顏色優先於群組色', () => {
  const custom = structuredClone(data);
  custom.groups[0].keywords[0].color = '#000000';
  const specs = buildSpecs(custom, 'x.test');
  assert.deepStrictEqual(specs.map((s) => [s.rank, s.data.color]), [[1, '#000000'], [3, custom.groups[2].color]]);
  assert.strictEqual(specs[0].data.key, `${custom.groups[0].id}:${custom.groups[0].keywords[0].id}`);
});

test('臨時關鍵字：換行與半形、全形逗號分隔，不以空格分隔，輪流配色', () => {
  const { parseTemp, appendTemp } = require('../extension/lib/rules.js');
  const { PALETTE } = require('../extension/lib/colors.js');
  const words = parseTemp(' machine learning ,遠端，台灣\n\n遠端\r\nReact,');
  assert.deepStrictEqual(words.map((w) => w.text), ['machine learning', '遠端', '台灣', 'React']);
  assert.deepStrictEqual(words.map((w) => w.color), PALETTE.slice(0, 4));
  assert.strictEqual(parseTemp(Array.from({ length: 11 }, (_, i) => `w${i}`).join(','))[10].color, PALETTE[0]);
  assert.deepStrictEqual(parseTemp(appendTemp('a', '1,000，元')).map((w) => w.text), ['a', '1,000，元']);
  assert.strictEqual(appendTemp('a, b', 'b'), null);
});

test('臨時關鍵字優先於群組，停用網站時也不標記', () => {
  const temp = { text: 'zz', options: {} };
  assert.deepStrictEqual(buildSpecs(data, 'x.test', temp).map((s) => [s.text, s.rank]), [['zz', 0], ['a', 1], ['c', 3]]);
  assert.deepStrictEqual(buildSpecs({ ...data, disabledSites: ['x.test'] }, 'x.test', temp), []);
});

test('比對規則帶上標記色和樣式；臨時關鍵字用預設樣式', () => {
  const { DEFAULT_STYLE } = require('../extension/lib/styles.js');
  const custom = structuredClone(data);
  custom.groups[0].style = { ...DEFAULT_STYLE, bold: true, fontScale: 1.6 };
  delete custom.groups[2].style;
  const specs = buildSpecs(custom, 'x.test', { text: 'zz', options: {} });
  assert.deepStrictEqual(specs.map((s) => [s.text, s.data.style]), [
    ['zz', DEFAULT_STYLE],
    ['a', { ...DEFAULT_STYLE, bold: true, fontScale: 1.6 }],
    ['c', DEFAULT_STYLE],
  ]);
  assert.ok(specs.every((s) => /^#[0-9a-f]{6}$/.test(s.data.color)));
});
