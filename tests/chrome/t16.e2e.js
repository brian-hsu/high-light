'use strict';
// 放大字體與動態網頁（F9、6.1.1、6.5）
const test = require('node:test');
const { describe, it } = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready, idle, ALL_TEXT } = require('./helpers.js');
const { startDisplay } = require('./xvfb.js');
const benchmark = require('../fixtures/benchmark.js');

const STYLE = { background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1.4 };
const GROUPS = [{ keywords: ['台灣'], style: STYLE }];
const head = '<!doctype html><meta charset="utf-8">';

const HTML = `document.getElementById('root').outerHTML`;
/** 放大元素的總數與巢狀數 */
const BIG = `({ big: document.querySelectorAll('hlx-big').length, run: document.querySelectorAll('hlx-run').length,
  nested: document.querySelectorAll('hlx-big hlx-big, hlx-run hlx-run').length })`;

/** 網頁腳本像框架一樣，一開始就記住原本的節點 */
const PAGE = `${head}<div id="root"><p id="p">前面台灣中間台灣後面</p><p id="q"><b>台</b>灣和其他</p>
  <div id="box"><p>搬移的台灣區塊</p></div><div id="target"></div>
  <div id="flex" style="display:flex;gap:8px">搜尋台灣資料</div></div>
  <script>
    window.p = document.getElementById('p'); window.t = p.firstChild;
    window.q = document.getElementById('q'); window.tail = q.lastChild;
    window.flex = document.getElementById('flex'); window.f = flex.firstChild;
    window.box = document.getElementById('box'); window.target = document.getElementById('target');
  </script>`;

/** 每種網頁更新：[名稱, 腳本] */
const UPDATES = [
  ['改寫文字（nodeValue）', 't.nodeValue = "改寫後的台灣和台灣大學"'],
  ['改寫成沒有關鍵字', 't.data = "什麼都沒有"'],
  ['改寫成和截短後相同的內容', 't.nodeValue = "前面"'],
  ['移除文字節點', 'p.removeChild(t)'],
  ['移除 flex 裡的文字節點', 'flex.removeChild(f)'],
  ['改寫 flex 裡的文字', 'f.nodeValue = "新的台灣內容"'],
  ['在文字前插入', 'p.insertBefore(document.createTextNode("台灣開頭"), t)'],
  ['在文字後插入', 't.after("緊接著台灣")'],
  ['插在下一個節點前', 'p.insertBefore(document.createElement("i"), t.nextSibling).textContent = "插入台灣"'],
  ['附加在最後', 'p.append("結尾台灣")'],
  ['覆寫整段（textContent）', 'p.textContent = "全部換掉的台灣內容"'],
  ['覆寫整段（innerHTML）', 'q.innerHTML = "<em>新的</em>台灣"'],
  ['用自己的內容接回去', 'p.innerHTML += "又一個台灣"'],
  ['textContent 累加', 'p.textContent += "又一個台灣"'],
  ['清空容器', 'while (p.firstChild) p.firstChild.remove()'],
  ['移除跨標籤命中的一半', 'tail.remove()'],
  ['改寫跨標籤命中的一半', 'tail.data = "灣區"'],
  ['搬移整個區塊', 'target.append(box)'],
  ['把子節點逐一搬到別處', 'while (p.firstChild) target.append(p.firstChild)'],
  ['複製整個區塊', 'target.append(box.cloneNode(true))'],
  ['移除整個區塊', 'box.remove()'],
  ['移除後再放回', 'box.remove(); setTimeout(() => target.append(box), 400)'],
  ['整棵換掉', 'document.getElementById("root").innerHTML = "<p>換頁後的台灣</p>"'],
];

async function setup(t, routes) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  return { server, browser };
}

async function open(browser, url) {
  const page = await browser.newPage(url);
  await ready(page);
  await idle(page);
  return page;
}

/** 等擴充處理完網頁的變動（很小的重掃 stats.scanMs 可能是 0，所以不用 idle） */
async function rescanned(page) {
  await sleep(600);
  await page.waitFor('HL.app.enlarged', { contextEval: (e) => page.isolated(e) });
}

// 情境很多，分成幾組各用一個 Chrome 同時跑
describe('A17 網頁更新後，內容和沒有擴充時相同，新內容重新放大', { concurrency: true }, () => {
  const PARTS = 4;
  for (let part = 0; part < PARTS; part++) {
    it(`第 ${part + 1} 組`, (t) => checkUpdates(t, UPDATES.filter((_, i) => i % PARTS === part)));
  }
});

