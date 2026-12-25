'use strict';
// 放大字體（F11、6.1.1）：內容不變的網頁。動態更新見 t16。
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready, idle, ALL_TEXT } = require('./helpers.js');
const { openPage, openPopup } = require('./popup.js');

const STYLE = (fields) => ({ background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1, ...fields });
const big = (keyword, fontScale, fields = {}) => ({ keywords: [keyword], style: STYLE({ fontScale }), ...fields });

const head = '<!doctype html><meta charset="utf-8">';

/** 文件（含 shadow root）裡所有節點，存起來比對是不是同一批物件 */
const SNAPSHOT = `window.snapshot = () => {
  const nodes = [];
  const walk = (node) => {
    if (node.shadowRoot) walk(node.shadowRoot);
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) nodes.push([child, child.data]);
      walk(child);
    }
  };
  walk(document.documentElement);
  const shadow = [...document.querySelectorAll('*')].filter((e) => e.shadowRoot).map((e) => e.shadowRoot.innerHTML);
  return { nodes, html: document.documentElement.outerHTML + shadow.join() };
};
window.same = (a, b) => a.html === b.html && a.nodes.length === b.nodes.length
  && a.nodes.every(([node, data], i) => b.nodes[i][0] === node && node.data === data);`;

/** 放大元素：文字、實際字級相對於父層的倍數 */
const BIG = `(() => {
  const found = [...document.querySelectorAll('hlx-big')];
  for (const host of document.querySelectorAll('*')) if (host.shadowRoot) found.push(...host.shadowRoot.querySelectorAll('hlx-big'));
  return found.map((e) => [e.textContent, +(parseFloat(getComputedStyle(e).fontSize)
    / parseFloat(getComputedStyle(e.parentNode.nodeType === 1 ? e.parentNode : e.getRootNode().host).fontSize)).toFixed(3)]);
})()`;

/** 網頁不載入設定時的狀態，之後再套用 */
async function setup(t, routes) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  const open = async (name) => {
    const page = await browser.newPage(server.url(name));
    await ready(page);
    await page.eval(SNAPSHOT);
    await page.eval('window.before = snapshot()');
    return page;
  };
  const apply = async (page, groups) => {
    await page.isolated('HL.app.stats.scanMs = 0');
    await save(browser, settings(groups));
    if (groups.length) await idle(page);
    else await page.waitFor('CSS.highlights.size === 0');
    await sleep(250);
  };
  return { server, browser, open, apply };
}

test('A16、A18、A19 放大 1.4 倍，停用後恢復原狀', async (t) => {
  const body = `${head}<h1 id="h">台灣標題</h1><p id="p" style="font-size:20px">內文的台灣很大，<b id="b">台</b>灣</p>`;
  const { browser, open, apply } = await setup(t, { '/a.html': body });
  const page = await open('a.html');
  await apply(page, [big('台灣', 1.4)]);

  // A16、A19：標題和內文各自以原本字級為基準；跨 <b> 的兩個字都放大、<b> 保留
  assert.deepStrictEqual(await page.eval(BIG), [['台灣', 1.4], ['台灣', 1.4], ['台', 1.4], ['灣', 1.4]]);
  assert.deepStrictEqual(await page.eval(ALL_TEXT), ['台灣', '台灣', '台灣']);
  assert.strictEqual(await page.eval('document.querySelector("#b").firstElementChild.localName'), 'hlx-big');
  assert.strictEqual(await page.eval('document.querySelector("#p").textContent'), '內文的台灣很大，台灣');
  assert.strictEqual(await page.eval(`getComputedStyle(document.querySelector('hlx-big')).lineHeight`),
    await page.eval(`getComputedStyle(document.querySelector('hlx-big')).fontSize`), '行高壓在 1');
  const count = await page.isolated('HL.app.count()');
  assert.strictEqual(count.total, 3);
  await page.screenshot('t15-scale.png');

  // 頁面靜止時不反覆重新掃描
  const stats = await page.isolated('({ ...HL.app.stats })');
  await sleep(1200);
  const later = await page.isolated('({ ...HL.app.stats })');
  assert.deepStrictEqual([later.flushes, later.unitsScanned], [stats.flushes, stats.unitsScanned]);
  assert.strictEqual(later.flushes, 0, '自己的修改不觸發重新掃描');

  // A18：停用群組後 HTML 和文字節點恢復，原本的節點是同一個物件
  await apply(page, []);
  assert.ok(await page.eval('same(before, snapshot())'));
  assert.strictEqual(await page.eval('document.adoptedStyleSheets.length'), 0);
  assert.deepStrictEqual(browser.errors, []);
});

