'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { HIGHLIGHTS, ALL_TEXT, settings, save, ready } = require('./helpers.js');
const { openPage, openPopup } = require('./popup.js');

const head = '<!doctype html><meta charset="utf-8">';
const routes = {
  '/a.html': `${head}<title>a</title><p>台灣 遠端 machine learning machine 他說，好</p>
    <iframe src="http://other.test:{{PORT}}/frame.html"></iframe>`,
  '/b.html': `${head}<title>b</title><p>台灣 台灣</p>`,
  '/frame.html': `${head}<p>框架裡的台灣</p>`,
};

async function setup(t, groups = [], extra) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  const data = settings(groups, extra);
  await save(browser, data);
  return { server, browser, data };
}

const marked = (page, expected) => page.waitFor(
  `JSON.stringify(${ALL_TEXT}.sort()) === ${JSON.stringify(JSON.stringify([...expected].sort()))}`);
const typeTemp = async (popup, text) => {
  await popup.click('#temp');
  await popup.eval('document.getElementById("temp").select()');
  if (text) await popup.type(text);
  else await popup.press('Backspace', { keyCode: 8 });
};
const rows = (popup, list) => popup.eval(`[...document.querySelectorAll('${list} .keyword')].map((r) =>
  [r.querySelector('.text').textContent, Number(r.querySelector('.count').textContent), r.classList.contains('zero')])`);

test('A10 臨時關鍵字：重新整理與換頁後仍在，分頁互不影響，關閉分頁後清除', async (t) => {
  const { server, browser } = await setup(t);
  const first = await openPage(browser, server.url('a.html'));
  const second = await openPage(browser, server.url('b.html'));
  const popup = await openPopup(browser, first.tabId);

  await typeTemp(popup, 'machine learning, 台灣，沒有的字');
  // 約 300 毫秒後套用；iframe 也要生效
  await marked(first, ['machine learning', '台灣']);
  const [frame] = first.frames();
  await frame.waitFor(`${ALL_TEXT}.length === 1`);
  await popup.waitFor('document.querySelector("#temp-list .count")?.textContent === "1"');
  await popup.waitFor('[...document.querySelectorAll("#temp-list .count")].map((e) => e.textContent).join() === "1,2,0"');
  assert.deepStrictEqual(await rows(popup, '#temp-list'),
    [['machine learning', 1, false], ['台灣', 2, false], ['沒有的字', 0, true]]);
  const names = await first.eval(`Object.entries(${HIGHLIGHTS}).filter(([, v]) => v.length).map(([n]) => n).sort()`);
  assert.deepStrictEqual(names, ['hlx-c-8ce99a', 'hlx-c-ffe066'], '自動輪流配色');
  await popup.screenshot('t09-popup-temp.png');

  await sleep(300);
  assert.deepStrictEqual(await second.eval(ALL_TEXT), [], '其他分頁不受影響');
  const other = await openPopup(browser, second.tabId);
  assert.strictEqual(await other.eval('document.getElementById("temp").value'), '');
  await typeTemp(other, '灣');
  await marked(second, ['灣', '灣']);
  await marked(first, ['machine learning', '台灣']);

  // 重新整理、換頁
  await first.eval('location.reload()');
  await sleep(300);
  await first.waitFor('document.readyState === "complete"');
  await marked(first, ['machine learning', '台灣']);
  first.contexts.clear();
  await first.send('Runtime.disable');
  await first.send('Runtime.enable');
  await first.navigate(server.url('b.html'));
  await marked(first, ['台灣', '台灣']);
  await first.navigate(server.url('a.html', '127.0.0.1'));
  await marked(first, ['machine learning', '台灣']);

  const session = () => popup.eval('chrome.storage.session.get(null).then((d) => Object.keys(d).filter((k) => k.startsWith("temp:")))');
  assert.strictEqual((await session()).length, 2);
  await first.close();
  await popup.waitFor(`chrome.storage.session.get(null).then((d) => !('temp:${first.tabId}' in d))`);
  assert.deepStrictEqual(await session(), [`temp:${second.tabId}`]);
  assert.deepStrictEqual(browser.errors, []);
});

