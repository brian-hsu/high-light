'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { ALL_TEXT, rules, idle, ready } = require('./helpers.js');

async function setup(t) {
  const server = await startServer();
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  const page = await browser.newPage(server.url('dynamic.html'));
  await ready(page);
  await page.isolated(rules(['台灣']));
  await idle(page);
  const count = () => page.eval(`${ALL_TEXT}.length`);
  const until = (n) => page.waitFor(`${ALL_TEXT}.length === ${n}`, { timeout: 3000 });
  return { server, browser, page, count, until };
}

test('A9 無限捲動載入的新內容自動標記', async (t) => {
  const { browser, page, count, until } = await setup(t);
  await sleep(300);
  const before = await count();
  const paragraphs = await page.eval('document.querySelectorAll("#feed p").length');
  await page.eval('scrollTo(0, document.body.scrollHeight)');
  await page.waitFor(`document.querySelectorAll("#feed p").length > ${paragraphs}`);
  const added = await page.eval('document.querySelectorAll("#feed p").length') - paragraphs;
  await until(before + added);
  assert.deepStrictEqual(browser.errors, []);
});

test('文字新增、修改、刪除時標記隨之更新', async (t) => {
  const { browser, page, until } = await setup(t);
  await sleep(300); // 等無限捲動的第一批
  const base = await page.eval(`${ALL_TEXT}.length`);
  const step = async (script, delta) => {
    await page.eval(script);
    await until(base + delta);
  };
  await step(`document.querySelector('#second').firstChild.data = '現在有台灣了'`, 1);
  await step(`document.querySelector('#second').firstChild.data = '又沒有了'`, 0);
  await step(`document.querySelector('#second').textContent = '臺灣'`, 1);
  await step(`document.querySelector('#second').remove()`, 0);
  // 行內元素內的修改
  await step(`document.querySelector('#inline').textContent = '台灣'`, 1);
  await step(`document.querySelector('#inline').remove()`, 0);
  // 兩段行內文字接起來才命中
  await step(`document.querySelector('#extra').append('台', Object.assign(document.createElement('b'), { textContent: '灣' }))`, 1);
  // 搬移既有節點
  await step(`document.body.prepend(document.querySelector('#first'))`, 1);
  // Shadow DOM
  await step(`document.querySelector('#host').shadowRoot.querySelector('p').textContent = '影子台灣'`, 2);
  await step(`document.querySelector('#host').shadowRoot.innerHTML += '<div>台灣</div>'`, 3);
  await step(`(() => { const el = document.createElement('div');
    el.attachShadow({ mode: 'open' }).innerHTML = '<p>台灣</p>'; el.id = 'host2'; document.body.append(el); })()`, 4);
  await step(`document.querySelector('#host2').remove()`, 3);
  // 可編輯區開關
  await step(`document.querySelector('#edit').removeAttribute('contenteditable')`, 4);
  await step(`document.querySelector('#edit').setAttribute('contenteditable', 'true')`, 3);
  // 單頁式網站換頁
  await page.eval(`route('next', '<main><p>新頁面的台灣</p></main>')`);
  await until(1);
  await page.eval(`route('again', '<p>台灣台灣</p>')`);
  await until(2);
  assert.deepStrictEqual(browser.errors, []);
});

test('只改一個段落時不重掃整頁，紀錄不累積', async (t) => {
  const { browser, page, until, count } = await setup(t);
  await sleep(500);
  const stat = () => page.isolated('({ scanned: HL.app.stats.unitsScanned, units: HL.app.units.size })');
  const base = await count();
  const before = await stat();
  await page.eval(`document.querySelector('#second').textContent = '台灣'`);
  await until(base + 1);
  const after = await stat();
  t.diagnostic(`單位共 ${before.units} 個，修改一個段落重掃 ${after.scanned - before.scanned} 個`);
  assert.strictEqual(after.scanned - before.scanned, 1);

  await page.eval(`document.querySelector('#second').textContent = ''`);
  await until(base);
  const start = await stat();
  for (let round = 0; round < 10; round++) {
    await page.eval(`(() => { for (let i = 0; i < 50; i++) {
      const el = document.createElement('div'); el.className = 'temp'; el.innerHTML = '<p>台灣</p>';
      document.body.append(el); } })()`);
    await until(base + 50);
    await page.eval(`document.querySelectorAll('.temp').forEach((el) => el.remove())`);
    await until(base);
  }
  const end = await stat();
  t.diagnostic(`重複新增刪除 500 個區塊後：單位 ${start.units} → ${end.units}`);
  assert.strictEqual(end.units, start.units);
  assert.strictEqual(await page.eval(`[...CSS.highlights.values()].reduce((n, h) => n + h.size, 0)`), base);
  assert.deepStrictEqual(browser.errors, []);
});

test('每 50 毫秒變動一次時，更新頻率不超過約每 200 毫秒一次', async (t) => {
  const { browser, page } = await setup(t);
  await sleep(500);
  const stats = () => page.isolated('({ n: HL.app.stats.flushes, log: HL.app.stats.flushLog })');
  await page.eval(`window.timer = setInterval(() => { const el = document.getElementById('ticker');
    el.textContent = '台灣 ' + Date.now(); }, 50)`);
  await sleep(300);
  const a = await stats();
  await sleep(2000);
  const b = await stats();
  await page.eval('clearInterval(timer)');
  const count = b.n - a.n;
  const times = b.log.slice(-count);
  const gaps = times.slice(1).map((time, i) => time - times[i]);
  t.diagnostic(`約 2 秒內更新 ${count} 次，相鄰間隔最短 ${Math.min(...gaps).toFixed(1)} ms、最長 ${Math.max(...gaps).toFixed(1)} ms`);
  assert.ok(Math.min(...gaps) >= 199, `間隔 ${gaps}`);
  assert.ok(count >= 5, '持續變動時仍要定期更新');
  assert.deepStrictEqual(browser.errors, []);
});