test('各種倍數、同段多個命中、放大與不放大並存、頁面樣式干擾與 Shadow DOM', async (t) => {
  const body = `${head}<style>
      span, p *, div > * { font-size: 9px !important; margin: 0 30px !important; padding: 5px !important; display: block !important }
      p span.keep { display: inline !important; font-size: 24px !important; margin: 0 !important; padding: 0 !important }
    </style>
    <p id="multi">甲倍、乙倍、丙倍、丁倍、普通詞、甲倍<span class="keep">甲倍</span></p>
    <div id="host"></div>
    <script>document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML =
      '<style>* { font-size: 30px !important }</style><p>影子裡的甲倍和乙倍</p>';</script>`;
  const { browser, open, apply } = await setup(t, { '/b.html': body });
  const page = await open('b.html');
  const groups = [big('甲倍', 1.2), big('乙倍', 1.4), big('丙倍', 1.6), big('丁倍', 2), { keywords: ['普通詞'] }];
  await apply(page, groups);

  const sizes = await page.eval(BIG);
  assert.deepStrictEqual(sizes, [['甲倍', 1.2], ['乙倍', 1.4], ['丙倍', 1.6], ['丁倍', 2], ['甲倍', 1.2], ['甲倍', 1.2],
    ['甲倍', 1.2], ['乙倍', 1.4]]);
  assert.deepStrictEqual(await page.eval(`[...document.querySelector('#multi').querySelectorAll('hlx-big')].map((e) => {
    const s = getComputedStyle(e); return [s.display, s.marginLeft, s.paddingLeft]; })[0]`), ['inline', '0px', '0px']);
  assert.strictEqual(await page.eval('document.querySelector("#multi").textContent'), '甲倍、乙倍、丙倍、丁倍、普通詞、甲倍甲倍');
  const count = await page.isolated('HL.app.count()');
  assert.strictEqual(count.total, 9);
  assert.strictEqual(Object.values(count.counts).reduce((a, b) => a + b), 9);
  assert.strictEqual(await page.eval(`[...CSS.highlights].flatMap(([, h]) => [...h]).filter((r) => String(r) === '普通詞')
    .every((r) => r.startContainer.parentElement.localName === 'p')`), true, '不放大的命中不包裝');
  await page.screenshot('t15-mixed.png');

  await apply(page, []);
  assert.ok(await page.eval('same(before, snapshot())'));

  // 只有不放大的群組時，網頁完全不變
  await apply(page, [{ keywords: ['甲倍', '普通詞'] }]);
  assert.ok(await page.eval('same(before, snapshot())'));
  assert.strictEqual(await page.eval('document.adoptedStyleSheets.length'), 1);
  assert.deepStrictEqual(browser.errors, []);
});

