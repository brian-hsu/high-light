'use strict';
// 需要真正按鍵或原生右鍵選單的測試：在 Xvfb 虛擬畫面執行有視窗的 Chrome。
const { spawn } = require('node:child_process');
const { promisify } = require('node:util');
const path = require('node:path');
const fs = require('node:fs');
const { OUT, execFile, sleep } = require('./harness.js');

const run = promisify(execFile);

async function startDisplay() {
  const server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x900x24', '-nolisten', 'tcp'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
  const number = await new Promise((resolve, reject) => {
    server.stdio[3].once('data', (data) => resolve(String(data).trim()));
    server.once('error', reject);
    server.once('exit', () => reject(new Error('Xvfb 啟動失敗')));
  });
  const display = `:${number}`;
  // 切斷 D-Bus，避免檔案對話框或通知透過桌面服務出現在使用者的真實畫面
  const env = { DISPLAY: display, HL_VIRTUAL_DISPLAY: display, WAYLAND_DISPLAY: '', DBUS_SESSION_BUS_ADDRESS: 'disabled:' };
  const xinput = async (...args) => {
    await run('python3', [path.join(__dirname, 'xinput.py'), ...args.map(String)], { env: { ...process.env, ...env } });
    await sleep(120);
  };
  return {
    env,
    launchOptions: { headless: false, env, extraArgs: ['--ozone-platform=x11', '--window-position=0,0'] },
    key: (combo) => xinput('key', combo),
    type: (text) => xinput('type', text),
    click: (x, y, button = 1) => xinput('click', x, y, button),
    move: (x, y) => xinput('move', x, y),
    async screenshot(name) {
      fs.mkdirSync(OUT, { recursive: true });
      await run('import', ['-window', 'root', path.join(OUT, name)], { env: { ...process.env, ...env } });
    },
    close: () => server.kill(),
  };
}

module.exports = { startDisplay };

/**
 * 像使用者一樣用 chrome://extensions 的「載入未封裝項目」安裝，重新啟動後仍會保留。
 * Chrome 必須以只含 extension 資料夾的目錄作為 cwd，對話框第一列就是它。
 * 點擊座標對應 1280x900 虛擬畫面上的 GTK 資料夾對話框。
 */
async function installViaDialog(screen, browser) {
  const page = await browser.newPage('chrome://extensions/');
  await page.send('Page.bringToFront');
  await page.eval('chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })');
  await page.eval('void chrome.developerPrivate.loadUnpacked({ failQuietly: false, populateError: true })');
  await sleep(1500);
  await screen.click(189, 80); // 第一列 extension
  await screen.click(1047, 800); // 開啟
  const installed = await page.waitFor(
    'chrome.developerPrivate.getExtensionsInfo().then((l) => l.find((e) => e.location === "UNPACKED")?.id)');
  await page.close();
  return installed;
}

module.exports.installViaDialog = installViaDialog;
