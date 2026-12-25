'use strict';
const test = require('node:test');
const assert = require('node:assert');
const S = require('../extension/lib/storage.js');

/** 模擬 chrome.storage：非同步，且讀寫都是複本 */
function fakeArea() {
  const items = {};
  const delay = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
  return {
    items,
    async get(keys) {
      const snapshot = structuredClone(Object.fromEntries(keys.filter((k) => k in items).map((k) => [k, items[k]])));
      await delay();
      return snapshot;
    },
    async set(values) {
      const copy = structuredClone(values);
      await delay();
      Object.assign(items, copy);
    },
  };
}

function sample() {
  const data = S.defaults();
  const jobs = S.addGroup(data, { name: '求職關鍵字' });
  S.addKeywords(data, jobs.id, ['遠端', 'React'], { React: '#74c0fc' });
  const wild = S.addGroup(data, { name: '章節', options: { wildcard: true, caseSensitive: true } });
  S.addKeywords(data, wild.id, ['第?章']);
  S.updateGroup(data, wild.id, { siteMode: 'include', sites: ['example.com'], enabled: false, color: '#8ce99a' });
  S.updateGroup(data, jobs.id, { style: { background: false, textColor: 'keep', bold: true, line: 'wavy', lineColor: '#D9480F', fontScale: 1.4 } });
  S.updateGroup(data, wild.id, { style: { textColor: '#1971c2', line: 'strike', fontScale: 2 } });
  data.disabledSites.push('bank.example.org');
  data.enabled = false;
  return data;
}

test('預設值與資料結構', async () => {
  assert.deepStrictEqual(await S.createStore(fakeArea()).load(),
    { schemaVersion: 1, enabled: true, disabledSites: [], groups: [] });
  const group = S.addGroup(S.defaults());
  assert.deepStrictEqual(Object.keys(group), ['id', 'name', 'enabled', 'color', 'style', 'options', 'siteMode', 'sites', 'keywords']);
  assert.deepStrictEqual(group.options,
    { caseSensitive: false, wholeWord: false, wildcard: false, foldWidth: true, foldChinese: true });
});

test('群組與關鍵字的新增、修改、刪除、排序', () => {
  const data = sample();
  const [a, b] = data.groups;
  S.moveGroup(data, b.id, 0);
  assert.deepStrictEqual(data.groups.map((g) => g.name), ['章節', '求職關鍵字']);
  S.updateGroup(data, a.id, { name: '  工作  ' });
  assert.strictEqual(a.name, '工作');
  S.updateKeyword(data, a.id, a.keywords[0].id, { text: '遠距', color: '#FFA8A8' });
  assert.deepStrictEqual([a.keywords[0].text, a.keywords[0].color], ['遠距', '#ffa8a8']);
  S.moveKeyword(data, a.id, a.keywords[1].id, 0);
  assert.strictEqual(a.keywords[0].text, 'React');
  S.removeKeyword(data, a.id, a.keywords[0].id);
  assert.deepStrictEqual(a.keywords.map((k) => k.text), ['遠距']);
  S.removeGroup(data, a.id);
  assert.deepStrictEqual(data.groups.map((g) => g.name), ['章節']);
});

test('不接受的修改會丟出原因，資料不變', () => {
  const data = S.defaults();
  const group = S.addGroup(data);
  S.addKeywords(data, group.id, ['*', 'a']);
  assert.throws(() => S.updateGroup(data, group.id, { name: ' ' }), /名稱/);
  assert.throws(() => S.updateGroup(data, group.id, { options: { wildcard: true } }), /關鍵字「\*」/);
  assert.strictEqual(group.options.wildcard, false);
  assert.throws(() => S.updateKeyword(data, group.id, group.keywords[1].id, { text: '*' }), /已經有/);
});

test('多行關鍵字整理', () => {
  assert.deepStrictEqual(S.parseKeywordLines('  台灣 \r\n\n遠端\n台灣\n   \nmachine learning '),
    ['台灣', '遠端', 'machine learning']);
  const data = S.defaults();
  const group = S.addGroup(data, { options: { wildcard: true } });
  assert.deepStrictEqual(S.addKeywords(data, group.id, ['a', '*', 'a']),
    { added: ['a'], duplicates: ['a'], invalid: [{ text: '*', reason: S.addKeywords(data, group.id, ['*']).invalid[0].reason }] });
});

test('網域整理：接受完整網址', () => {
  assert.strictEqual(S.normalizeDomain('https://user@WWW.Example.com:8080/a?b#c'), 'www.example.com');
  assert.strictEqual(S.normalizeDomain('  example.com.  '), 'example.com');
  assert.strictEqual(S.normalizeDomain('*.example.com'), 'example.com');
  assert.strictEqual(S.normalizeDomain('example.com/path'), 'example.com');
  assert.strictEqual(S.normalizeDomain('localhost:3000'), 'localhost');
  for (const bad of ['', 'abc', 'a b.com', 'http://', '.com', 'foo..com', '-a.com']) {
    assert.strictEqual(S.normalizeDomain(bad), null, bad);
  }
});