async function checkUpdates(t, updates) {
  const { server, browser } = await setup(t, { '/u.html': PAGE });
  // 沒有擴充介入時的結果
  await save(browser, settings([]));
  const expected = [];
  for (const [, script] of updates) {
    const page = await browser.newPage(server.url('u.html'));
    await ready(page);
    await page.eval(script);
    await sleep(500);
    expected.push(await page.eval(`({ html: ${HTML}, text: document.getElementById('root').textContent })`));
    await page.close();
  }

  await save(browser, settings(GROUPS));
  for (const [i, [name, script]] of updates.entries()) {
    const page = await open(browser, server.url('u.html'));
    assert.strictEqual((await page.eval(BIG)).big, 6, name);
    // 更新的同一輪事件結束時就已經還原，不會畫出錯誤內容
    const immediate = await page.eval(`(async () => { ${script}; await null;
      return document.getElementById('root').textContent; })()`);
    await rescanned(page).catch(async (error) => {
      throw new Error(`${name}：${error.message} ${JSON.stringify(await page.isolated('HL.app.stats'))}`);
    });
    const enlarged = await page.eval(`({ text: document.getElementById('root').textContent, ...${BIG},
      hits: ${ALL_TEXT}, sizes: [...document.querySelectorAll('hlx-big')].every((e) => e.dataset.s === '1.4') })`);
    if (name !== '移除後再放回') assert.strictEqual(immediate, expected[i].text, `${name}：更新當下`);
    assert.strictEqual(enlarged.text, expected[i].text, name);
    assert.strictEqual(enlarged.nested, 0, `${name}：不重複包裝`);
    // 命中的字都放大了
    const visible = expected[i].text.split('台灣').length - 1;
    assert.strictEqual(enlarged.hits.length, visible, `${name}：命中數 ${enlarged.hits}`);
    const bigText = await page.eval(`[...document.querySelectorAll('hlx-big')].map((e) => e.textContent).join('')`);
    assert.strictEqual(bigText, '台灣'.repeat(visible), `${name}：放大的字`);
    // 停用後的 HTML 和沒有擴充時完全相同
    await save(browser, settings([]));
    await page.waitFor('CSS.highlights.size === 0');
    assert.strictEqual(await page.eval(HTML), expected[i].html, name);
    await save(browser, settings(GROUPS));
    await page.close();
  }
  assert.deepStrictEqual(browser.errors, []);
}

test('連續快速更新同一段文字，內容正確沒有殘留或重複', async (t) => {
  const { server, browser } = await setup(t, { '/u.html': PAGE });
  await save(browser, settings(GROUPS));
  const page = await open(browser, server.url('u.html'));
  await page.eval(`new Promise((done) => {
    let i = 0;
    const timer = setInterval(() => {
      t.nodeValue = '第' + i + '次台灣'; f.nodeValue = '台灣第' + i + '次';
      if (++i === 200) { clearInterval(timer); done(); }
    }, 7);
  })`);
  await rescanned(page);
  assert.strictEqual(await page.eval('p.textContent'), '第199次台灣');
  assert.strictEqual(await page.eval('flex.textContent'), '台灣第199次');
  assert.deepStrictEqual(await page.eval(`[p, flex].map((e) => e.querySelectorAll('hlx-big').length)`), [1, 1]);
  assert.deepStrictEqual(browser.errors, []);
});

/** 網頁持有原本的文字節點，直接在上面讀寫（A17、6.1.1） */
const HELD = `${head}<div id="root"><p id="p">前面台灣後面</p><p id="u">台灣開頭</p>
  <div id="flex" style="display:flex;gap:8px">搜尋台灣資料</div><p id="m">前台灣後</p></div><div id="host"></div>
  <script>
    host.attachShadow({ mode: 'open' }).innerHTML = '<p>影子台灣內</p>';
    window.t = p.firstChild; window.start = u.firstChild; window.f = flex.firstChild;
    window.shade = host.shadowRoot.firstChild.firstChild;
    // 像比對新舊內容的函式庫：按位置比較子節點，不同才寫入
    window.put = (i, value) => { const node = m.childNodes[i]; if (!node) m.append(value); else if (node.nodeValue !== value) node.nodeValue = value; };
  </script>`;

