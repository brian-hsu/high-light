'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, startServer, sleep } = require('./harness.js');
const { ALL_TEXT, settings, save, ready } = require('./helpers.js');

const stored = async (page) => page.eval(`chrome.storage.local.get(null)`);

async function setup(t, data, routes) {
  const server = await startServer(routes);
  const browser = await launch();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-test-'));
  t.after(async () => { await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  if (data) await save(browser, data);
  const open = async (hash = '') => {
    const page = await browser.extensionPage(`options.html${hash}`);
    await page.waitFor('document.body.dataset.ready === "1"');
    return page;
  };
  return { server, browser, dir, open };
}

/** 等儲存內容符合條件 */
const until = (page, expression) => page.waitFor(`chrome.storage.local.get(null).then((d) => ${expression})`);

/** 清掉欄位後輸入，再按 Tab 離開 */
async function fill(page, selector, text, { blur = true } = {}) {
  await page.click(selector);
  await page.eval(`document.querySelector(${JSON.stringify(selector)}).select()`);
  if (text) await page.type(text);
  else await page.press('Backspace', { keyCode: 8 });
  if (blur) await page.press('Tab', { keyCode: 9 });
}

test('新增、編輯群組與關鍵字，無效內容顯示原因且不儲存，重新開啟後保持', async (t) => {
  const { browser, open } = await setup(t);
  const page = await open();
  await page.click('#add-group');
  await until(page, 'd.groups?.length === 1');
  await page.waitFor('document.activeElement.id === "group-name"');
  await page.type('求職');
  await page.press('Tab', { keyCode: 9 });
  await until(page, 'd.groups[0].name === "求職"');

  // 逐一新增與多行貼上
  await page.click('#new-keywords');
  await page.type('遠端');
  await page.press('Enter', { keyCode: 13, text: '\r' });
  await until(page, 'd.groups[0].keywords.length === 1');
  await page.type('  React  \n\n遠端\nmachine learning');
  await page.click('#add-keywords');
  await until(page, 'd.groups[0].keywords.map((k) => k.text).join() === "遠端,React,machine learning"');
  await page.waitFor('document.querySelector("#keywords-error").textContent.includes("略過：遠端")');

  // 顏色、比對選項、網站範圍
  await page.click('#group-colors [data-color="#74c0fc"]');
  await until(page, 'd.groups[0].color === "#74c0fc"');
  await page.click('[data-option="wholeWord"]');
  await until(page, 'd.groups[0].options.wholeWord === true');
  await page.click('[value="include"]');
  await until(page, 'd.groups[0].siteMode === "include"');
  await fill(page, '#group-sites', 'https://www.Example.com/jobs?x=1\n104.com.tw');
  await until(page, 'd.groups[0].sites.join() === "www.example.com,104.com.tw"');

  // 無效網域：顯示原因、不儲存
  await fill(page, '#group-sites', 'ok.com\n不是 網域');
  await page.waitFor('!document.querySelector("#sites-error").hidden');
  assert.match(await page.eval('document.querySelector("#sites-error").textContent'), /不是 網域/);
  await sleep(800);
  assert.deepStrictEqual((await stored(page)).groups[0].sites, ['www.example.com', '104.com.tw']);
  await fill(page, '#group-sites', 'example.com');
  await until(page, 'd.groups[0].sites.join() === "example.com"');

  // 無效關鍵字：顯示原因、不儲存
  await page.click('[data-option="wildcard"]');
  await until(page, 'd.groups[0].options.wildcard === true');
  await page.click('#new-keywords');
  await page.type('*\n第?章');
  await page.click('#add-keywords');
  await until(page, 'd.groups[0].keywords.some((k) => k.text === "第?章")');
  assert.match(await page.eval('document.querySelector("#keywords-error").textContent'), /「\*」未新增/);
  assert.strictEqual((await stored(page)).groups[0].keywords.length, 4);
  assert.strictEqual(await page.eval('document.querySelector("#new-keywords").value'), '*');

  // 修改關鍵字為無效值會還原
  await fill(page, '#keywords li:nth-child(1) .keyword-text', '**');
  await page.waitFor('!document.querySelector("#status").hidden');
  await page.waitFor('document.querySelector("#keywords li .keyword-text").value === "遠端"');
  await fill(page, '#keywords li:nth-child(1) .keyword-text', '遠距');
  await until(page, 'd.groups[0].keywords[0].text === "遠距"');

  // 個別顏色與刪除
  await page.click('#keywords li:nth-child(2) .color');
  await page.click('#keywords li:nth-child(2) [data-color="#ffa8a8"]');
  await until(page, 'd.groups[0].keywords[1].color === "#ffa8a8"');
  await page.click('#keywords li:nth-child(3) .delete');
  await until(page, 'd.groups[0].keywords.length === 3');

  // 停用網站
  await page.click('#show-general');
  await fill(page, '#disabled-sites', 'bank.example.org');
  await until(page, 'd.disabledSites.join() === "bank.example.org"');
  await page.screenshot('t07-general.png');
  await page.click('#groups .select');

  const before = await stored(page);
  await page.screenshot('t07-editor.png');
  assert.strictEqual(await page.eval('getComputedStyle(document.body).fontSize'), '18px', '不受 Chrome 擴充頁面預設的 75% 影響');
  await page.close();
  const again = await open();
  assert.deepStrictEqual(await stored(again), before);
  const ui = await again.eval(`({
    name: document.querySelector('#group-name').value,
    keywords: [...document.querySelectorAll('.keyword-text')].map((i) => i.value),
    color: document.querySelector('#group-colors [aria-pressed="true"]').dataset.color,
    options: [...document.querySelectorAll('[data-option]')].filter((i) => i.checked).map((i) => i.dataset.option),
    mode: document.querySelector('[name="site-mode"]:checked').value,
    sites: document.querySelector('#group-sites').value,
  })`);
  assert.deepStrictEqual(ui, {
    name: '求職', keywords: ['遠距', 'React', '第?章'], color: '#74c0fc',
    options: ['wholeWord', 'wildcard', 'foldWidth', 'foldChinese'], mode: 'include', sites: 'example.com',
  });
  assert.deepStrictEqual(browser.errors, []);
});

test('排序（鍵盤與拖曳）改變重疊優先順序；刪除前確認', async (t) => {
  const data = settings([
    { name: '黃', keywords: ['台灣'], color: '#ffe066' },
    { name: '綠', keywords: ['台灣'], color: '#8ce99a' },
    { name: '藍', keywords: ['其他'], color: '#74c0fc' },
  ]);
  const { server, browser, open } = await setup(t, data, { '/p.html': '<!doctype html><meta charset="utf-8"><p>台灣</p>' });
  const site = await browser.newPage(server.url('p.html'));
  await ready(site);
  const color = (name) => site.waitFor(`CSS.highlights.get('hlx-c-${name}')?.size === 1 && ${ALL_TEXT}.length === 1`);
  await color('ffe066');

  const page = await open();
  const names = () => page.eval('[...document.querySelectorAll("#groups .name")].map((e) => e.textContent[0]).join("")');
  // 鍵盤：選到第二組按 Alt+↑
  await page.eval('document.querySelectorAll("#groups .select")[1].focus()');
  await page.press('ArrowUp', { keyCode: 38, modifiers: 1 });
  await page.waitFor('document.querySelector("#groups .name").textContent[0] === "綠"');
  assert.strictEqual(await names(), '綠黃藍');
  assert.strictEqual(await page.eval('document.activeElement.textContent[0]'), '綠', '焦點跟著移動的群組');
  await color('8ce99a');

  // 拖曳：把黃拖到綠的上方
  await page.send('Page.bringToFront');
  const box = (i) => page.eval(`(() => { const r = document.querySelectorAll('#groups li')[${i}]
    .querySelector('.name').getBoundingClientRect(); return { x: r.x + 10, y: r.y, h: r.height }; })()`);
  const from = await box(1);
  const to = await box(0);
  let dragData;
  browser.listeners.add((m) => { if (m.method === 'Input.dragIntercepted') dragData = m.params.data; });
  await page.send('Input.setInterceptDrags', { enabled: true });
  const mouse = (type, x, y) => page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: 1, clickCount: 1 });
  await mouse('mousePressed', from.x, from.y + from.h / 2);
  await mouse('mouseMoved', from.x, from.y + from.h / 2 - 12);
  await mouse('mouseMoved', to.x, to.y + 2);
  for (let i = 0; i < 50 && !dragData; i++) await sleep(20);
  assert.ok(dragData, '應開始拖曳');
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await page.send('Input.dispatchDragEvent', { type, x: to.x, y: to.y + 2, data: dragData });
  }
  await mouse('mouseReleased', to.x, to.y + 2);
  await page.send('Input.setInterceptDrags', { enabled: false });
  await page.waitFor('document.querySelector("#groups .name").textContent[0] === "黃"');
  assert.strictEqual(await names(), '黃綠藍');
  await color('ffe066');

  // 左側開關
  await page.click('#groups li:nth-child(1) .enabled');
  await color('8ce99a');

  // 刪除：取消不動，確認才刪
  let accept = false;
  const dialogs = page.autoDialog(() => accept);
  await page.click('#groups li:nth-child(3) .delete');
  await sleep(200);
  assert.strictEqual(await names(), '黃綠藍');
  accept = true;
  await page.click('#groups li:nth-child(3) .delete');
  await until(page, 'd.groups.length === 2');
  assert.strictEqual(dialogs.length, 2);
  assert.match(dialogs[0], /藍/);
  assert.deepStrictEqual(browser.errors, []);
});

