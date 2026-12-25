'use strict';
// 標記樣式設定介面（F11、4）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, startServer, sleep } = require('./harness.js');
const { settings, save, ready, ALL_TEXT } = require('./helpers.js');
const { startDisplay } = require('./xvfb.js');
const { pixels } = require('./pixels.js');

const DEFAULT = { background: true, textColor: 'auto', bold: false, line: 'none', lineColor: 'auto', fontScale: 1 };
const SAMPLE = '這是一般文字，這是標記的文字，後面也是一般文字。';

async function setup(t, data, options = {}) {
  const server = await startServer({
    '/p.html': `<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8"><body style="margin:0;background:#fff">
      <p id="p" style="margin:0;padding:8px 12px;font:16px/2 sans-serif;color:#000;width:700px">${SAMPLE}</p>`,
  });
  const browser = await launch(options);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-test-'));
  t.after(async () => { await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  if (data) await save(browser, data);
  const open = async (hash = '') => {
    const page = await browser.extensionPage(`options.html${hash}`);
    await page.waitFor('document.body.dataset.ready === "1"');
    await page.send('Page.bringToFront');
    return page;
  };
  const site = async () => {
    const page = await browser.newPage(server.url('p.html'));
    await ready(page);
    return page;
  };
  return { browser, open, site, dir };
}

const stored = (page) => page.eval('chrome.storage.local.get(null)');
const until = (page, expression) => page.waitFor(`chrome.storage.local.get(null).then((d) => ${expression})`);
// storage 回傳的物件欄位順序不固定，逐欄比較
const styleIs = (page, index, expected) => until(page,
  `Object.entries(${JSON.stringify(expected)}).every(([k, v]) => d.groups[${index}].style[k] === v)`);

/** 只用鍵盤把下拉選單移到指定的值 */
async function choose(page, selector, value) {
  await page.eval(`document.querySelector('${selector}').focus()`);
  const [from, to] = await page.eval(`(() => { const s = document.querySelector('${selector}');
    return [s.selectedIndex, [...s.options].findIndex((o) => o.value === '${value}')]; })()`);
  const [key, keyCode] = to > from ? ['ArrowDown', 40] : ['ArrowUp', 38];
  for (let i = 0; i < Math.abs(to - from); i++) {
    await page.press(key, { keyCode });
    await sleep(120);
  }
}

/** 只用鍵盤切換核取方塊 */
async function toggle(page, selector) {
  await page.eval(`document.querySelector('${selector}').focus()`);
  await page.press(' ', { code: 'Space', keyCode: 32, text: ' ' });
}

/** 點一下顏色欄位但不打開原生色盤（它另外用虛擬畫面測） */
const clickColor = (page, selector) => page.eval(`(() => { const e = document.querySelector('${selector}');
  e.addEventListener('click', (x) => x.preventDefault(), { once: true }); e.click(); })()`);
const changeColor = (page, selector, color) => page.eval(`(() => { const e = document.querySelector('${selector}');
  e.value = '${color}'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
const pick = async (page, selector, color) => {
  await clickColor(page, selector);
  await changeColor(page, selector, color);
};

const UI = `({
  background: document.querySelector('#style-background').checked,
  textColor: document.querySelector('#style-text-color').value,
  textCustom: document.querySelector('#style-text-custom').hidden ? null : document.querySelector('#style-text-custom').value,
  bold: document.querySelector('#style-bold').checked,
  line: document.querySelector('#style-line').value,
  lineColorShown: !document.querySelector('#line-color').hidden,
  lineColor: document.querySelector('#style-line-color').value,
  lineCustom: document.querySelector('#style-line-custom').hidden ? null : document.querySelector('#style-line-custom').value,
  fontScale: document.querySelector('#style-font-scale').value,
  hint: !document.querySelector('#scale-hint').hidden,
})`;

test('每個項目都能用鍵盤設定，重新開啟後保持，已開啟的網頁立即套用', async (t) => {
  const { browser, open, site } = await setup(t, settings([{ name: '甲', keywords: ['標記的文字'] }]));
  const web = await site();
  await web.waitFor(`${ALL_TEXT}.length === 1`);
  await web.eval('window.marker = 1');
  const page = await open();
  assert.deepStrictEqual(await page.eval(UI), {
    background: true, textColor: 'auto', textCustom: null, bold: false, line: 'none', lineColorShown: false,
    lineColor: 'auto', lineCustom: null, fontScale: '1', hint: false,
  });
  let style = { ...DEFAULT };
  const step = async (action, change) => {
    await action();
    style = { ...style, ...change };
    await styleIs(page, 0, style);
  };
  await step(() => toggle(page, '#style-bold'), { bold: true });
  await step(() => choose(page, '#style-line', 'underline'), { line: 'underline' });
  assert.strictEqual((await page.eval(UI)).lineColorShown, true);
  await step(() => choose(page, '#style-line', 'wavy'), { line: 'wavy' });
  await step(() => choose(page, '#style-line', 'strike'), { line: 'strike' });
  await step(() => choose(page, '#style-line-color', 'custom'), { lineColor: '#000000' });
  await step(() => pick(page, '#style-line-custom', '#e03131'), { lineColor: '#e03131' });
  await step(() => choose(page, '#style-text-color', 'keep'), { textColor: 'keep' });
  await step(() => choose(page, '#style-text-color', 'custom'), { textColor: '#ffe066' });
  await step(() => pick(page, '#style-text-custom', '#1971c2'), { textColor: '#1971c2' });
  await step(() => toggle(page, '#style-background'), { background: false });
  for (const scale of ['1.2', '1.4', '1.6', '2']) {
    await step(() => choose(page, '#style-font-scale', scale), { fontScale: Number(scale) });
  }
  assert.strictEqual((await page.eval(UI)).hint, true);

  // 網頁不重新整理就套用
  await web.send('Page.bringToFront');
  await web.waitFor('document.querySelector("hlx-big")?.dataset.s === "2"');
  await web.waitFor('CSS.highlights.has("hlx-c-ffe066-n-1971c2-w-strike-e03131")');
  assert.strictEqual(await web.eval('window.marker'), 1);

  // 重新開啟後保持
  await page.close();
  const again = await open();
  assert.deepStrictEqual((await stored(again)).groups[0].style, style);
  assert.deepStrictEqual(await again.eval(UI), {
    background: false, textColor: 'custom', textCustom: '#1971c2', bold: true, line: 'strike', lineColorShown: true,
    lineColor: 'custom', lineCustom: '#e03131', fontScale: '2', hint: true,
  });
  await again.screenshot('t17-options.png');

  // 群組顏色仍在同一區
  await again.click('#group-colors [data-color="#8ce99a"]');
  await until(again, 'd.groups[0].color === "#8ce99a"');
  // 選「無」線條時不顯示線條顏色
  await choose(again, '#style-line', 'none');
  await again.waitFor('document.querySelector("#line-color").hidden');
  assert.deepStrictEqual(browser.errors, []);
});

test('A21 關閉所有看得見的效果時顯示原因並還原', async (t) => {
  const { browser, open } = await setup(t, settings([{ name: '甲', keywords: ['a'] }]));
  const page = await open();
  await choose(page, '#style-text-color', 'keep');
  await until(page, 'd.groups[0].style.textColor === "keep"');
  const before = await stored(page);
  await toggle(page, '#style-background');
  await page.waitFor('document.querySelector("#status").textContent.includes("看得見的效果")');
  await page.waitFor('document.querySelector("#style-background").checked === true');
  assert.deepStrictEqual(await stored(page), before);
  assert.match(await page.eval('document.querySelector("#status").textContent'), /群組「甲」的標記樣式沒有任何看得見的效果/);

  // 下拉選單造成的無效組合也還原
  await choose(page, '#style-line', 'underline');
  await until(page, 'd.groups[0].style.line === "underline"');
  await toggle(page, '#style-background');
  await until(page, 'd.groups[0].style.background === false');
  await choose(page, '#style-line', 'none');
  await page.waitFor('!document.querySelector("#status").hidden');
  await page.waitFor('document.querySelector("#style-line").value === "underline"');
  assert.strictEqual((await stored(page)).groups[0].style.line, 'underline');
  await page.screenshot('t17-invalid.png');
  assert.deepStrictEqual(browser.errors, []);
});

test('切換群組時樣式不會寫到另一個群組', async (t) => {
  const { browser, open } = await setup(t, settings([{ name: '甲', keywords: ['a'] }, { name: '乙', keywords: ['b'] }]));
  const page = await open();
  const styles = async () => (await stored(page)).groups.map((g) => g.style);
  // 寫入變慢，切換一定發生在儲存完成之前
  await page.eval(`(() => { const real = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = async (name, task) => { await new Promise((r) => setTimeout(r, 300)); return real(name, task); }; })()`);
  await toggle(page, '#style-bold');
  await page.click('#groups li:nth-child(2) .select');
  assert.strictEqual(await page.eval('document.querySelector("#style-bold").checked'), false);
  await until(page, 'd.groups[0].style.bold === true');
  assert.deepStrictEqual(await styles(), [{ ...DEFAULT, bold: true }, DEFAULT]);

  // 開著顏色選擇視窗時切換群組，仍寫到開啟時的群組
  await page.click('#groups li:nth-child(1) .select');
  await choose(page, '#style-text-color', 'custom');
  await until(page, 'd.groups[0].style.textColor === "#000000"');
  await sleep(400);
  await clickColor(page, '#style-text-custom');
  await page.click('#groups li:nth-child(2) .select');
  await changeColor(page, '#style-text-custom', '#e03131');
  await until(page, 'd.groups[0].style.textColor === "#e03131"');
  assert.deepStrictEqual((await styles())[1], DEFAULT);
  assert.deepStrictEqual(browser.errors, []);
});

test('預覽和網頁上的標記一致（截圖比對）', async (t) => {
  const group = { name: '甲', keywords: ['這是標記的文字'], color: '#e03131' };
  const { browser, open, site } = await setup(t, settings([group]));
  const web = await site();
  const page = await open();
  const cases = [
    ['default', {}],
    ['no-background', { background: false, bold: true, line: 'wavy' }],
    ['scale-2', { fontScale: 2, line: 'underline' }],
    ['custom', { textColor: '#1971c2', line: 'strike', lineColor: '#000000' }],
    ['keep', { background: false, textColor: 'keep', line: 'underline', fontScale: 1.4 }],
  ];
  for (const [name, fields] of cases) {
    const data = settings([{ ...group, style: { ...DEFAULT, ...fields } }]);
    await save(browser, data);
    await sleep(700);
    /** 文字起點右下 560×38 的畫面（不含預覽框的邊線）；預覽和網頁的內距、字型相同 */
    const shot = async (target, id) => {
      // 設定頁的版面可能停在半個像素上，先對齊整數像素，反鋸齒才相同
      const box = await target.eval(`(() => { const e = document.getElementById('${id}'); e.scrollIntoView({ block: 'center' });
        const origin = () => { const s = getComputedStyle(e); const r = e.getBoundingClientRect();
          return { x: r.left + scrollX + parseFloat(s.paddingLeft) + parseFloat(s.borderLeftWidth),
            y: r.top + scrollY + parseFloat(s.paddingTop) + parseFloat(s.borderTopWidth) }; };
        e.style.position = 'relative'; e.style.left = '0px'; e.style.top = '0px';
        const at = origin();
        e.style.left = (Math.round(at.x) - at.x) + 'px'; e.style.top = (Math.round(at.y) - at.y) + 'px';
        return origin(); })()`);
      return { box, image: await pixels(browser, target, { x: Math.round(box.x), y: Math.round(box.y), width: 560, height: 38 }) };
    };
    const inPreview = await shot(page, 'preview');
    const onSite = await shot(web, 'p');
    await page.send('Page.bringToFront');
    await page.screenshot(`t17-preview-${name}.png`);
    await web.send('Page.bringToFront');
    await web.screenshot(`t17-site-${name}.png`);
    const a = inPreview.image.data.split(',');
    const b = onSite.image.data.split(',');
    let different = 0;
    for (let i = 0; i < a.length; i += 4) {
      if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 40)) different++;
    }
    const ratio = different / onSite.image.ink;
    t.diagnostic(`${name}：有墨色的像素 ${onSite.image.ink}，預覽和網頁不同 ${different}（${(ratio * 100).toFixed(1)}%）`);
    assert.ok(onSite.image.ink > 1000);
    assert.ok(ratio < 0.02, `${name} 差異 ${ratio}`);
  }
  assert.deepStrictEqual(browser.errors, []);
});

test('A12、A20 從介面匯出、匯入', async (t) => {
  const data = settings([{ name: '甲', keywords: ['台灣'] }, { name: '乙', keywords: ['b'] }]);
  const { browser, open, site, dir } = await setup(t, data);
  const page = await open();
  await toggle(page, '#style-bold');
  await choose(page, '#style-line', 'wavy');
  await choose(page, '#style-font-scale', '1.6');
  await until(page, 'd.groups[0].style.fontScale === 1.6');
  await page.click('#groups li:nth-child(2) .select');
  await choose(page, '#style-text-color', 'keep');
  await choose(page, '#style-line', 'strike');
  await until(page, 'd.groups[1].style.line === "strike"');
  const original = await stored(page);
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
  await page.click('#show-general');
  await page.click('#export');
  let file;
  for (let i = 0; i < 100 && !file; i++) {
    await sleep(50);
    file = fs.readdirSync(dir).find((f) => f.endsWith('.json'));
  }
  const exported = path.join(dir, file);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(exported, 'utf8')), original);

  page.autoDialog();
  const choosefile = async (filePath) => {
    const { root } = await page.send('DOM.getDocument');
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#import-file' });
    await page.send('DOM.setFileInputFiles', { nodeId, files: [filePath] });
    await page.waitFor('document.querySelector("#import-dialog").open');
    await page.click('[data-mode="replace"]');
  };
  // 清空再匯入
  await page.click('#groups li:nth-child(1) .delete');
  await until(page, 'd.groups.length === 1');
  await page.click('#groups li:nth-child(1) .delete');
  await until(page, 'd.groups.length === 0');
  await page.click('#show-general');
  await choosefile(exported);
  await until(page, 'd.groups.length === 2');
  assert.deepStrictEqual(await stored(page), original);

  // A20：沒有 style 的舊匯出檔
  const old = structuredClone(original);
  for (const group of old.groups) delete group.style;
  const oldFile = path.join(dir, 'old.json');
  fs.writeFileSync(oldFile, JSON.stringify(old));
  await choosefile(oldFile);
  await until(page, 'd.groups[0].style.bold === false');
  assert.deepStrictEqual((await stored(page)).groups, original.groups.map((g) => ({ ...g, style: DEFAULT })));
  assert.strictEqual(await page.eval('document.querySelector("#status").hidden'), true);
  const web = await site();
  await web.send('Page.bringToFront');
  await web.waitFor('CSS.highlights.size === 0');
  await save(browser, { ...old, groups: [{ ...old.groups[0], keywords: [{ id: 'k', text: '一般', color: null }] }] });
  await web.waitFor('CSS.highlights.get("hlx-c-ffe066")?.size === 2');
  assert.strictEqual(await web.eval('document.querySelectorAll("hlx-big").length'), 0);
  assert.deepStrictEqual(browser.errors, []);
});

test('控制項都有名稱且能用 Tab 走到；視窗較窄時不溢出', async (t) => {
  const style = { ...DEFAULT, textColor: '#1971c2', line: 'underline', lineColor: '#e03131', fontScale: 2 };
  const { browser, open } = await setup(t, settings([{ name: '名稱很長很長很長很長很長很長很長的群組', keywords: ['a'], style }]));
  const page = await open();

  const { nodes } = await page.send('Accessibility.getFullAXTree');
  const roles = new Set(['checkbox', 'combobox', 'button', 'ColorWell', 'textbox', 'radio']);
  const controls = nodes.filter((n) => !n.ignored && roles.has(n.role?.value));
  const unnamed = controls.filter((n) => !n.name?.value?.trim());
  assert.deepStrictEqual(unnamed.map((n) => n.role.value), []);
  const names = controls.map((n) => n.name.value);
  for (const name of ['底色（使用標記色）', '文字色', '自訂文字色', '粗體', '線條', '線條顏色', '自訂線條顏色', '字體大小']) {
    assert.ok(names.includes(name), `缺少「${name}」：${names}`);
  }

  await page.eval('document.querySelector("#group-enabled").focus()');
  const reached = [];
  for (let i = 0; i < 30; i++) {
    await page.press('Tab', { keyCode: 9 });
    const id = await page.eval('document.activeElement.id || document.activeElement.dataset.color || document.activeElement.type');
    reached.push(id);
    if (id === 'style-font-scale') break;
  }
  for (const id of ['#ffe066', '#5f3dc4', 'color', 'style-background', 'style-text-color', 'style-text-custom', 'style-bold',
    'style-line', 'style-line-color', 'style-line-custom', 'style-font-scale']) {
    assert.ok(reached.includes(id), `Tab 走不到 ${id}：${reached}`);
  }
  // 色票用鍵盤按下
  await page.eval('document.querySelector(\'#group-colors [data-color="#74c0fc"]\').focus()');
  await page.press('Enter', { keyCode: 13, text: '\r' });
  await until(page, 'd.groups[0].color === "#74c0fc"');

  for (const width of [1100, 800, 600, 420, 320]) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(250);
    const overflow = await page.eval(`(() => {
      const limit = document.documentElement.clientWidth;
      const wide = [...document.querySelectorAll('#editor *, aside *')].filter((e) => e.getClientRects().length
        && e.getBoundingClientRect().right > limit + 1).map((e) => e.id || e.className || e.localName);
      return { scroll: document.documentElement.scrollWidth - limit, wide };
    })()`);
    assert.deepStrictEqual(overflow, { scroll: 0, wide: [] }, `寬 ${width}`);
    if (width === 420) await page.screenshot('t17-narrow.png');
  }
  assert.deepStrictEqual(browser.errors, []);
});

test('原生色盤可以只用鍵盤開啟並選色', async (t) => {
  const screen = await startDisplay();
  t.after(() => screen.close());
  const style = { ...DEFAULT, textColor: '#1971c2' };
  const { browser, open } = await setup(t, settings([{ name: '甲', keywords: ['a'], style }]), screen.launchOptions);
  const page = await open();
  await page.eval('document.querySelector("#style-text-custom").scrollIntoView({ block: "center" })');
  await page.eval('document.querySelector("#style-text-color").focus()');
  await sleep(500);
  await screen.key('Tab');
  assert.strictEqual(await page.eval('document.activeElement.id'), 'style-text-custom');
  await screen.key('Return');
  await sleep(800);
  await screen.screenshot('t17-picker.png');
  for (const key of ['Right', 'Right', 'Right', 'Down', 'Down', 'Return']) await screen.key(key);
  await until(page, 'd.groups[0].style.textColor !== "#1971c2"');
  assert.deepStrictEqual(browser.errors, []);
});