const NODE_CASES = [
  ['appendData', 't.appendData("接上")'],
  ['data +=', 't.data += "接上"'],
  ['nodeValue +=', 't.nodeValue += "接上"'],
  ['insertData 接在最後', 't.insertData(t.length, "接上")'],
  ['insertData 插在中間', 't.insertData(3, "插")'],
  ['replaceData', 't.replaceData(0, 2, "改")'],
  ['deleteData', 't.deleteData(0, 1)'],
  ['splitText', 'return t.splitText(5).data'],
  ['讀取', 'return [t.data, t.nodeValue, t.textContent, t.length, t.substringData(2, 3), t.cloneNode().data, t.wholeText]'],
  ['逐一走訪文字節點不重複', `const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let all = '';
    while (walker.nextNode()) all += walker.currentNode.nodeValue;
    return [all.replace(/\\s+/g, ''), [...p.childNodes].map((n) => n.textContent).join('')]`],
  ['用 Range 選到節點結尾', 'const r = document.createRange(); r.setStart(t, 3); r.setEnd(t, t.length); return r.toString()'],
  ['設定選取範圍到節點結尾', 'getSelection().setBaseAndExtent(t, 0, t, t.data.length); return getSelection().toString()'],
  ['開頭就是關鍵字時接字', 'start.data += "接上"; start.appendData("台灣")'],
  ['flex 容器裡接字', 'f.appendData("台灣"); f.data += "！"'],
  ['Shadow DOM 裡接字', 'shade.data += "接上台灣"'],
  ['分多次接字', 'for (let i = 0; i < 4; i++) { t.data += i; t.appendData("台灣"); await new Promise((r) => setTimeout(r, 350)); }'],
  ['段落 normalize', 'p.normalize(); return p.childNodes.length'],
  ['整頁 normalize（關鍵字在開頭）', 'root.normalize(); return [u.textContent, u.childNodes.length]'],
  ['前面加字後 normalize', 'p.prepend("先"); p.normalize(); return [p.childNodes.length, p.firstChild.data]'],
  ['移除後再拿回來用', `p.removeChild(t); await new Promise((r) => setTimeout(r, 600));
    const before = [t.data, t.length]; t.data = "換成台灣"; p.append(t); return [...before, t.data, t.length]`],
  ['移除後立刻接字再放回', 'p.removeChild(t); t.appendData("接上台灣"); p.append(t); return t.data'],
  ['比對後沒有寫入、只移除多出的節點', 'put(0, "前台灣後"); while (m.childNodes.length > 1) m.lastChild.remove()'],
  ['比對後寫進後面的節點', `put(0, "前台灣後"); const b = document.createElement("b"); b.textContent = "粗";
    if (m.childNodes[1]) m.childNodes[1].replaceWith(b); else m.append(b);
    put(2, "尾台灣"); while (m.childNodes.length > 3) m.lastChild.remove()`],
];

test('網頁在原本的文字節點上讀寫，結果和沒有擴充時相同', async (t) => {
  const { server, browser } = await setup(t, { '/h.html': HELD });
  const TEXT = `root.textContent + '|' + host.shadowRoot.textContent`;
  const MARKUP = `root.outerHTML + host.shadowRoot.innerHTML`;
  const BIG_TEXT = `[...document.querySelectorAll('hlx-big'), ...host.shadowRoot.querySelectorAll('hlx-big')].map((e) => e.innerText)`;
  const run = (page, script) => page.eval(`(async () => { const value = await (async () => { ${script} })();
    return { value: value ?? null, text: ${TEXT} }; })()`);

  await save(browser, settings([]));
  const expected = [];
  for (const [, script] of NODE_CASES) {
    const page = await browser.newPage(server.url('h.html'));
    await ready(page);
    const result = await run(page, script);
    await sleep(100);
    expected.push({ ...result, html: await page.eval(MARKUP) });
    await page.close();
  }

  await save(browser, settings(GROUPS));
  for (const [i, [name, script]] of NODE_CASES.entries()) {
    await t.test(name, async () => {
      const page = await open(browser, server.url('h.html'));
      assert.strictEqual((await page.eval(BIG_TEXT)).length, 5, '開始時都已放大');
      const { value, text } = await run(page, script);
      assert.deepStrictEqual(value, expected[i].value, '讀到的值');
      assert.strictEqual(text, expected[i].text, '寫入當下');
      await rescanned(page);
      const visible = text.split('台灣').length - 1;
      assert.strictEqual(await page.eval(TEXT), expected[i].text, '重新掃描後');
      assert.deepStrictEqual(await page.eval(BIG_TEXT), Array(visible).fill('台灣'), '新內容重新放大');
      assert.strictEqual((await page.eval(ALL_TEXT)).length, visible, '命中數');
      assert.strictEqual((await page.eval(BIG)).nested, 0, '不重複包裝');
      await save(browser, settings([]));
      await page.waitFor('CSS.highlights.size === 0');
      assert.strictEqual(await page.eval(MARKUP), expected[i].html, '停用後');
      await save(browser, settings(GROUPS));
      await page.close();
    });
  }
  assert.deepStrictEqual(browser.errors, []);
});