test('A12 匯出、清空、再匯入完全相同；A13 壞檔案顯示錯誤且資料不變', async (t) => {
  const data = settings([
    { name: '甲', keywords: ['台灣', 'React'], color: '#ffe066' },
    { name: '乙', keywords: ['第?章'], options: { wildcard: true }, siteMode: 'exclude', sites: ['example.com'], enabled: false },
  ], { disabledSites: ['bank.example.org'] });
  data.groups[0].keywords[1].color = '#123456';
  data.groups[0].style = { background: false, textColor: 'keep', bold: true, line: 'wavy', lineColor: '#d9480f', fontScale: 1.4 };
  data.groups[1].style = { background: true, textColor: '#1971c2', bold: false, line: 'strike', lineColor: 'auto', fontScale: 2 };
  const { browser, open, dir } = await setup(t, data);
  const page = await open('#general');
  const original = await stored(page);
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });

  await page.click('#export');
  let file;
  for (let i = 0; i < 100 && !file; i++) {
    await sleep(50);
    file = fs.readdirSync(dir).find((f) => f.endsWith('.json'));
  }
  assert.ok(file, '應下載匯出檔');
  const exported = path.join(dir, file);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(exported, 'utf8')), original);

  // 清空
  const dialogs = page.autoDialog();
  await page.click('#groups li:nth-child(1) .delete');
  await until(page, 'd.groups.length === 1');
  await page.click('#groups li:nth-child(1) .delete');
  await until(page, 'd.groups.length === 0');
  await page.click('#show-general');
  await fill(page, '#disabled-sites', '');
  await until(page, 'd.disabledSites.length === 0');

  const choose = async (filePath) => {
    const { root } = await page.send('DOM.getDocument');
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
  };

  // A13
  const empty = await stored(page);
  const bad = path.join(dir, 'bad.json');
  for (const [content, reason] of [['{ 不是 JSON', /JSON/], [JSON.stringify({ ...original, schemaVersion: 9 }), /schemaVersion：9/],
    [JSON.stringify({ ...original, groups: [{ name: 'x' }] }), /缺少 id/]]) {
    fs.writeFileSync(bad, content);
    await page.eval('document.querySelector("#status").textContent = ""');
    await choose(bad);
    await page.waitFor('document.querySelector("#status").textContent.includes("匯入失敗")');
    assert.match(await page.eval('document.querySelector("#status").textContent'), reason);
    assert.strictEqual(await page.eval('document.querySelector("#import-dialog").open'), false);
    assert.deepStrictEqual(await stored(page), empty);
  }

  // A12：全部取代前確認
  const count = dialogs.length;
  await choose(exported);
  await page.waitFor('document.querySelector("#import-dialog").open');
  await page.screenshot('t07-import.png');
  await page.click('[data-mode="replace"]');
  await until(page, 'd.groups.length === 2');
  assert.strictEqual(dialogs.length, count + 1);
  assert.match(dialogs.at(-1), /匯出備份/);
  assert.deepStrictEqual(await stored(page), original);
  await page.waitFor('document.querySelectorAll("#groups li").length === 2');

  // 合併
  await choose(exported);
  await page.waitFor('document.querySelector("#import-dialog").open');
  await page.click('[data-mode="merge"]');
  await until(page, 'd.groups.length === 4');
  assert.deepStrictEqual((await stored(page)).groups.map((g) => g.name), ['甲', '乙', '甲', '乙']);
  assert.deepStrictEqual(browser.errors, []);
});

