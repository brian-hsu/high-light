'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready } = require('./helpers.js');

const head = '<!doctype html><meta charset="utf-8">';
const routes = {
  '/main.html': `${head}<title>main</title>
    <p>台灣 台灣 遠端</p>
    <details id="more"><summary>更多</summary><p>台灣</p></details>
    <div style="display:none">台灣</div>
    <div style="visibility:hidden">台灣</div>
    <div id="collapsed" style="max-height:0;overflow:hidden"><p>台灣</p></div>
    <div style="margin-top:3000px">遠端</div>
    <iframe id="same" src="frame.html"></iframe>
    <iframe id="cross" src="http://other.test:{{PORT}}/frame.html"></iframe>`,
  '/frame.html': `${head}<p>框架裡的台灣</p>`,
  '/one.html': `${head}<p>台灣</p>`,
  '/zero.html': `${head}<p>什麼都沒有</p>`,
  '/n999.html': `${head}${'<p>台灣</p>'.repeat(999)}`,
  '/n1000.html': `${head}${'<p>台灣</p>'.repeat(1000)}`,
  '/feed.html': `${head}<div id="feed"><p>台灣</p></div>`,
};

async function setup(t) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  const data = settings([{ keywords: ['台灣', '遠端'] }]);
  await save(browser, data);
  const [taiwan, remote] = data.groups[0].keywords.map((k) => `${data.groups[0].id}:${k.id}`);

  const page = await browser.newPage();
  await page.send('Page.bringToFront');
  const worker = await browser.worker();
  const tabId = await worker.eval('chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)');
  const extension = await browser.extensionPage('options.html');
  await page.send('Page.bringToFront');

  const badge = async (expected) => {
    let actual;
    for (let i = 0; i < 150; i++) {
      actual = await extension.eval(`chrome.action.getBadgeText({ tabId: ${tabId} })`);
      if (actual === expected) return;
      await sleep(30);
    }
    assert.strictEqual(actual, expected);
  };
  const query = () => extension.eval(`chrome.runtime.sendMessage({ type: 'getCounts', tabId: ${tabId} })`);
  const go = async (name) => {
    await page.navigate(server.url(name));
    await ready(page);
  };
  return { server, browser, page, extension, tabId, badge, query, go, taiwan, remote };
}

test('主頁面與 iframe 的總數、收合區塊、iframe 移除', async (t) => {
  const { browser, page, badge, query, go, taiwan, remote } = await setup(t);
  await go('main.html');
  await badge('6');
  let result = await query();
  assert.deepStrictEqual(
    [result.total, result.topTotal, result.frameTotal, result.counts[taiwan], result.counts[remote], result.topCounts[taiwan]],
    [6, 4, 2, 4, 2, 2]);

  // 展開收合區塊後重新計算
  await page.eval('document.getElementById("more").open = true; document.getElementById("collapsed").style.maxHeight = "none"');
  result = await query();
  assert.strictEqual(result.topTotal, 6);
  await badge('8');

  await page.eval('document.getElementById("cross").remove()');
  await badge('7');
  await page.eval('document.getElementById("same").remove()');
  await badge('6');
  result = await query();
  assert.deepStrictEqual([result.total, result.frameTotal], [6, 0]);
  assert.deepStrictEqual(browser.errors, []);
});

test('0、999、1000 的顯示，換頁不殘留，動態載入後更新', async (t) => {
  const { browser, page, badge, query, go } = await setup(t);
  await go('zero.html');
  await sleep(300);
  await badge('');
  await go('n999.html');
  await badge('999');
  await go('n1000.html');
  await badge('999+');
  assert.strictEqual((await query()).total, 1000);

  await go('one.html');
  await badge('1');
  assert.strictEqual((await query()).total, 1);
  await go('zero.html');
  await badge('');
  assert.strictEqual((await query()).total, 0);

  // 上一頁（可能來自往返快取）
  await page.eval('history.back()');
  await page.waitFor('location.pathname === "/one.html"');
  await badge('1');
  await page.eval('history.pushState({}, "", "/spa")');
  await sleep(300);
  await badge('1');

  // A9 的數量部分
  await go('feed.html');
  await badge('1');
  await page.eval(`document.getElementById('feed').insertAdjacentHTML('beforeend', '<p>台灣 台灣</p>')`);
  await badge('3');
  await page.eval(`document.getElementById('feed').textContent = ''`);
  await badge('');
  assert.deepStrictEqual(browser.errors, []);
});

test('背景程式被暫停再啟動後數量仍正確；關閉分頁後清除', async (t) => {
  const { browser, page, extension, tabId, badge, query, go } = await setup(t);
  await go('main.html');
  await badge('6');

  const running = (await browser.targets()).find((t2) => t2.type === 'service_worker');
  await browser.send('Target.closeTarget', { targetId: running.targetId });
  for (let i = 0; i < 100 && (await browser.targets()).some((x) => x.targetId === running.targetId); i++) await sleep(50);
  assert.ok(!(await browser.targets()).some((x) => x.targetId === running.targetId), '背景程式應已停止');

  // 只有主頁面回報新數量；iframe 的數量要從 storage.session 取回
  await page.eval(`document.body.insertAdjacentHTML('afterbegin', '<p>台灣</p>')`);
  await badge('7');
  assert.strictEqual((await query()).total, 7);

  await page.close();
  await extension.waitFor(`chrome.storage.session.get('counts:${tabId}').then((d) => !d['counts:${tabId}'])`);
  assert.deepStrictEqual(browser.errors, []);
});