/** 網頁在每次文字變動時讀取節點（操作錄影、比對類的腳本） */
const WATCH = (property) => `${head}<p id="p">前面台灣後面</p><p>另一段台灣</p><script>
  window.t = p.firstChild; window.seen = [];
  new MutationObserver((list) => {
    for (const r of list) if (r.type === 'characterData') seen.push(r.target.${property});
  }).observe(document, { subtree: true, characterData: true });
</script>`;

test('網頁每次變動都讀取節點時不會停不下來，內容正確', async (t) => {
  const { server, browser } = await setup(t, { '/data.html': WATCH('data'), '/text.html': WATCH('textContent') });
  await save(browser, settings(GROUPS));
  // [頁面, 穩定後的放大數]：讀 data 的節點還原幾次後就不再放大；只讀 textContent 不影響
  for (const [name, big] of [['data', 0], ['text', 2]]) {
    const page = await browser.newPage(server.url(`${name}.html`));
    await ready(page);
    await sleep(3000);
    const seen = await page.eval('seen.length');
    const flushes = await page.isolated('HL.app.stats.flushes');
    await sleep(1000);
    assert.strictEqual(await page.eval('seen.length'), seen, `${name}：停下來了`);
    assert.strictEqual(await page.isolated('HL.app.stats.flushes'), flushes, `${name}：停下來了`);
    assert.strictEqual(await page.eval('document.body.querySelectorAll("p")[0].textContent'), '前面台灣後面', name);
    assert.strictEqual((await page.eval(BIG)).big, big, name);
    assert.strictEqual((await page.eval(ALL_TEXT)).length, 2, `${name}：仍有標記`);
    await page.close();
  }
  assert.deepStrictEqual(browser.errors, []);
});

test('iframe 裡原本的文字節點上接字', async (t) => {
  const { server, browser } = await setup(t, { '/f.html': `${head}<iframe id="f" srcdoc="<meta charset=utf-8><p>框內台灣文字</p>"></iframe>` });
  await save(browser, settings(GROUPS));
  const page = await browser.newPage(server.url('f.html'));
  await page.waitFor(`f.contentDocument.querySelectorAll('hlx-big').length === 1`);
  const text = await page.eval(`(() => { const node = f.contentDocument.querySelector('p').firstChild;
    f.contentWindow.held = node; node.data += '接上'; return f.contentDocument.body.textContent; })()`);
  assert.strictEqual(text, '框內台灣文字接上');
  await page.waitFor(`f.contentDocument.querySelectorAll('hlx-big').length === 1`);
  assert.strictEqual(await page.eval('f.contentDocument.body.textContent'), '框內台灣文字接上');
  assert.deepStrictEqual(browser.errors, []);
});

