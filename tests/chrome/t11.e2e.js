'use strict';
const { describe, it: test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, startServer, sleep, EXTENSION } = require('./harness.js');
const { ALL_TEXT, settings, save, ready } = require('./helpers.js');
const { startDisplay, installViaDialog } = require('./xvfb.js');

const long = '長'.repeat(101);
const routes = {
  '/menu.html': `<!doctype html><meta charset="utf-8"><title>menu</title><body style="font-size:24px">
    <p><span id="w1">蘋果</span>　<span id="w2">香蕉</span>　<span id="w3">問號?*</span></p>
    <p id="long">${long}</p>
    <iframe src="http://other.test:{{PORT}}/frame.html" style="width:500px;height:100px"></iframe>`,
  '/frame.html': '<!doctype html><meta charset="utf-8"><body style="font-size:24px"><p><span id="f">芒果</span></p>',
};

async function environment(t) {
  const server = await startServer(routes);
  const screen = await startDisplay();
  t.after(() => { screen.close(); server.close(); });
  return { server, screen };
}

async function openPage(browser, server) {
  const page = await browser.newPage(server.url('menu.html'));
  await ready(page);
  await page.send('Page.bringToFront');
  await sleep(400);
  return page;
}

/** 選取元素並用滑鼠右鍵開啟原生選單；frame 為元素所在的 iframe */
async function openMenu(screen, page, id, frame) {
  const target = frame || page;
  const rect = await target.eval(`(() => { const el = document.getElementById('${id}'); getSelection().selectAllChildren(el);
    const r = el.getClientRects()[0]; return { x: r.x + Math.min(r.width / 2, 40), y: r.y + r.height / 2 }; })()`);
  const view = await page.eval(`({ x: screenX + (outerWidth - innerWidth) / 2, y: screenY + outerHeight - innerHeight })`);
  if (frame) {
    const box = await page.eval(`(() => { const r = document.querySelector('iframe').getBoundingClientRect();
      return { x: r.x + 2, y: r.y + 2 }; })()`);
    view.x += box.x;
    view.y += box.y;
  }
  await screen.click(Math.round(view.x + rect.x), Math.round(view.y + rect.y), 3);
  await sleep(500);
}

/**
 * 以鍵盤走原生選單。「加入 highlight」在最後的「檢查」上面；
 * 子選單第 0 項是臨時標記，之後依序是各群組（分隔線會自動跳過）。
 */
async function choose(screen, index, { screenshot } = {}) {
  await screen.key('Up');
  await screen.key('Up');
  await screen.key('Right');
  await sleep(300);
  for (let i = 0; i < index; i++) await screen.key('Down');
  if (screenshot) await screen.screenshot(screenshot);
  await screen.key('Return');
  await sleep(300);
}

const groupsOf = async (browser) => {
  const worker = await browser.worker();
  const { groups } = await worker.eval('chrome.storage.local.get("groups")');
  return groups.map((g) => [g.name, g.keywords.map((k) => k.text)]);
};
const marked = (page, expected) => page.waitFor(
  `JSON.stringify(${ALL_TEXT}.sort()) === ${JSON.stringify(JSON.stringify([...expected].sort()))}`);
const waitGroups = async (browser, expected) => {
  let actual;
  for (let i = 0; i < 100; i++) {
    actual = await groupsOf(browser);
    if (JSON.stringify(actual) === JSON.stringify(expected)) return;
    await sleep(40);
  }
  assert.deepStrictEqual(actual, expected);
};

