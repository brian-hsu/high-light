'use strict';
// 整體驗收：經由實際的儲存資料與擴充流程。A8–A13 由 t03、t04、t06、t07、t08、t09 的測試涵蓋。
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready, idle, ALL_TEXT } = require('./helpers.js');
const benchmark = require('../fixtures/benchmark.js');

const head = '<!doctype html><meta charset="utf-8">';
const cases = [
  ['A1', [{ keywords: ['台灣'] }], '<p>台湾和台灣</p>', ['台湾', '台灣']],
  ['A2', [{ keywords: ['ABC123'] }], '<p>型號 ＡＢＣ１２３</p>', ['ＡＢＣ１２３']],
  ['A3', [{ keywords: ['cat'], options: { wholeWord: true } }], '<p><i>cat</i> category 養<b>cat</b>的人</p>', ['cat', 'cat']],
  ['A4', [{ keywords: ['第?章'], options: { wildcard: true } }], '<p>第一章 第十二章</p>', ['第一章']],
  ['A5', [{ keywords: ['免*費'], options: { wildcard: true } }], '<p>免</p><p>費</p>', []],
  ['A6', [{ keywords: ['台灣'] }], '<p><b>台</b>灣</p>', ['台灣']],
  ['A7', [{ keywords: ['台灣', '台灣大學'] }], '<p>台灣大學</p>', ['台灣大學']],
];

test('A1–A7 在真正的 Chrome 中', async (t) => {
  const routes = Object.fromEntries(cases.map(([name, , body]) => [`/${name}.html`, head + body]));
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  for (const [name, groups, , expected] of cases) {
    await t.test(name, async () => {
      await save(browser, settings(groups));
      const page = await browser.newPage(server.url(`${name}.html`));
      await ready(page);
      await sleep(200);
      assert.deepStrictEqual(await page.eval(ALL_TEXT), expected);
      await page.screenshot(`t12-${name}.png`);
      await page.close();
    });
  }
  assert.deepStrictEqual(browser.errors, []);
});

test('嚴格 CSP 的網頁仍能顯示標記樣式', async (t) => {
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'none\'">';
  const server = await startServer({ '/csp.html': `${head}${csp}<p style="font-size:48px">台灣</p>` });
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, settings([{ keywords: ['台灣'], color: '#5f3dc4' }]));
  const page = await browser.newPage(server.url('csp.html'));
  await ready(page);
  await sleep(300);
  // 網頁自己的行內樣式被 CSP 擋掉（字仍是預設大小），標記樣式要照常生效
  assert.strictEqual(await page.eval('getComputedStyle(document.querySelector("p")).fontSize'), '16px');
  assert.deepStrictEqual(await page.eval(ALL_TEXT), ['台灣']);
  const { data } = await page.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 80, height: 60, scale: 1 } });
  // 在頁面裡解碼截圖，確認出現標記的背景色
  const extension = await browser.extensionPage('options.html');
  const found = await extension.eval(`(async () => {
    const image = new Image();
    image.src = 'data:image/png;base64,${data}';
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (Math.abs(pixels[i] - 0x5f) < 8 && Math.abs(pixels[i + 1] - 0x3d) < 8 && Math.abs(pixels[i + 2] - 0xc4) < 8) count++;
    }
    return count;
  })()`);
  assert.ok(found > 100, `標記背景色像素 ${found}`);
  assert.deepStrictEqual(browser.errors.filter((e) => !e.includes('Content Security Policy')), []);
});

test('A14 基準頁面（100 個關鍵字、10 萬字）的效能', async (t) => {
  const { specs, segments, chars } = benchmark();
  // 依基準資料的選項分成群組，和實際使用的儲存結構相同
  const byOptions = new Map();
  for (const { text, options } of specs) {
    const key = JSON.stringify(options);
    if (!byOptions.has(key)) byOptions.set(key, { options, keywords: [] });
    byOptions.get(key).keywords.push(text);
  }
  const data = settings([...byOptions.values()]);
  assert.strictEqual(data.groups.reduce((n, g) => n + g.keywords.length, 0), 100);

  const routes = {
    '/paragraphs.html': head + segments.map((s) => `<p>${s}</p>`).join('\n'),
    // 較差情況：整篇在同一個文字節點
    '/one-node.html': `${head}<div id="blob">${segments.join('')}</div>`,
    // 大量行內元素
    '/spans.html': `${head}<div>${segments.join('').match(/[\s\S]{1,20}/g).map((s) => `<span>${s}</span>`).join('')}</div>`,
  };
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, data);

  for (const name of Object.keys(routes)) {
    const page = await browser.newPage();
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.longTasks = [];
      new PerformanceObserver((l) => longTasks.push(...l.getEntries().map((e) => Math.round(e.duration))))
        .observe({ type: 'longtask', buffered: true });` });
    await page.navigate(server.url(name.slice(1)));
    await ready(page);
    await idle(page);
    await sleep(800);
    const stats = await page.isolated('HL.app.stats');
    const hits = await page.eval(`${ALL_TEXT}.length`);
    // 頁面本身排版的時間不算在擴充上，另外量沒有擴充時的值
    const loadTasks = await page.eval('longTasks.splice(0)');

    // 跳轉（和快捷鍵走相同路徑），之後在有目前命中的狀態下持續變動
    await page.send('Page.bringToFront');
    const worker = await browser.worker();
    const jump = await worker.eval(`(async () => {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const times = [];
      for (const direction of [1, 1, -1]) {
        const t = performance.now();
        await chrome.tabs.sendMessage(tab.id, { type: 'nav', direction }, { frameId: 0 });
        times.push(performance.now() - t);
      }
      return Math.max(...times);
    })()`);
    assert.strictEqual(await page.eval('CSS.highlights.get("hlx-current")?.size'), 1);
    await page.eval(`window.timer = setInterval(() => {
      const p = document.createElement('p'); p.textContent = '台灣大學 machine learning'; document.body.append(p); }, 50)`);
    await sleep(1500);
    await page.eval('clearInterval(timer)');
    await sleep(500);
    const after = await page.isolated('({ slice: HL.app.stats.maxSliceMs, flushes: HL.app.stats.flushes })');
    const busy = await page.eval('longTasks');
    t.diagnostic(`${name}：${chars} 字、100 個關鍵字、${hits} 處；首次掃描 ${stats.scanMs.toFixed(1)} ms、最長單段 ${after.slice.toFixed(1)} ms、`
      + `跳轉最長 ${jump.toFixed(1)} ms；載入時 longtask [${loadTasks}]，持續變動時 longtask [${busy}]`);
    assert.ok(hits > 1000);
    assert.ok(stats.scanMs < 500, `${name} 首次掃描 ${stats.scanMs}`);
    assert.ok(after.slice < 50, `${name} 最長單段 ${after.slice}`);
    assert.deepStrictEqual(busy, [], `${name} 持續變動時不應卡頓`);
    await page.close();
  }
  assert.deepStrictEqual(browser.errors, []);
});