test('無限捲動和單頁式切換：新內容放大，舊紀錄清除，跳轉可以繼續', async (t) => {
  const items = Array.from({ length: 5 }, (_, i) => `<p style="margin:0;height:300px">第 ${i} 則台灣</p>`).join('');
  const { server, browser } = await setup(t, { '/i.html': `${head}<main id="m">${items}</main>
    <script>
      let n = 5;
      addEventListener('scroll', () => {
        if (innerHeight + scrollY < document.body.scrollHeight - 10) return;
        for (let i = 0; i < 5; i++) m.insertAdjacentHTML('beforeend', '<p style="margin:0;height:300px">第 ' + n++ + ' 則台灣</p>');
      });
      window.go = (page) => { history.pushState({}, '', '?p=' + page); m.innerHTML = '<p>分頁' + page + '的台灣</p><p>又是台灣</p>'; };
    </script>` });
  await save(browser, settings(GROUPS));
  const page = await open(browser, server.url('i.html'));
  await page.send('Page.bringToFront');
  for (let i = 1; i <= 3; i++) {
    await page.eval('scrollTo(0, document.body.scrollHeight)');
    await page.waitFor(`document.querySelectorAll('p').length >= ${5 + i * 5}`);
    await rescanned(page);
  }
  const paragraphs = await page.eval('document.querySelectorAll("p").length');
  assert.strictEqual((await page.eval(BIG)).big, paragraphs);
  assert.strictEqual((await page.isolated('HL.app.count()')).total, paragraphs);

  // 跳轉後頁面更新，仍從目前位置繼續
  const worker = await browser.worker();
  const nav = (direction) => worker.eval(`chrome.tabs.query({ active: true, lastFocusedWindow: true })
    .then(([tab]) => chrome.tabs.sendMessage(tab.id, { type: 'nav', direction: ${direction} }, { frameId: 0 }))`);
  await page.eval('scrollTo(0, 0)');
  await nav(1);
  await nav(1);
  const third = await nav(1);
  assert.strictEqual(third.index, 3);
  // 改寫目前命中所在的段落，並在前面插入一段
  await page.eval(`(() => { const p = m.children[2]; p.textContent = '改過的第 2 則台灣';
    m.insertAdjacentHTML('afterbegin', '<p>插隊的台灣</p>'); })()`);
  await rescanned(page);
  const next = await nav(1);
  assert.deepStrictEqual([next.index, next.total], [5, paragraphs + 1]);
  assert.match(await page.eval(`[...CSS.highlights.get('hlx-current')][0].startContainer.parentElement.closest('p').textContent`), /第 3 則/);

  // 單頁式切換
  for (let i = 1; i <= 5; i++) {
    await page.eval(`go(${i})`);
    await rescanned(page);
  }
  assert.deepStrictEqual(await page.eval(BIG), { big: 2, run: 0, nested: 0 });
  assert.strictEqual(await page.isolated('HL.app.wrapCount'), 6, '兩段各三個紀錄中的節點，舊的已清除');
  assert.strictEqual(await page.isolated('HL.app.units.size < 6'), true);
  assert.deepStrictEqual(browser.errors, []);
});

test('伺服器端產生內容的頁面：啟動完成前不插入元素', async (t) => {
  // 模擬 hydration：載入事件前比對伺服器給的 HTML
  const { server, browser } = await setup(t, {
    '/h.html': `${head}<div id="root"><p>台灣</p></div><img src="/slow.png">
      <script>
        const before = root.innerHTML;
        window.mismatch = null;
        addEventListener('load', () => setTimeout(() => { window.mismatch = root.innerHTML !== before; }, 50));
      </script>`,
  });
  await save(browser, settings(GROUPS));
  const page = await browser.newPage(server.url('h.html'));
  await page.waitFor('window.mismatch !== null');
  assert.strictEqual(await page.eval('window.mismatch'), false);
  await page.waitFor('document.querySelectorAll("hlx-big").length === 1');
  assert.deepStrictEqual(browser.errors.filter((e) => !e.includes('slow.png')), []);
});