test('輸入法選字期間不套用；比對選項；存成群組', async (t) => {
  const { server, browser } = await setup(t);
  const page = await openPage(browser, server.url('a.html'));
  const popup = await openPopup(browser, page.tabId);

  await popup.click('#temp');
  await popup.send('Input.imeSetComposition', { text: '台', selectionStart: 1, selectionEnd: 1 });
  await sleep(700);
  assert.deepStrictEqual(await page.eval(ALL_TEXT), [], '選字中不套用');
  assert.deepStrictEqual(await popup.eval(`chrome.storage.session.get('temp:${page.tabId}')`), {});
  await popup.type('台灣');
  await marked(page, ['台灣']);

  await typeTemp(popup, 'MACHINE\n他說\\，好\n*');
  await marked(page, ['machine', 'machine', '他說，好']);
  await popup.click('summary');
  await popup.click('[data-option="caseSensitive"]');
  await marked(page, ['他說，好']);
  await popup.click('[data-option="caseSensitive"]');
  await popup.click('[data-option="wildcard"]');
  await popup.waitFor('document.getElementById("temp-error").textContent.includes("「*」不會標記")');
  await popup.click('[data-option="wholeWord"]');
  await marked(page, ['machine', 'machine', '他說，好']);

  await popup.click('#save-group');
  await popup.waitFor('chrome.storage.local.get("groups").then((d) => d.groups.length === 1)');
  const [group] = (await popup.eval('chrome.storage.local.get("groups")')).groups;
  assert.deepStrictEqual(group.keywords.map((k) => [k.text, k.color]), [['MACHINE', '#ffe066'], ['他說，好', '#8ce99a']]);
  assert.deepStrictEqual(group.options,
    { caseSensitive: false, wholeWord: true, wildcard: true, foldWidth: true, foldChinese: true });
  assert.strictEqual(group.siteMode, 'all');
  assert.deepStrictEqual(group.style,
    { background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1 });
  // 只留下不能成為關鍵字的部分
  await popup.waitFor('document.getElementById("temp").value === "*"');
  await popup.waitFor('document.querySelectorAll("#temp-list .keyword").length === 1');
  await marked(page, ['machine', 'machine', '他說，好']);
  await popup.waitFor('document.querySelector("#groups .total").textContent === "3"');
  assert.deepStrictEqual(browser.errors, []);
});

test('總開關、此網站停用、群組開關與命中數；停用時臨時關鍵字也不標記', async (t) => {
  const { server, browser, data } = await setup(t, [
    { name: '地名', keywords: ['台灣', '高雄'] },
    { name: '只限別站', keywords: ['遠端'], siteMode: 'include', sites: ['example.com'] },
  ]);
  const page = await openPage(browser, server.url('a.html'));
  const popup = await openPopup(browser, page.tabId);
  await typeTemp(popup, '遠端');
  await marked(page, ['台灣', '遠端']);
  await popup.waitFor('document.querySelector("#groups .total").textContent === "2"');
  assert.deepStrictEqual(await rows(popup, '#groups'), [['台灣', 2, false], ['高雄', 0, true]]);
  assert.deepStrictEqual(await popup.eval('[...document.querySelectorAll("#groups .name")].map((e) => e.textContent)'), ['地名']);
  await popup.screenshot('t09-popup.png');
  assert.strictEqual(await popup.eval('getComputedStyle(document.body).fontSize'), '18px', '不受 Chrome 擴充頁面預設的 75% 影響');
  assert.ok(await popup.eval(`[...document.querySelectorAll('.count, .total')]
    .every((el) => el.getBoundingClientRect().right <= document.body.getBoundingClientRect().right)`), '版面不超出寬度');

  await popup.click('.group-enabled');
  await marked(page, ['遠端']);
  await popup.waitFor('document.querySelector("#groups .group").classList.contains("off")');
  await popup.click('.group-enabled');
  await marked(page, ['台灣', '遠端']);

  await popup.click('#site-disabled');
  await marked(page, []);
  const [frame] = page.frames();
  await frame.waitFor(`${ALL_TEXT}.length === 0`);
  assert.deepStrictEqual((await popup.eval('chrome.storage.local.get("disabledSites")')).disabledSites, ['localhost']);
  await popup.click('#site-disabled');
  await marked(page, ['台灣', '遠端']);
  await popup.click('#enabled');
  await marked(page, []);
  await popup.click('#enabled');
  await marked(page, ['台灣', '遠端']);
  assert.ok(data);
  assert.deepStrictEqual(browser.errors, []);
});

test('無法執行的頁面顯示說明；從工具列開啟的 popup 可以使用；管理群組開啟設定頁', async (t) => {
  const { server, browser } = await setup(t, [{ keywords: ['台灣'] }]);
  const blocked = await openPage(browser, 'chrome://version/');
  const popup = await openPopup(browser, blocked.tabId);
  assert.strictEqual(await popup.eval('document.getElementById("unavailable").hidden'), false);
  assert.match(await popup.eval('document.body.innerText'), /此頁面無法使用/);
  assert.strictEqual(await popup.eval('document.getElementById("main").hidden'), true);
  await popup.close();

  // 真正由瀏覽器開啟的 popup（沒有 ?tabId=）
  const page = await openPage(browser, server.url('b.html'));
  await page.send('Page.bringToFront');
  const worker = await browser.worker();
  await worker.eval('chrome.action.openPopup()');
  const target = await browser.waitForTarget((x) => x.url === `chrome-extension://${browser.extensionId}/popup.html`);
  const real = await browser.attach(target.targetId);
  await real.waitFor('document.body.dataset.ready === "1"');
  await real.waitFor('document.querySelector("#groups .total")?.textContent === "2"');
  await real.click('#manage');
  await browser.waitForTarget((x) => x.url.endsWith('/options.html'));
  assert.deepStrictEqual(browser.errors, []);
});
