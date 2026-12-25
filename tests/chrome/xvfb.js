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
  const env = { DISPLAY: display, HL_VIRTUAL_DISPLAY: display, WAYLAND_DISPLAY: '' };
  const xinput = async (...args) => {
    await run('python3', [path.join(__dirname, 'xinput.py'), ...args.map(String)], { env: { ...process.env, ...env } });
    await sleep(120);
  };
  return {
    env,
    launchOptions: { headless: false, env, extraArgs: ['--ozone-platform=x11', '--window-position=0,0'] },
    key: (combo) => xinput('key', combo),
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