test('選取文字後頁面重新掃描，選取的內容不變', async (t) => {
  const { server, browser } = await setup(t, { '/u.html': PAGE });
  await save(browser, settings(GROUPS));
  const page = await open(browser, server.url('u.html'));
  const selected = () => page.eval(`getSelection().toString()`);
  const cases = [
    ['跨放大與未放大', `getSelection().setBaseAndExtent(document.querySelector('#p hlx-big').firstChild, 1, document.querySelectorAll('#p hlx-big')[1].nextSibling, 2)`],
    ['反向選取', `getSelection().setBaseAndExtent(document.querySelectorAll('#p hlx-big')[1].nextSibling, 2, document.querySelector('#p hlx-big').firstChild, 1)`],
    ['整段', `getSelection().selectAllChildren(p)`],
    ['只有放大的字', `getSelection().selectAllChildren(document.querySelector('#p hlx-big'))`],
    ['flex 容器內', `getSelection().setBaseAndExtent(document.querySelector('hlx-run').firstChild, 1, document.querySelector('hlx-run hlx-big').firstChild, 2)`],
  ];
  for (const [name, script] of cases) {
    await page.eval(script);
    const before = await selected();
    assert.ok(before, name);
    const direction = () => page.eval(`(() => { const s = getSelection(); const r = s.getRangeAt(0);
      return s.anchorNode === r.startContainer && s.anchorOffset === r.startOffset; })()`);
    const forward = await direction();
    const scanned = await page.isolated('HL.app.stats.unitsScanned');
    // 同一個單位的其他地方有變動，整個單位還原後重新包裝
    await page.eval(`(name => { const host = name === 'flex 容器內' ? flex : p;
      host.append(document.createElement('i')); })(${JSON.stringify(name)})`);
    await rescanned(page);
    assert.ok(await page.isolated('HL.app.stats.unitsScanned') > scanned, `${name}：有重新掃描`);
    assert.strictEqual(await selected(), before, name);
    assert.strictEqual(await direction(), forward, `${name}：方向不變`);
    assert.strictEqual((await page.eval(BIG)).big, 6, name);
  }
  // 停用（全部還原）時選取也不變
  await page.eval(cases[0][1]);
  const before = await selected();
  await save(browser, settings([]));
  await page.waitFor('CSS.highlights.size === 0');
  assert.strictEqual(await selected(), before);
  assert.deepStrictEqual(browser.errors, []);
});

test('用滑鼠拖曳選取時不改動文字；右鍵加入放大群組', async (t) => {
  const screen = await startDisplay();
  const body = `${head}<body style="margin:0;font-size:24px"><p id="p" style="margin:0;padding:20px">選我選我台灣蘋果香蕉很好吃</p>`;
  const server = await startServer({ '/s.html': body });
  const browser = await launch(screen.launchOptions);
  t.after(async () => { await browser.close(); server.close(); screen.close(); });
  await save(browser, settings(GROUPS));
  const page = await open(browser, server.url('s.html'));
  await page.send('Page.bringToFront');
  await sleep(500);

  /** 某個字左緣的頁面座標。在隔離環境量，網頁環境讀取節點會讓擴充還原 */
  const at = (char) => page.isolated(`(() => {
    const walker = document.createTreeWalker(document.getElementById('p'), NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const i = node.data.indexOf('${char}');
      if (i === -1) continue;
      const range = new Range(); range.setStart(node, i); range.setEnd(node, i + 1);
      const r = range.getBoundingClientRect();
      return { x: r.left + 1, y: r.top + r.height / 2 };
    }
  })()`);
  // 按住滑鼠拖曳，期間頁面更新
  const mouse = (type, point, buttons) => page.send('Input.dispatchMouseEvent',
    { type, ...point, button: 'left', buttons, clickCount: 1 });
  const from = await at('蘋');
  await mouse('mousePressed', from, 1);
  await mouse('mouseMoved', await at('很'), 1);
  assert.strictEqual(await page.eval('getSelection().toString()'), '蘋果香蕉');
  const scanned = await page.isolated('HL.app.stats.unitsScanned');
  await page.eval('p.append("！")');
  await sleep(700);
  assert.strictEqual(await page.isolated('HL.app.stats.unitsScanned'), scanned, '按住期間不重掃');
  await mouse('mouseMoved', await at('好'), 1);
  assert.strictEqual(await page.eval('getSelection().toString()'), '蘋果香蕉很');
  await mouse('mouseReleased', await at('好'), 0);
  await rescanned(page);
  assert.strictEqual(await page.eval('getSelection().toString()'), '蘋果香蕉很');
  assert.strictEqual((await page.eval(BIG)).big, 1);

  // 選取跨過放大文字，用原生右鍵選單加入放大群組
  await page.isolated(`(() => { const s = getSelection(); const big = document.querySelector('hlx-big');
    s.setBaseAndExtent(big.previousSibling, big.previousSibling.length - 2, big, 1); })()`);
  assert.strictEqual(await page.eval('getSelection().toString()'), '選我台灣');
  const point = await at('台');
  const view = await page.eval(`({ x: screenX + (outerWidth - innerWidth) / 2, y: screenY + outerHeight - innerHeight })`);
  await screen.click(Math.round(view.x + point.x + 5), Math.round(view.y + point.y), 3);
  await sleep(500);
  for (const key of ['Up', 'Up', 'Right']) await screen.key(key);
  await sleep(300);
  await screen.key('Down'); // 臨時標記之後的第一個群組
  await screen.screenshot('t16-menu.png');
  await screen.key('Return');
  const worker = await browser.worker();
  await worker.eval(`new Promise((done) => { const check = () => chrome.storage.local.get('groups')
    .then(({ groups }) => groups[0].keywords.length === 2 ? done() : setTimeout(check, 50)); check(); })`);
  assert.deepStrictEqual(await worker.eval('chrome.storage.local.get("groups").then((d) => d.groups[0].keywords.map((k) => k.text))'),
    ['台灣', '選我台灣']);
  await rescanned(page);
  assert.deepStrictEqual(await page.eval(ALL_TEXT), ['選我台灣'], '較長的關鍵字蓋過「台灣」');
  assert.strictEqual(await page.eval(`[...document.querySelectorAll('hlx-big')].map((e) => e.textContent).join()`), '選我台灣');
  await screen.screenshot('t16-added.png');
  assert.strictEqual((await page.eval(BIG)).nested, 0);
  assert.deepStrictEqual(browser.errors, []);
});

