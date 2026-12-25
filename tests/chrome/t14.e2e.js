'use strict';
// 標記樣式（F11）：底色、文字色、粗體、線條。以截圖像素確認實際畫出的結果。
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready, idle, ALL_TEXT } = require('./helpers.js');
const { openPage, openPopup } = require('./popup.js');
const { pixels } = require('./pixels.js');

const head = '<!doctype html><meta charset="utf-8">';
/** 一行一個關鍵字，字夠大、位置固定，方便取樣 */
const line = (id, text, extra = '') => `<p id="${id}" style="margin:0;height:60px;line-height:60px;${extra}">${text}</p>`;

const RED = [224, 49, 49];
const BLUE = [25, 113, 194];
const YELLOW = [255, 224, 102];

/** 取樣一行前 200×60 的像素統計 */
async function sample(browser, page, id) {
  const box = await page.eval(`(() => { const r = document.getElementById('${id}').getBoundingClientRect();
    return { x: r.x, y: r.y, width: 200, height: 60 }; })()`);
  return pixels(browser, page, box);
}

async function setup(t, groups, routes) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, settings(groups));
  const open = async (name) => {
    const page = await browser.newPage(server.url(name));
    await ready(page);
    await idle(page);
    await sleep(150);
    return page;
  };
  return { server, browser, open };
}

test('A15 底色和「無底色、粗體、波浪線」各自套用，網頁 HTML 不變', async (t) => {
  const body = head + line('a', '甲甲甲甲', 'font-size:32px') + line('b', '乙乙乙乙', 'font-size:32px')
    + line('plain', '乙乙乙乙', 'font-size:32px').replace('乙乙乙乙', '丙丙丙丙');
  const { browser, server } = await setup(t, [
    { keywords: ['甲甲甲甲'], color: '#ffe066' },
    { keywords: ['乙乙乙乙'], color: '#e03131', style: { background: false, textColor: 'auto', bold: true, line: 'wavy', lineColor: 'auto', fontScale: 1 } },
  ], { '/a15.html': body });
  // 先在沒有擴充處理過的狀態記下 HTML
  await save(browser, settings([]));
  const page = await browser.newPage(server.url('a15.html'));
  await ready(page);
  const html = await page.eval('document.documentElement.outerHTML');
  const plainBefore = await sample(browser, page, 'b');
  await save(browser, settings([
    { keywords: ['甲甲甲甲'], color: '#ffe066' },
    { keywords: ['乙乙乙乙'], color: '#e03131', style: { background: false, textColor: 'auto', bold: true, line: 'wavy', lineColor: 'auto', fontScale: 1 } },
  ]));
  await page.waitFor(`${ALL_TEXT}.length === 2`);
  await sleep(200);
  const a = await sample(browser, page, 'a');
  const b = await sample(browser, page, 'b');
  assert.ok(a.count(YELLOW) > 1000, '甲有黃色底');
  assert.ok(a.count([0, 0, 0]) > 100, '甲的文字是黑色');
  assert.strictEqual(a.count(RED), 0, '甲不受乙影響');
  assert.strictEqual(b.count(YELLOW), 0, '乙沒有底色');
  assert.ok(b.count(RED) > 300, '乙的文字和線條是標記色');
  assert.ok(b.ink > plainBefore.ink * 1.1, `粗體使筆畫變多：${plainBefore.ink} -> ${b.ink}`);
  await page.screenshot('t14-a15.png');
  assert.strictEqual(await page.eval('document.documentElement.outerHTML'), html);

  // 清除後沒有殘留
  await save(browser, settings([]));
  await page.waitFor('[...CSS.highlights.keys()].length === 0');
  assert.strictEqual(await page.eval('document.adoptedStyleSheets.length'), 0);
  assert.strictEqual(await page.eval('document.documentElement.outerHTML'), html);
  assert.ok((await sample(browser, page, 'b')).data === plainBefore.data, '畫面和標記前相同');
  assert.deepStrictEqual(browser.errors, []);
});

const STYLE = (fields) => ({ background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1, ...fields });