test('flex、grid 容器不會被拆成多個項目', async (t) => {
  const row = (display) => `<div id="${display}" style="display:${display};gap:40px;width:max-content;font-size:20px">Hello 台灣 World</div>`;
  const body = `${head}${row('flex')}${row('grid')}${row('inline-flex')}
    <button id="btn" style="display:flex;gap:30px;font-size:20px"></button>
    <script>document.getElementById('btn').append('搜尋 ', '台灣', document.createComment(''), ' 資料');</script>`;
  const { browser, open, apply } = await setup(t, { '/f.html': body });
  const page = await open('f.html');
  const widths = () => page.eval('["flex","grid","inline-flex","btn"].map((id) => document.getElementById(id).getBoundingClientRect())'
    + '.map((r) => [Math.round(r.width), Math.round(r.height)])');
  const before = await widths();
  await apply(page, [big('台灣', 1.4)]);
  const after = await widths();
  for (const i of [0, 1, 2]) {
    assert.ok(after[i][0] - before[i][0] >= 0 && after[i][0] - before[i][0] < 30, `${i}: 只增加放大的寬度 ${before[i]} -> ${after[i]}`);
    assert.ok(after[i][1] < before[i][1] + 10, `${i}: 仍是一行`);
  }
  assert.ok(after[3][1] < before[3][1] + 10, '按鈕仍是一行');
  assert.strictEqual(await page.eval('document.getElementById("flex").innerText'), 'Hello 台灣 World');
  assert.strictEqual(await page.eval('document.getElementById("btn").innerText'), '搜尋 台灣 資料');
  assert.strictEqual(await page.eval(`${ALL_TEXT}.length`), 4);
  await page.screenshot('t15-flex.png');
  await apply(page, []);
  assert.ok(await page.eval('same(before, snapshot())'));
  assert.deepStrictEqual(browser.errors, []);
});

test('跳轉走完所有放大的命中，置中且維持放大', async (t) => {
  const gap = '<div style="height:1200px"></div>';
  const body = `${head}<p id="a">台灣 a 台灣</p>${gap}<p id="b"><b>台</b>灣 b</p>${gap}<p id="c">台灣 c</p>${gap}`;
  const server = await startServer({ '/n.html': body });
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, settings([big('台灣', 1.6, { color: '#ffe066' })]));
  const page = await openPage(browser, server.url('n.html'));
  await idle(page);
  const popup = await openPopup(browser, page.tabId);
  const current = `(() => {
    const [r] = CSS.highlights.get('hlx-current') || [];
    if (!r) return null;
    const box = r.getBoundingClientRect();
    const element = r.startContainer.parentElement;
    return { id: element.closest('p').id, text: r.toString(), tag: element.localName,
      size: parseFloat(getComputedStyle(element).fontSize), offset: Math.round(box.top + box.height / 2 - innerHeight / 2),
      top: box.top, bottom: box.bottom };
  })()`;
  const step = async (button, position, id) => {
    await popup.send('Page.bringToFront');
    await popup.click(button);
    await popup.waitFor(`document.getElementById("position").textContent === "${position}"`);
    const now = await page.eval(current);
    assert.strictEqual(now.id, id);
    assert.strictEqual(now.tag, 'hlx-big');
    assert.strictEqual(now.size, 25.6);
    assert.ok(now.top >= 0 && now.bottom <= await page.eval('innerHeight'));
    if (id === 'b' || id === 'c') assert.ok(Math.abs(now.offset) <= 6, `置中 ${now.offset}`);
  };
  await step('#next', '1 / 4', 'a');
  await step('#next', '2 / 4', 'a');
  await step('#next', '3 / 4', 'b');
  await page.send('Page.bringToFront');
  await sleep(100);
  await page.screenshot('t15-current.png');
  await step('#next', '4 / 4', 'c');
  await step('#next', '1 / 4', 'a');
  await step('#prev', '4 / 4', 'c');

  // 改設定重新包裝後，仍停在同一個命中
  await step('#prev', '3 / 4', 'b');
  await step('#prev', '2 / 4', 'a');
  const data = await popup.eval('chrome.storage.local.get(null)');
  data.groups[0].style.fontScale = 2;
  await save(browser, data);
  await page.waitFor(`(${current})?.size === 32`);
  // 直接向頁面詢問跳轉狀態（popup 上的數字只在命中數改變時更新）
  await popup.waitFor(`chrome.tabs.sendMessage(${page.tabId}, { type: 'navState' }, { frameId: 0 })
    .then((s) => s.index === 2 && s.total === 4)`);
  assert.deepStrictEqual(await page.eval(`(() => { const [r] = CSS.highlights.get('hlx-current');
    return [r.startContainer.parentElement.closest('p').id, r.startContainer.parentElement.previousSibling.data]; })()`), ['a', ' a ']);
  assert.deepStrictEqual(browser.errors, []);
});