test('www.example.com 符合 example.com，notexample.com 不符合', () => {
  assert.ok(S.hostMatches('example.com', ['example.com']));
  assert.ok(S.hostMatches('www.example.com', ['example.com']));
  assert.ok(!S.hostMatches('notexample.com', ['example.com']));
  assert.ok(!S.hostMatches('example.com', ['www.example.com']));
  const data = S.defaults();
  S.setSiteDisabled(data, 'example.com', true);
  S.setSiteDisabled(data, 'www.example.com', true);
  assert.deepStrictEqual(data.disabledSites, ['example.com']);
  S.setSiteDisabled(data, 'www.example.com', false);
  assert.deepStrictEqual(data.disabledSites, []);
});

test('A12 匯出、清空、再匯入後完全相同', async () => {
  const store = S.createStore(fakeArea());
  await store.update((data) => Object.assign(data, sample()));
  const before = await store.load();
  const file = S.exportData(before);
  await store.update((data) => Object.assign(data, S.defaults()));
  const parsed = S.parseImport(file);
  assert.ok(parsed.ok, parsed.error);
  await store.update((data) => Object.assign(data, S.applyImport(data, parsed.data, 'replace')));
  assert.deepStrictEqual(await store.load(), before);
});

test('合併匯入：同名群組都保留，識別碼不重複，停用清單取聯集', () => {
  const current = sample();
  const parsed = S.parseImport(S.exportData(current));
  const merged = S.applyImport(current, parsed.data, 'merge');
  assert.deepStrictEqual(merged.groups.map((g) => g.name), ['求職關鍵字', '章節', '求職關鍵字', '章節']);
  const ids = merged.groups.flatMap((g) => [g.id, ...g.keywords.map((k) => k.id)]);
  assert.strictEqual(new Set(ids).size, ids.length);
  assert.deepStrictEqual(merged.disabledSites, current.disabledSites);
  assert.strictEqual(merged.enabled, current.enabled);
  assert.strictEqual(current.groups.length, 2, '不修改原本的資料');
});

test('A13 格式錯誤的檔案會說明原因', () => {
  const good = JSON.parse(S.exportData(sample()));
  const broken = (change) => {
    const copy = structuredClone(good);
    change(copy);
    return S.parseImport(JSON.stringify(copy));
  };
  const cases = [
    [S.parseImport('{ 壞掉'), /JSON/],
    [S.parseImport('[]'), /匯出格式/],
    [S.parseImport('{}'), /schemaVersion/],
    [broken((d) => { d.schemaVersion = 2; }), /不支援的 schemaVersion：2/],
    [broken((d) => { d.enabled = 'yes'; }), /enabled/],
    [broken((d) => { delete d.groups; }), /群組清單/],
    [broken((d) => { d.disabledSites = ['???']; }), /網域/],
    [broken((d) => { d.groups[1].id = d.groups[0].id; }), /重複/],
    [broken((d) => { d.groups[0].color = 'red'; }), /顏色/],
    [broken((d) => { delete d.groups[0].options.wildcard; }), /比對選項/],
    [broken((d) => { d.groups[0].siteMode = 'some'; }), /siteMode/],
    [broken((d) => { d.groups[0].keywords[1].text = '  '; }), /第 2 個關鍵字/],
    [broken((d) => { d.groups[1].keywords[0].text = '*'; }), /萬用字元/],
    [broken((d) => { d.groups[0].keywords[0].color = 3; }), /顏色/],
  ];
  for (const [result, pattern] of cases) {
    assert.strictEqual(result.ok, false);
    assert.match(result.error, pattern);
  }
});

test('連續快速儲存、兩個頁面同時儲存都不遺失變更', async () => {
  const area = fakeArea();
  const options = S.createStore(area);
  const popup = S.createStore(area);
  await Promise.all(Array.from({ length: 40 }, (_, i) =>
    (i % 2 ? popup : options).update((data) => { S.addGroup(data, { name: `g${i}` }); })));
  assert.strictEqual((await options.load()).groups.length, 40);
});

test('修改操作失敗時不寫入', async () => {
  const area = fakeArea();
  const store = S.createStore(area);
  await assert.rejects(store.update((data) => S.updateGroup(data, 'nope', {})), /找不到/);
  assert.deepStrictEqual(area.items, {});
  await store.update((data) => { S.addGroup(data); });
  assert.strictEqual(area.items.groups.length, 1, '失敗後仍可繼續寫入');
});

// ---- 標記樣式（F11） ----

const { DEFAULT_STYLE, FONT_SCALES, LINES } = require('../extension/lib/styles.js');