test('A14 基準頁面的群組全部放大時的效能', async (t) => {
  const { specs, segments, chars } = benchmark();
  const byOptions = new Map();
  for (const { text, options } of specs) {
    const key = JSON.stringify(options);
    if (!byOptions.has(key)) byOptions.set(key, { options, keywords: [], style: STYLE });
    byOptions.get(key).keywords.push(text);
  }
  const data = settings([...byOptions.values()]);
  const routes = {
    '/paragraphs.html': head + segments.map((s) => `<p>${s}</p>`).join('\n'),
    '/one-node.html': `${head}<div id="blob">${segments.join('')}</div>`,
    '/spans.html': `${head}<div>${segments.join('').match(/[\s\S]{1,20}/g).map((s) => `<span>${s}</span>`).join('')}</div>`,
  };
  const { server, browser } = await setup(t, routes);

  for (const name of Object.keys(routes)) {
    await save(browser, settings([]));
    const page = await browser.newPage();
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.longTasks = [];
      new PerformanceObserver((l) => longTasks.push(...l.getEntries().map((e) => Math.round(e.duration))))
        .observe({ type: 'longtask', buffered: true });` });
    await page.navigate(server.url(name.slice(1)));
    await ready(page);
    await page.send('Page.bringToFront');
    await sleep(1500); // 等頁面穩定，量到的掃描時間包含包裝
    const text = await page.eval('document.body.textContent');
    await page.eval('longTasks.length = 0');
    await save(browser, data);
    await idle(page);
    await sleep(800);
    const stats = await page.isolated('({ ...HL.app.stats })');
    const scanTasks = await page.eval('longTasks.splice(0)');
    const hits = await page.eval(`${ALL_TEXT}.length`);
    const big = await page.eval('document.querySelectorAll("hlx-big").length');
    assert.ok(hits > 1000 && big >= hits, `${hits} ${big}`);

    await page.eval(`window.timer = setInterval(() => {
      const p = document.createElement('p'); p.textContent = '台灣大學 machine learning'; document.body.append(p); }, 50)`);
    await sleep(1500);
    await page.eval('clearInterval(timer)');
    await sleep(500);
    const slice = await page.isolated('HL.app.stats.maxSliceMs');
    const busy = await page.eval('longTasks.splice(0)');

    // 還原全部
    const restore = await page.isolated('(() => { const t = performance.now(); HL.app.clear(); return performance.now() - t; })()');
    const layout = await page.eval('(() => { const t = performance.now(); document.body.offsetHeight; return performance.now() - t; })()');
    assert.ok((await page.eval('document.body.textContent')).startsWith(text));
    assert.strictEqual(await page.eval('document.querySelectorAll("hlx-big, hlx-run").length'), 0);
    t.diagnostic(`${name}：${chars} 字、${hits} 處全部放大；首次掃描 ${stats.scanMs.toFixed(1)} ms、最長單段 ${slice.toFixed(1)} ms、`
      + `還原 ${restore.toFixed(1)} ms（之後排版 ${layout.toFixed(1)} ms）；套用時 longtask [${scanTasks}]，持續變動時 longtask [${busy}]`);
    assert.ok(stats.scanMs < 500, `${name} 首次掃描 ${stats.scanMs}`);
    assert.ok(slice < 50, `${name} 最長單段 ${slice}`);
    await page.close();
  }
  assert.deepStrictEqual(browser.errors, []);
});
