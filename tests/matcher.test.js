'use strict';
const test = require('node:test');
const assert = require('node:assert');
const matcher = require('../extension/lib/matcher.js');

/** 單一群組：回傳命中的原文片段 */
function found(text, keywords, options = {}) {
  const specs = [].concat(keywords).map((k, order) => ({ text: k, options, rank: 1, order, data: k }));
  return matcher.compile(specs).match(text).map((h) => text.slice(h.start, h.end));
}

test('A1 台灣 命中 台湾 與 台灣', () => {
  assert.deepStrictEqual(found('台湾和台灣', '台灣'), ['台湾', '台灣']);
  assert.deepStrictEqual(found('臺灣', '台湾'), ['臺灣']);
});

test('A2 ABC123 命中全形 ＡＢＣ１２３', () => {
  assert.deepStrictEqual(found('型號：ＡＢＣ１２３。', 'ABC123'), ['ＡＢＣ１２３']);
  assert.deepStrictEqual(found('型號：ＡＢＣ１２３。', 'ABC123', { foldWidth: false }), []);
});

test('A3 全字匹配 cat', () => {
  const text = 'cat category 養cat的人';
  const specs = [{ text: 'cat', options: { wholeWord: true }, rank: 1, order: 0 }];
  assert.deepStrictEqual(matcher.compile(specs).match(text).map((h) => h.start), [0, 14]);
  assert.deepStrictEqual(found('cat_1 1cat (cat)', 'cat', { wholeWord: true }), ['cat']);
});

test('全字匹配只檢查英數字那一側', () => {
  assert.deepStrictEqual(found('的cat', '的cat', { wholeWord: true }), ['的cat']);
  assert.deepStrictEqual(found('他的cats', '的cat', { wholeWord: true }), []);
  assert.deepStrictEqual(found('貓cat貓', '貓', { wholeWord: true }), ['貓', '貓']);
});

test('A4 萬用字元 第?章', () => {
  assert.deepStrictEqual(found('第一章 第十二章', '第?章', { wildcard: true }), ['第一章']);
});

test('A5 萬用字元不跨段落（段落分開比對）', () => {
  const m = matcher.compile([{ text: '免*費', options: { wildcard: true }, rank: 1, order: 0 }]);
  assert.deepStrictEqual(['免', '費'].flatMap((segment) => m.match(segment)), []);
  assert.deepStrictEqual(m.match('免收費、免費').map((h) => [h.start, h.end]), [[0, 3], [4, 6]]);
});

test('* 取最短結果，頭尾的 * 被忽略', () => {
  assert.deepStrictEqual(found('abXbYb', 'a*b', { wildcard: true }), ['ab']);
  assert.deepStrictEqual(found('前面abc後面', '*abc*', { wildcard: true }), ['abc']);
});

test('\\? 只比對問號，\\* 與 \\\\ 為符號本身', () => {
  assert.deepStrictEqual(found('好嗎? 好嗎啊', '好嗎\\?', { wildcard: true }), ['好嗎?']);
  assert.deepStrictEqual(found('好嗎？', '好嗎\\?', { wildcard: true }), ['好嗎？']);
  assert.deepStrictEqual(found('a*b axb', 'a\\*b', { wildcard: true }), ['a*b']);
  assert.deepStrictEqual(found('a\\b', 'a\\\\b', { wildcard: true }), ['a\\b']);
  for (const text of ['a?b*c\\d', '(1+1)=2? [x]|{y}^$./']) {
    assert.deepStrictEqual(found(text, matcher.escapeWildcard(text), { wildcard: true }), [text]);
  }
});

test('萬用字元搭配全字匹配時會延伸到符合邊界', () => {
  assert.deepStrictEqual(found('cutest', 'c*t', { wildcard: true, wholeWord: true }), ['cutest']);
});

