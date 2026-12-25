'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save } = require('./helpers.js');

const HIGHLIGHTED = `[...CSS.highlights].filter(([n]) => n.startsWith('hlx-')).flatMap(([, h]) => [...h].map(String))`;

test('T01 擴充載入後標記主頁面與 iframe，HTML 不變', async (t) => {
  const server = await startServer();
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });

  // 先在沒有擴充介入的情況下記錄原始 HTML
  const raw = await (await fetch(`http://127.0.0.1:${server.port}/basic.html`)).text();
  await save(browser, settings([{ keywords: ['台灣'] }]));
  const page = await browser.newPage(server.url('basic.html'));
  await page.waitFor(`${HIGHLIGHTED}.length === 2`);
  assert.deepStrictEqual(await page.eval(HIGHLIGHTED), ['台灣', '台灣']);
  const same = await page.eval(`(() => {
    const original = new DOMParser().parseFromString(${JSON.stringify(raw)}, 'text/html');
    return original.body.innerHTML === document.body.innerHTML && document.querySelectorAll('style').length === 0;
  })()`);
  assert.ok(same, '網頁 HTML 不應改變');

  // 同源 iframe
  await page.waitFor(`document.querySelectorAll('iframe')[0].contentWindow.CSS.highlights.size === 1`);
  // 跨網域 iframe（獨立程序）
  await sleep(300);
  const [cross] = page.frames();
  assert.ok(cross, '應附加到跨網域 iframe');
  await cross.waitFor(`${HIGHLIGHTED}.length === 1`);

  await page.screenshot('t01-basic.png');
  const problems = await browser.extensionProblems();
  assert.deepStrictEqual(problems.manifestErrors, []);
  assert.deepStrictEqual(problems.runtimeErrors, []);
  assert.deepStrictEqual(problems.installWarnings, []);
  assert.strictEqual(problems.state, 'ENABLED');
  assert.deepStrictEqual(browser.errors, []);
});