test('新群組帶入預設樣式；修改時只更新傳入的欄位', () => {
  const data = S.defaults();
  const group = S.addGroup(data);
  assert.deepStrictEqual(group.style, { ...DEFAULT_STYLE });
  assert.notStrictEqual(group.style, DEFAULT_STYLE);
  S.updateGroup(data, group.id, { style: { bold: true } });
  S.updateGroup(data, group.id, { style: { textColor: '#AABBCC', line: 'underline' } });
  assert.deepStrictEqual(group.style, { ...DEFAULT_STYLE, bold: true, textColor: '#aabbcc', line: 'underline' });
  for (const fontScale of FONT_SCALES) S.updateGroup(data, group.id, { style: { fontScale } });
  for (const line of LINES) S.updateGroup(data, group.id, { style: { line } });
});

/** 每個樣式欄位的錯誤值 */
const BAD_VALUES = {
  background: ['yes', 1, null],
  textColor: ['red', '#fff', null, true],
  bold: ['true', 0, null],
  line: ['dotted', '', null],
  lineColor: ['keep', 'blue', null],
  fontScale: [1.3, '1.4', 0, 3, null],
};
const LABELS = { background: '底色', textColor: '文字色', bold: '粗體', line: '線條', lineColor: '線條顏色', fontScale: '字體大小' };

test('每個樣式欄位的錯誤值在修改和匯入時都會被拒絕，並指出群組和欄位', () => {
  assert.deepStrictEqual(Object.keys(BAD_VALUES), Object.keys(DEFAULT_STYLE));
  const data = sample();
  const before = structuredClone(data);
  const file = JSON.parse(S.exportData(data));
  for (const [field, values] of Object.entries(BAD_VALUES)) {
    const pattern = new RegExp(`群組「章節」的${LABELS[field]}（${field}）`);
    for (const value of values) {
      assert.throws(() => S.updateGroup(data, data.groups[1].id, { style: { [field]: value } }), pattern, `${field}=${value}`);
      const copy = structuredClone(file);
      copy.groups[1].style[field] = value;
      const result = S.parseImport(JSON.stringify(copy));
      assert.strictEqual(result.ok, false, `${field}=${value}`);
      assert.match(result.error, pattern);
    }
    const missing = structuredClone(file);
    delete missing.groups[1].style[field];
    assert.match(S.parseImport(JSON.stringify(missing)).error, pattern, `缺少 ${field}`);
  }
  for (const bad of [null, 'bold', []]) {
    const copy = structuredClone(file);
    copy.groups[0].style = bad;
    assert.match(S.parseImport(JSON.stringify(copy)).error, /群組「求職關鍵字」的標記樣式格式不正確/);
  }
  assert.deepStrictEqual(data, before, '被拒絕的修改不改動資料');
});

test('A21 沒有任何看得見的效果時不儲存並說明原因', async () => {
  const store = S.createStore(fakeArea());
  let id;
  await store.update((data) => { id = S.addGroup(data, { name: '甲' }).id; });
  const before = await store.load();
  const nothing = { background: false, textColor: 'keep', bold: false, line: 'none', fontScale: 1 };
  await assert.rejects(store.update((data) => S.updateGroup(data, id, { style: nothing })), /群組「甲」的標記樣式沒有任何看得見的效果/);
  assert.deepStrictEqual(await store.load(), before);
  const file = JSON.parse(S.exportData(before));
  Object.assign(file.groups[0].style, nothing);
  assert.match(S.parseImport(JSON.stringify(file)).error, /看得見的效果/);
  // 任何一種效果單獨存在都可以
  for (const effect of [{ background: true }, { textColor: 'auto' }, { textColor: '#000000' }, { bold: true },
    { line: 'underline' }, { fontScale: 1.2 }]) {
    await store.update((data) => S.updateGroup(data, id, { style: { ...nothing, ...effect } }));
  }
});

test('A20 沒有 style 的舊匯出檔可匯入，使用預設樣式', () => {
  const file = JSON.parse(S.exportData(sample()));
  for (const group of file.groups) delete group.style;
  const parsed = S.parseImport(JSON.stringify(file));
  assert.ok(parsed.ok, parsed.error);
  for (const group of parsed.data.groups) assert.deepStrictEqual(group.style, { ...DEFAULT_STYLE });
  assert.strictEqual(parsed.data.schemaVersion, 1);
});

test('既有資料沒有 style 時可讀取、修改、儲存，其他欄位不變', async () => {
  const area = fakeArea();
  const old = sample();
  for (const group of old.groups) delete group.style;
  Object.assign(area.items, structuredClone(old));
  const store = S.createStore(area);
  const loaded = await store.load();
  assert.deepStrictEqual(loaded, { ...old, groups: old.groups.map((g) => ({ ...g, style: { ...DEFAULT_STYLE } })) });
  assert.deepStrictEqual(area.items, old, '只讀取不寫入');
  await store.update((data) => S.updateGroup(data, old.groups[0].id, { name: '改名' }));
  const saved = await store.load();
  old.groups[0].name = '改名';
  assert.deepStrictEqual(saved, { ...old, groups: old.groups.map((g) => ({ ...g, style: { ...DEFAULT_STYLE } })) });
});