/** 每種樣式一行：[id, 關鍵字, 標記色, 樣式] */
const MATRIX = [
  ['bg', '有底色字', '#ffe066', STYLE({})],
  ['bgline', '底色底線', '#ffe066', STYLE({ line: 'underline' })],
  ['darkbg', '深底波浪', '#5f3dc4', STYLE({ line: 'wavy' })],
  ['under', '純底線字', '#e03131', STYLE({ background: false, textColor: 'keep', line: 'underline' })],
  ['wavy', '波浪線字', '#e03131', STYLE({ background: false, textColor: 'keep', line: 'wavy' })],
  ['strike', '刪除線字', '#e03131', STYLE({ background: false, textColor: 'keep', line: 'strike' })],
  ['bold', '原色粗體', '#e03131', STYLE({ background: false, textColor: 'keep', bold: true })],
  ['keepbg', '原色加底', '#ffe066', STYLE({ textColor: 'keep', line: 'underline' })],
  ['nobg', '無底標色', '#e03131', STYLE({ background: false, line: 'underline' })],
  ['custom', '自訂顏色', '#ffe066', STYLE({ textColor: '#1971c2', line: 'underline', lineColor: '#e03131' })],
];

test('三種線條、粗體、保持原色、自動顏色與個別顏色，淺色和深色網頁', async (t) => {
  const rows = MATRIX.map(([id, text]) => line(id, text, 'font-size:32px') + line(`${id}-h`, '對照文字', 'font-size:32px')).join('');
  const pair = (bg, fg) => `${head}<body style="margin:8px;background:${bg};color:${fg};columns:2">${rows}`;
  const groups = MATRIX.map(([, keyword, color, style]) => ({ keywords: [keyword], color, style }));
  groups.push({ keywords: ['個別顏色'], color: '#e03131', style: STYLE({ background: false, line: 'underline' }) });
  const { browser, open } = await setup(t, groups, {
    '/light.html': pair('#ffffff', '#222222'),
    '/dark.html': pair('#121212', '#cccccc'),
    '/one.html': head + line('k', '個別顏色', 'font-size:32px'),
  });

  for (const [name, fg, bg] of [['light', [34, 34, 34], [255, 255, 255]], ['dark', [204, 204, 204], [18, 18, 18]]]) {
    const page = await open(`${name}.html`);
    await page.send('Emulation.setDeviceMetricsOverride', { width: 900, height: 700, deviceScaleFactor: 1, mobile: false });
    await sleep(200);
    await page.screenshot(`t14-matrix-${name}.png`);
    const at = async (id) => sample(browser, page, id);
    assert.ok((await at('bg')).count(YELLOW) > 1000);
    assert.ok((await at('bgline')).count([0, 0, 0]) > 100, '有底色時線條與文字同為黑色');
    const deep = await at('darkbg');
    assert.ok(deep.count([255, 255, 255]) > 100, '深底色上文字與波浪線為白色');
    for (const id of ['under', 'wavy', 'strike']) {
      const s = await at(id);
      assert.ok(s.count(RED) > 80, `${name} ${id} 線條用標記色：${s.count(RED)}`);
      assert.ok(s.count(fg) > 100, `${name} ${id} 文字保持網頁原色`);
      assert.strictEqual(s.count(bg) > 5000, true);
    }
    // 三種線條的位置和形狀不同
    const [under, wavy, strike] = [await at('under'), await at('wavy'), await at('strike')];
    assert.ok(strike.rows(RED).at(-1) < under.rows(RED)[0], '刪除線在底線上方');
    assert.ok(wavy.rows(RED).length > under.rows(RED).length, '波浪線比底線高');
    const bold = await at('bold');
    const control = await at('bold-h');
    assert.strictEqual(bold.count(RED), 0);
    assert.strictEqual(bold.count(YELLOW), 0);
    assert.ok(bold.ink > 0 && control.ink > 0);
    const keep = await at('keepbg');
    assert.ok(keep.count(YELLOW) > 1000 && keep.count(fg) > 100, '保持原色：黃底上仍是網頁文字色');
    const nobg = await at('nobg');
    assert.ok(nobg.count(RED) > 200 && nobg.count(fg) === 0, '無底色的自動文字色為標記色');
    const custom = await at('custom');
    assert.ok(custom.count(BLUE) > 100 && custom.count(RED) > 80 && custom.count(YELLOW) > 1000);
    await page.close();
  }

  // 沒有底色時，個別關鍵字的顏色套用在文字和線條
  const data = settings(groups);
  data.groups.at(-1).keywords[0].color = '#1971c2';
  await save(browser, data);
  const page = await open('one.html');
  const s = await sample(browser, page, 'k');
  assert.ok(s.count(BLUE) > 300);
  assert.strictEqual(s.count(RED), 0);
  assert.deepStrictEqual(browser.errors, []);
});