test('編輯中立刻切換群組，內容仍存到原本的群組；儲存失敗會顯示訊息', async (t) => {
  const data = settings([
    { name: '甲', keywords: ['a'], siteMode: 'include', sites: ['a.example.com'] },
    { name: '乙', keywords: ['b'], siteMode: 'include', sites: ['b.example.com'] },
  ]);
  const { open } = await setup(t, data);
  const page = await open();
  // 讓寫入變慢，切換群組一定發生在儲存完成之前
  await page.eval(`(() => { const real = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = async (name, task) => { await new Promise((r) => setTimeout(r, 300)); return real(name, task); }; })()`);
  await fill(page, '#group-sites', 'new.example.com', { blur: false });
  await page.click('#groups li:nth-child(2) .select');
  await until(page, 'd.groups[0].sites.join() === "new.example.com"');
  await sleep(900);
  assert.deepStrictEqual((await stored(page)).groups.map((g) => g.sites), [['new.example.com'], ['b.example.com']]);
  assert.strictEqual(await page.eval('document.querySelector("#group-sites").value'), 'b.example.com');

  await page.eval(`chrome.storage.local.set = () => Promise.reject(new Error('QUOTA_BYTES quota exceeded'))`);
  await page.click('#group-enabled');
  await page.waitFor('document.querySelector("#status").textContent.includes("儲存失敗：QUOTA_BYTES")');
  await page.waitFor('document.querySelector("#group-enabled").checked === true');
});