test('關鍵字驗證', () => {
  const wildcard = { wildcard: true };
  assert.ok(matcher.validateKeyword('   ', {}));
  assert.ok(matcher.validateKeyword('*', wildcard));
  assert.ok(matcher.validateKeyword('?*?', wildcard));
  assert.strictEqual(matcher.validateKeyword('\\*', wildcard), null);
  assert.strictEqual(matcher.validateKeyword('*', {}), null);
  assert.deepStrictEqual(found('abc', ['*', 'b'], wildcard), ['b']);
});

test('发、發、髮 互相命中；關閉繁簡後不互相命中', () => {
  assert.deepStrictEqual(found('发發髮', '發'), ['发', '發', '髮']);
  assert.deepStrictEqual(found('发發髮', '髮'), ['发', '發', '髮']);
  assert.deepStrictEqual(found('发發髮', '發', { foldChinese: false }), ['發']);
});

test('大小寫', () => {
  assert.deepStrictEqual(found('Cat CAT', 'cat'), ['Cat', 'CAT']);
  assert.deepStrictEqual(found('Cat CAT cat', 'cat', { caseSensitive: true }), ['cat']);
  assert.deepStrictEqual(found('ＣＡＴ', 'cat'), ['ＣＡＴ']);
});

test('長度改變的字元和 emoji 不會讓位置偏移', () => {
  assert.strictEqual('İ'.toLowerCase().length, 2);
  assert.deepStrictEqual(found('İİİ台灣', '台灣'), ['台灣']);
  assert.deepStrictEqual(found('😀İ 😀target', 'target'), ['target']);
  assert.deepStrictEqual(found('x😀y', 'x?y', { wildcard: true }), ['x😀y']);
  assert.deepStrictEqual(found('a     \n\t  b 台灣', ['a b', '台灣']), ['a     \n\t  b', '台灣']);
});

test('連續空白與換行視為一個空白', () => {
  assert.deepStrictEqual(found('machine\n    learning', 'machine learning'), ['machine\n    learning']);
  assert.deepStrictEqual(found('machine　learning', 'machine learning'), ['machine　learning']);
  assert.deepStrictEqual(found('machine　learning', 'machine learning', { foldWidth: false }), []);
  assert.deepStrictEqual(found('machine\u00a0learning', 'machine learning'), ['machine\u00a0learning']);
});

test('A7 較長者優先，落敗者整段捨棄', () => {
  assert.deepStrictEqual(found('台灣大學', ['台灣', '台灣大學']), ['台灣大學']);
  assert.deepStrictEqual(found('abcd', ['ab', 'bcd']), ['bcd']);
});

test('重疊：臨時 > 群組順序 > 長度 > 清單順序', () => {
  const run = (specs) => matcher.compile(specs).match('台灣大學').map((h) => h.data);
  const spec = (text, rank, order, data) => ({ text, rank, order, data });
  assert.deepStrictEqual(run([spec('台灣大學', 1, 0, 'group'), spec('灣大', 0, 0, 'temp')]), ['temp']);
  assert.deepStrictEqual(run([spec('台灣大學', 2, 0, 'second'), spec('台灣', 1, 0, 'first'), spec('大學', 2, 1, 'rest')]),
    ['first', 'rest']);
  assert.deepStrictEqual(run([spec('灣大', 1, 1, 'later'), spec('台灣', 1, 0, 'earlier')]), ['earlier']);
});

test('100 個關鍵字、10 萬字的比對時間', (t) => {
  const { specs, segments, chars } = require('./fixtures/benchmark.js')();
  const m = matcher.compile(specs);
  m.match(segments[0]);
  const started = performance.now();
  let hits = 0;
  for (const segment of segments) hits += m.match(segment).length;
  const perSegment = performance.now() - started;
  const single = segments.join('');
  const startedSingle = performance.now();
  m.match(single);
  const whole = performance.now() - startedSingle;
  t.diagnostic(`${specs.length} 個關鍵字、${chars} 字、${hits} 處命中：分 ${segments.length} 段 ${perSegment.toFixed(1)} ms，`
    + `合成單段 ${whole.toFixed(1)} ms`);
  assert.ok(hits > 1000);
  assert.ok(perSegment < 500);
});