test('粗體：相同文字加粗後筆畫變多，且隨字級調整，寬度不變', async (t) => {
  const body = head + line('s', '粗體測試', 'font-size:20px') + line('l', '粗體測試', 'font-size:48px');
  const style = STYLE({ background: false, textColor: 'keep', bold: true });
  const { browser, server } = await setup(t, [], { '/b.html': body });
  const page = await browser.newPage(server.url('b.html'));
  await ready(page);
  const before = [await sample(browser, page, 's'), await sample(browser, page, 'l')];
  await save(browser, settings([{ keywords: ['粗體測試'], style }]));
  await page.waitFor(`${ALL_TEXT}.length === 2`);
  await sleep(200);
  const after = [await sample(browser, page, 's'), await sample(browser, page, 'l')];
  await page.screenshot('t14-bold.png');
  for (const i of [0, 1]) {
    assert.ok(after[i].ink > before[i].ink * 1.1, `${i}: ${before[i].ink} -> ${after[i].ink}`);
  }
  assert.deepStrictEqual(browser.errors, []);
});

test('目前位置蓋過群組樣式；修改樣式後已開啟的分頁立即更新', async (t) => {
  const groups = [
    { keywords: ['波浪'], color: '#1971c2', style: STYLE({ background: false, bold: true, line: 'wavy' }) },
    { keywords: ['刪除'], color: '#1971c2', style: STYLE({ background: false, bold: true, line: 'strike' }) },
  ];
  const body = head + line('w', '波浪', 'font-size:40px') + line('d', '刪除', 'font-size:40px');
  const server = await startServer({ '/n.html': body });
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, settings(groups));
  const page = await openPage(browser, server.url('n.html'));
  const popup = await openPopup(browser, page.tabId);
  const CURRENT = '[...(CSS.highlights.get("hlx-current") || [])].map(String).join()';
  const ORANGE = [217, 72, 15];
  for (const [id, other, text] of [['w', 'd', '波浪'], ['d', 'w', '刪除'], ['w', 'd', '波浪']]) {
    await popup.send('Page.bringToFront'); // 背景分頁的滑鼠事件很慢
    await popup.click('#next');
    await page.waitFor(`${CURRENT} === "${text}"`);
    await page.send('Page.bringToFront');
    await sleep(250);
    const here = await sample(browser, page, id);
    const there = await sample(browser, page, other);
    assert.ok(here.count(ORANGE) > 1000, `${id} 是目前位置`);
    assert.strictEqual(here.count(BLUE), 0, `${id} 沒有殘留群組的線條或文字色`);
    assert.ok(there.count(BLUE) > 200 && there.count(ORANGE) === 0, `${other} 恢復群組樣式`);
    await page.screenshot(`t14-current-${id}.png`);
    assert.strictEqual(await page.eval(`${ALL_TEXT}.length`), 2, '每個命中只在一個標記裡');
  }

  // 修改樣式：不重新整理就更新
  await page.eval('window.marker = 1');
  const changed = structuredClone(await popup.eval('chrome.storage.local.get(null)'));
  changed.groups[1].style = STYLE({});
  changed.groups[1].color = '#ffe066';
  await save(browser, changed);
  await page.waitFor('CSS.highlights.get("hlx-c-ffe066")?.size === 1');
  await sleep(200);
  assert.ok((await sample(browser, page, 'd')).count(YELLOW) > 1000);
  assert.strictEqual(await page.eval('window.marker'), 1);
  assert.deepStrictEqual(browser.errors, []);
});
