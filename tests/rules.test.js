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
