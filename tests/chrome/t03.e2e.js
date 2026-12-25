'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { ALL_TEXT, rules, idle, ready } = require('./helpers.js');
const benchmark = require('../fixtures/benchmark.js');

/** 每個命中所在的最近 id 元素與文字 */
const HITS = `[...CSS.highlights].flatMap(([, h]) => [...h]).map((r) => {
  let node = r.startContainer;
  const root = node.getRootNode();
  const host = root.host ? root.host.id : node.parentElement.closest('[id]')?.id;
  return [host || '', r.toString()];
}).sort()`;

async function setup(t, routes) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  return { server, browser };
}

test('A6、段落邊界、排除區域、Shadow DOM、清除', async (t) => {
  const { server, browser } = await setup(t);
  const page = await browser.newPage(server.url('scan.html'));
  await ready(page);
  const before = await page.eval('document.documentElement.outerHTML + document.getElementById("host").shadowRoot.innerHTML');
  await page.isolated(rules(['台灣', 'machine learning']));
  await idle(page);

  assert.deepStrictEqual(await page.eval(HITS), [
    ['copy', '台灣'],
    ['host', '台灣'],
    ['inline', '台灣'],
    ['inline', '台灣'],
    ['ruby', '台ㄊㄞˊ灣'],
    ['soft', 'machine\nlearning'],
    ['wrapped', 'machine\n    learning'],
  ]);
  assert.strictEqual(await page.eval('document.getElementById("host").shadowRoot.adoptedStyleSheets.length'), 1);
  await page.screenshot('t03-scan.png');

  await page.isolated('HL.app.clear()');
  await sleep(100);
  assert.deepStrictEqual(await page.eval('[...CSS.highlights.keys()]'), []);
  assert.strictEqual(await page.eval('document.adoptedStyleSheets.length'), 0);
  assert.strictEqual(await page.eval('document.getElementById("host").shadowRoot.adoptedStyleSheets.length'), 0);
  const after = await page.eval('document.documentElement.outerHTML + document.getElementById("host").shadowRoot.innerHTML');
  assert.strictEqual(after, before);
  assert.deepStrictEqual(browser.errors, []);
});

test('A11 複製標記的文字後貼上，內容正確且不帶樣式', async (t) => {
  const { server, browser } = await setup(t);
  const page = await browser.newPage(server.url('scan.html'));
  await ready(page);
  await page.isolated(rules(['台灣']));
  await idle(page);
  const origin = `http://localhost:${server.port}`;
  await browser.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await page.send('Page.bringToFront');
  const before = await page.eval('document.getElementById("copy").outerHTML');

  const command = async (name) => {
    await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', commands: [name] });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp' });
  };
  await page.eval('getSelection().selectAllChildren(document.getElementById("copy"))');
  await command('Copy');
  const clipboard = await page.eval(`(async () => {
    const [item] = await navigator.clipboard.read();
    const read = async (type) => (await item.getType(type)).text();
    return { text: await read('text/plain'), html: await read('text/html') };
  })()`);
  assert.strictEqual(clipboard.text, '複製這段台灣的文字');
  assert.doesNotMatch(clipboard.html, /hlx-|ffe066|255,\s*224,\s*102|::highlight/i);

  await page.eval('(() => { const el = document.getElementById("paste"); el.focus(); getSelection().selectAllChildren(el); })()');
  await command('Paste');
  const pasted = await page.eval('({ text: document.getElementById("paste").textContent, html: document.getElementById("paste").innerHTML })');
  assert.strictEqual(pasted.text, '複製這段台灣的文字');
  assert.doesNotMatch(pasted.html, /hlx-|ffe066|255,\s*224,\s*102/i);
  assert.strictEqual(await page.eval('document.getElementById("copy").outerHTML'), before);
  assert.strictEqual(await page.eval(`[...CSS.highlights].flatMap(([, h]) => [...h])
    .filter((r) => document.getElementById('paste').contains(r.startContainer)).length`), 0, '可編輯區貼上的內容不標記');
});

test('基準頁面的首次掃描時間與最長單段時間', async (t) => {
  const { keywords, specs, segments, chars } = benchmark();
  const style = '<!doctype html><meta charset="utf-8"><title>bench</title>';
  const decorate = (s, i) => (i % 3 === 0 ? `<b>${s.slice(0, 20)}</b>${s.slice(20)}` : s);
  const routes = {
    // 一般文章：許多段落
    '/paragraphs.html': style + segments.map((s, i) => `<p>${decorate(s, i)}</p>`).join('\n'),
    // 較差情況：全部在同一個區塊裡，用 <br> 分行
    '/single.html': `${style}<div>${segments.map((s, i) => `<span>${decorate(s, i)}</span><br>`).join('\n')}</div>`,
  };
  const { server, browser } = await setup(t, routes);
  const list = keywords.map((text, i) => ({ text: specs[i].text, options: specs[i].options }));

  for (const name of ['paragraphs.html', 'single.html']) {
    const page = await browser.newPage(server.url(name));
    await ready(page);
    await page.isolated('HL.app.stats.scanMs = 0');
    await page.eval(`window.longTasks = []; new PerformanceObserver((l) => longTasks.push(...l.getEntries().map((e) => e.duration)))
      .observe({ type: 'longtask' })`);
    await page.isolated(rules(list));
    await idle(page);
    await sleep(200);
    const stats = await page.isolated('HL.app.stats');
    const longTasks = await page.eval('longTasks');
    const hits = await page.eval(`${ALL_TEXT}.length`);
    const countMs = await page.isolated('(() => { const t = performance.now(); HL.app.count(); return performance.now() - t; })()');
    t.diagnostic(`${name}：計算可見命中 ${countMs.toFixed(1)} ms`);
    assert.ok(countMs < 50);
    t.diagnostic(`${name}：${chars} 字、${list.length} 個關鍵字、${hits} 處命中；首次掃描 ${stats.scanMs.toFixed(1)} ms，`
      + `${stats.slices} 段，最長單段 ${stats.maxSliceMs.toFixed(1)} ms，longtask：[${longTasks.map((d) => d.toFixed(0))}]`);
    assert.ok(hits > 1000);
    assert.ok(stats.scanMs < 500, '首次掃描應在 500 ms 內');
    assert.ok(stats.maxSliceMs < 50, '單段不超過 50 ms');
    assert.deepStrictEqual(longTasks, [], '不應出現超過 50 ms 的工作');
    await page.close();
  }
});
