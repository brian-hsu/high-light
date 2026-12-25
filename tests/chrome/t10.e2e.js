'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready } = require('./helpers.js');
const { openPage, openPopup } = require('./popup.js');
const { startDisplay } = require('./xvfb.js');

const gap = '<div style="height:1500px"></div>';
const routes = {
  '/nav.html': `<!doctype html><meta charset="utf-8"><title>nav</title>
    <p id="a">目標 a</p>${gap}
    <p id="b">目標 b、其他</p>${gap}
    <div id="scroller" style="height:100px;overflow:auto"><div style="height:600px"></div>
      <p id="c">目標 c</p><div style="height:600px"></div></div>
    <p style="display:none">目標 hidden</p>${gap}
    <div id="host"></div>${gap}
    <p id="d">目標 d、其他</p>${gap}
    <iframe src="frame.html"></iframe>
    <script>document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = '<p id="e">目標 e</p>';</script>`,
  '/frame.html': '<!doctype html><meta charset="utf-8"><p>目標 其他</p>',
};

/** 目前命中：所在元素 id、是否在畫面中間 */
const CURRENT = `(() => {
  const [range] = CSS.highlights.get('hlx-current') || [];
  if (!range) return null;
  const rect = range.getBoundingClientRect();
  const center = rect.top + rect.height / 2;
  let box = { top: 0, bottom: innerHeight };
  if (range.startContainer.parentElement.id === 'c') box = document.getElementById('scroller').getBoundingClientRect();
  return { id: range.startContainer.parentElement.id, text: range.toString(),
    visible: rect.top >= box.top && rect.bottom <= box.bottom, offset: Math.round(center - innerHeight / 2) };
})()`;

async function setup(t, options) {
  const server = await startServer(routes);
  const browser = await launch(options);
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, settings([{ keywords: ['目標', '其他'] }]));
  return { server, browser };
}

test('跳轉順序、循環、置中、篩選、頁面更新與 iframe 註記', async (t) => {
  const { server, browser } = await setup(t);
  const page = await openPage(browser, server.url('nav.html'));
  await page.eval('document.getElementById("b").scrollIntoView()');
  const popup = await openPopup(browser, page.tabId);
  const position = () => popup.eval('document.getElementById("position").textContent');
  const step = async (button, id, expected) => {
    await popup.click(button);
    await popup.waitFor(`document.getElementById("position").textContent === "${expected}"`);
    const current = await page.eval(CURRENT);
    assert.strictEqual(current.id, id, `位置 ${expected}`);
    assert.ok(current.visible, `${id} 應在可見範圍`);
    return current;
  };

  // 主頁面可見命中依序：a目標、b目標、b其他、c、e（shadow）、d目標、d其他
  assert.strictEqual(await position(), '0 / 7');
  await popup.waitFor('document.getElementById("frame-note").textContent.includes("另有 2 處")');
  const first = await step('#next', 'b', '2 / 7'); // 從畫面位置往下找
  assert.ok(Math.abs(first.offset) <= 5, `應置中，偏差 ${first.offset}`);
  await step('#next', 'b', '3 / 7');
  const inner = await step('#next', 'c', '4 / 7'); // 內部捲動區塊
  assert.ok(Math.abs(inner.offset) <= 5, `應置中，偏差 ${inner.offset}`);
  assert.ok(await page.eval('document.getElementById("scroller").scrollTop > 0'));
  await step('#next', 'e', '5 / 7');
  await step('#next', 'd', '6 / 7');
  await step('#next', 'd', '7 / 7');
  await step('#next', 'a', '1 / 7'); // 到底後回到第一個
  await step('#prev', 'd', '7 / 7');
  await page.screenshot('t10-current.png');

  // 只在「其他」之間跳轉
  await popup.eval('[...document.querySelectorAll(".keyword")].find((k) => k.querySelector(".text").textContent === "其他").id = "other"');
  await popup.click('#other');
  await popup.waitFor('document.getElementById("position").textContent === "2 / 2"');
  await popup.waitFor('document.getElementById("frame-note").textContent.includes("另有 1 處")');
  await step('#next', 'b', '1 / 2');
  await step('#next', 'd', '2 / 2');
  await step('#next', 'b', '1 / 2');
  await popup.screenshot('t10-popup-filter.png');
  await popup.click('#other');
  await popup.waitFor('document.getElementById("position").textContent === "3 / 7"');

  // 頁面更新：前面插入內容後仍可繼續；目前命中被移除時移到下一個
  await page.eval('document.body.insertAdjacentHTML("afterbegin", "<p id=new>目標 new</p>")');
  await popup.waitFor('document.getElementById("position").textContent === "4 / 8"');
  await page.eval('document.getElementById("b").remove()');
  await popup.waitFor('document.getElementById("position").textContent === "3 / 6"');
  assert.strictEqual((await page.eval(CURRENT)).id, 'c');
  await step('#next', 'e', '4 / 6');
  // 整個文字節點被換掉
  await page.eval('document.getElementById("host").shadowRoot.getElementById("e").textContent = "沒有了"');
  await popup.waitFor('document.getElementById("position").textContent === "4 / 5"');
  assert.strictEqual((await page.eval(CURRENT)).id, 'd');
  assert.deepStrictEqual(browser.errors, []);
});

test('快捷鍵在 popup 關閉時有效，且 Alt+J、Alt+K 沒有衝突', async (t) => {
  const screen = await startDisplay();
  t.after(() => screen.close());
  const { server, browser } = await setup(t, screen.launchOptions);
  const worker = await browser.worker();
  const commands = await worker.eval('chrome.commands.getAll()');
  assert.deepStrictEqual(
    commands.filter((c) => c.name.endsWith('-hit')).map((c) => [c.name, c.shortcut]).sort(),
    [['next-hit', 'Alt+J'], ['prev-hit', 'Alt+K']], 'Chrome 有衝突時 shortcut 會是空字串');

  const page = await browser.newPage(server.url('nav.html'));
  await ready(page);
  await page.send('Page.bringToFront');
  await sleep(500);
  const at = (id, text) => page.waitFor(`(${CURRENT})?.id === '${id}' && (${CURRENT}).text === '${text}'`);
  await screen.key('Alt_L+j');
  await at('a', '目標');
  await screen.key('Alt_L+j');
  await at('b', '目標');
  await screen.key('Alt_L+j');
  await at('b', '其他');
  await screen.key('Alt_L+k');
  await at('b', '目標');
  await screen.screenshot('t10-shortcut.png');
  assert.deepStrictEqual(browser.errors, []);
});