// 各測試有自己的虛擬畫面和 Chrome，可以同時執行
describe('T11 右鍵加入', { concurrency: true }, () => {
  test('右鍵加入臨時標記與群組、iframe 選取、群組變更後選單一致', async (t) => {
    const { server, screen } = await environment(t);
    const browser = await launch(screen.launchOptions);
    t.after(() => browser.close());
    const data = settings([{ name: '水果', keywords: [] }, { name: '萬用', keywords: [], options: { wildcard: true } }]);
    await save(browser, data);
    const page = await openPage(browser, server);

    await openMenu(screen, page, 'w1');
    await choose(screen, 0, { screenshot: 't11-menu.png' });
    await marked(page, ['蘋果']);

    await openMenu(screen, page, 'w2');
    await choose(screen, 1);
    await waitGroups(browser, [['水果', ['香蕉']], ['萬用', []]]);
    await marked(page, ['蘋果', '香蕉']);

    // 萬用字元群組：符號要跳脫，保留原意
    await openMenu(screen, page, 'w3');
    await choose(screen, 2);
    await waitGroups(browser, [['水果', ['香蕉']], ['萬用', ['問號\\?\\*']]]);
    await marked(page, ['蘋果', '香蕉', '問號?*']);

    // iframe 中選取
    await page.waitFor('window.length === 1');
    const [frame] = page.frames();
    await ready(frame);
    await openMenu(screen, page, 'f', frame);
    await choose(screen, 1);
    await waitGroups(browser, [['水果', ['香蕉', '芒果']], ['萬用', ['問號\\?\\*']]]);
    await frame.waitFor(`${ALL_TEXT}.join() === '芒果'`);

    // 新增、改名、排序、刪除後的選單：[新增的, 水果改名] ，「萬用」刪除
    const worker = await browser.worker();
    await worker.eval(`(async () => {
      const store = HL.storage.createStore(chrome.storage.local);
      await store.update((d) => {
        const added = HL.storage.addGroup(d, { name: '新群組甲' });
        HL.storage.updateGroup(d, d.groups[0].id, { name: '改名水果' });
        HL.storage.removeGroup(d, d.groups[1].id);
        HL.storage.moveGroup(d, added.id, 0);
      });
    })()`);
    await sleep(500);
    const exists = (id) => worker.eval(`new Promise((r) => chrome.contextMenus.update(${JSON.stringify(id)}, {},
      () => r(!chrome.runtime.lastError)))`);
    assert.strictEqual(await exists(`hl-group:${data.groups[1].id}`), false, '刪掉的群組不在選單上');
    await openMenu(screen, page, 'w1');
    await choose(screen, 1, { screenshot: 't11-menu-updated.png' });
    await waitGroups(browser, [['新群組甲', ['蘋果']], ['改名水果', ['香蕉', '芒果']]]);
    await openMenu(screen, page, 'w1');
    await choose(screen, 2);
    await waitGroups(browser, [['新群組甲', ['蘋果']], ['改名水果', ['香蕉', '芒果', '蘋果']]]);
    assert.deepStrictEqual(browser.errors, []);
  });

  test('重複、超過 100 字元、空白不加入並顯示原因，之後恢復命中數', async (t) => {
    const { server, screen } = await environment(t);
    const browser = await launch(screen.launchOptions);
    t.after(() => browser.close());
    const data = settings([{ name: '水果', keywords: ['蘋果'] }]);
    await save(browser, data);
    const page = await openPage(browser, server);
    const worker = await browser.worker();
    const tabId = await worker.eval('chrome.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => t.id)');
    const icon = () => worker.eval(`Promise.all([chrome.action.getBadgeText({ tabId: ${tabId} }),
      chrome.action.getTitle({ tabId: ${tabId} })])`);
    const waitIcon = async (badge, title) => {
      let actual;
      for (let i = 0; i < 100; i++) {
        actual = await icon();
        if (actual[0] === badge && title.test(actual[1])) return;
        await sleep(30);
      }
      assert.deepStrictEqual(actual, [badge, String(title)]);
    };
    await waitIcon('1', /Highlight/);

    // 真正的右鍵操作：重複與太長
    await openMenu(screen, page, 'w1');
    await choose(screen, 1);
    await waitIcon('已有', /「水果」裡已經有「蘋果」/);
    await screen.screenshot('t11-badge.png');
    await waitIcon('1', /./);
    await openMenu(screen, page, 'long');
    await choose(screen, 1);
    await waitIcon('太長', /超過 100 字元/);
    await openMenu(screen, page, 'long');
    await choose(screen, 0);
    await waitIcon('太長', /超過 100 字元/);
    await waitGroups(browser, [['水果', ['蘋果']]]);
    assert.deepStrictEqual(await worker.eval('chrome.storage.session.get(null).then((d) => Object.keys(d).filter((k) => k.startsWith("temp:")))'), []);

    // 選單在只有空白時不會出現，直接呼叫處理函式確認
    const add = (id, text) => worker.eval(`HL.menus.add(${JSON.stringify(id)}, ${JSON.stringify(text)}, ${tabId})`);
    assert.strictEqual((await add('hl-temp', '   \n ')).badge, '空白');
    assert.strictEqual((await add('hl-temp', 'a'.repeat(100))).ok, true);
    assert.strictEqual((await add('hl-temp', 'a'.repeat(100))).badge, '已有');
    // 加入成功後先顯示結果，再恢復為命中數
    assert.strictEqual((await add('hl-temp', '香蕉')).badge, '✓');
    await marked(page, ['蘋果', '香蕉']);
    assert.strictEqual((await icon())[0], '✓', '掃描回報不蓋掉提示');
    await waitIcon('2', /./);
    assert.deepStrictEqual(browser.errors, []);
  });

  test('瀏覽器重新啟動後選單仍正常且沒有重複', async (t) => {
    const { server, screen } = await environment(t);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-restart-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
    const profile = path.join(dir, 'profile');
    const source = path.join(dir, 'source');
    fs.cpSync(EXTENSION, path.join(source, 'extension'), { recursive: true });
    const data = settings([{ name: '重啟群組', keywords: [] }]);
    let installed; // 只在第一次安裝；第二次啟動不做任何載入
    for (let run = 1; run <= 2; run++) {
      const browser = await launch({ ...screen.launchOptions, userDataDir: profile, load: false, cwd: source });
      try {
        if (run === 1) installed = await installViaDialog(screen, browser);
        browser.extensionId = installed;
        if (run === 1) await save(browser, data);
        const page = await openPage(browser, server);
        await openMenu(screen, page, run === 1 ? 'w1' : 'w2');
        await choose(screen, 1, { screenshot: `t11-restart-${run}.png` });
        await waitGroups(browser, [['重啟群組', run === 1 ? ['蘋果'] : ['蘋果', '香蕉']]]);
        const worker = await browser.worker();
        assert.deepStrictEqual(await worker.eval('chrome.action.getBadgeBackgroundColor({})'), [0x57, 0x60, 0x6a, 255]);
        assert.deepStrictEqual(browser.errors, []);
      } finally {
        await browser.close();
      }
    }
  });
});
