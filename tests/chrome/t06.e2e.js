'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { launch, startServer, sleep } = require('./harness.js');
const { HIGHLIGHTS, settings, save, ready } = require('./helpers.js');
const S = require('../../extension/lib/storage.js');

const routes = {
  '/top.html': `<!doctype html><meta charset="utf-8"><title>top</title>
    <p>台灣 遠端 台灣大學</p>
    <iframe src="http://other.test:{{PORT}}/frame.html"></iframe>
    <iframe src="http://other.test:{{PORT}}/frame.html?masked" referrerpolicy="no-referrer"></iframe>`,
};

async function setup(t, data) {
  const server = await startServer(routes);
  const browser = await launch();
  t.after(async () => { await browser.close(); server.close(); });
  await save(browser, data);
  const open = async (host) => {
    const page = await browser.newPage(server.url('top.html', host));
    await ready(page);
    await page.waitFor('window.length === 2');
    await sleep(400);
    for (const frame of page.frames()) await ready(frame);
    assert.strictEqual(page.frames().length, 2, '兩個跨網域 iframe');
    return page;
  };
  return { server, browser, open };
}

const marks = (session) => session.eval(HIGHLIGHTS);
const flat = async (session) => Object.values(await marks(session)).flat().sort();
const frameMarks = async (page) => Promise.all(page.frames().map(flat));

test('A8 只限 example.com：www.example.com 生效、notexample.com 不生效；iframe 依最上層網域', async (t) => {
  const { browser, open } = await setup(t, settings([{ keywords: ['台灣'], siteMode: 'include', sites: ['example.com'] }]));

  const inside = await open('www.example.com');
  await inside.waitFor(`[...CSS.highlights.values()].reduce((n, h) => n + h.size, 0) === 2`);
  await inside.screenshot('t06-a8.png');
  const origins = await Promise.all(inside.frames().map((f) => f.eval('location.ancestorOrigins[0]')));
  t.diagnostic(`iframe 看到的上層來源：${origins.join('、')}`);
  // 來源被遮蔽時的備援路徑：透過背景程式向最上層詢問
  assert.strictEqual(await inside.frames()[0].isolated("chrome.runtime.sendMessage({ type: 'topHost' })"), 'www.example.com');
  assert.deepStrictEqual(await frameMarks(inside), [['台灣'], ['台灣']], 'other.test 的 iframe 跟著最上層生效');

  const outside = await open('notexample.com');
  assert.deepStrictEqual(await flat(outside), []);
  assert.deepStrictEqual(await frameMarks(outside), [[], []]);
  assert.strictEqual(await outside.isolated('HL.app.stats.observing'), false, '沒有生效規則時不監聽');
  assert.deepStrictEqual(browser.errors, []);
});

test('三種模式、停用網站，以及設定變更後已開啟的分頁立即更新', async (t) => {
  const data = settings([
    { keywords: ['台灣'], color: '#ffe066' },
    { keywords: ['遠端'], color: '#8ce99a', siteMode: 'exclude', sites: ['example.com'] },
  ]);
  const { browser, open } = await setup(t, data);
  const [first, second] = data.groups;
  const excluded = await open('example.com');
  const other = await open('localhost');
  await other.eval('window.notReloaded = true');

  // 名稱和文字都排序後比較，不受加入順序影響
  const normalize = `(o) => JSON.stringify(Object.entries(o).filter(([, v]) => v.length)
    .map(([n, v]) => [n, [...v].sort()]).sort())`;
  const expect = async (page, expected) => {
    await page.waitFor(`(${normalize})(${HIGHLIGHTS}) === (${normalize})(${JSON.stringify(expected)})`);
  };
  const change = async (mutate) => {
    mutate(data);
    await save(browser, data);
  };

  await expect(excluded, { 'hlx-c-ffe066': ['台灣', '台灣'] });
  await expect(other, { 'hlx-c-ffe066': ['台灣', '台灣'], 'hlx-c-8ce99a': ['遠端'] });

  // 顏色
  await change((d) => S.updateGroup(d, first.id, { color: '#74c0fc' }));
  await expect(other, { 'hlx-c-74c0fc': ['台灣', '台灣'], 'hlx-c-8ce99a': ['遠端'] });
  // 個別關鍵字顏色
  await change((d) => S.updateKeyword(d, first.id, first.keywords[0].id, { color: '#ffa8a8' }));
  await expect(other, { 'hlx-c-ffa8a8': ['台灣', '台灣'], 'hlx-c-8ce99a': ['遠端'] });
  // 新增關鍵字與順序：第二組排前面後，重疊處改由它取得
  await change((d) => { S.addKeywords(d, second.id, ['台灣大學']); });
  await expect(other, { 'hlx-c-ffa8a8': ['台灣', '台灣'], 'hlx-c-8ce99a': ['遠端'] });
  await change((d) => S.moveGroup(d, second.id, 0));
  await expect(other, { 'hlx-c-ffa8a8': ['台灣'], 'hlx-c-8ce99a': ['台灣大學', '遠端'] });
  // 群組開關
  await change((d) => S.updateGroup(d, second.id, { enabled: false }));
  await expect(other, { 'hlx-c-ffa8a8': ['台灣', '台灣'] });
  // 停用網站優先於所有群組
  await change((d) => S.setSiteDisabled(d, 'localhost', true));
  await expect(other, {});
  assert.strictEqual(await other.isolated('HL.app.stats.observing'), false);
  await expect(excluded, { 'hlx-c-ffa8a8': ['台灣', '台灣'] });
  // 恢復與總開關
  await change((d) => S.setSiteDisabled(d, 'localhost', false));
  await expect(other, { 'hlx-c-ffa8a8': ['台灣', '台灣'] });
  await change((d) => { d.enabled = false; });
  await expect(other, {});
  await expect(excluded, {});

  assert.strictEqual(await other.eval('window.notReloaded'), true);
  assert.deepStrictEqual(browser.errors, []);
});
